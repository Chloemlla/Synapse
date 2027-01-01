import { withOperationTimeout } from "./withOperationTimeout";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import logger from "../utils/logger";
import { mongoose } from "./mongoService";
import { installShutdownHandlers, registerShutdownStep } from "./shutdown";
import { recordAccountAbuseSignal } from "./accountRiskService";
import { registerBackgroundTaskStopper } from "../utils/backgroundTaskRegistry";
import { RiskEvaluationEngine } from "./riskEvaluationEngine";
import {
  type BatchWriteItem,
  DataCollectionModel,
  type HealthStatus,
  type PerformanceStats,
  SHUTDOWN_DRAIN_MS,
  type StorageMode,
} from "./dataCollection/typesAndConstants";
import {
  clampDetails,
  classify,
  computeHash,
  decryptRawDetails as decryptRawDetailsHelper,
  encryptRawDetails,
  ensureSizeLimit,
  evaluateRisk,
  redactPII,
  sanitizeForMongo,
  validateDataFields,
} from "./dataCollection/sanitization";
import {
  deleteAllRecords,
  deleteAllRecordsAction,
  deleteRecordById,
  deleteRecordsBatch,
  getCollectionStats,
  getRecordById,
  listRecords,
} from "./dataCollection/adminQueries";

class DataCollectionService {
  private static instance: DataCollectionService;
  private readonly DATA_DIR = join(process.cwd(), "data");
  private readonly TEST_DATA_DIR = join(process.cwd(), "test-data");

  // 智能分析引擎与去重缓存
  private readonly riskEngine = new RiskEvaluationEngine();
  private readonly dedupeTTLms = 10 * 60 * 1000; // 10分钟内视为重复
  private readonly hashSeenAt = new Map<string, number>();
  // 运行期读 process.env：admin/env 面板保存 DATA_COLLECTION_RAW_SECRET 后立即生效，无需重启。
  private get rawSecret(): string {
    return process.env.DATA_COLLECTION_RAW_SECRET || "";
  }

  // =============== 批量写入优化配置 ===============
  private readonly BATCH_SIZE = parseInt(process.env.DATA_COLLECTION_BATCH_SIZE || "50", 10);
  private readonly BATCH_TIMEOUT = parseInt(process.env.DATA_COLLECTION_BATCH_TIMEOUT || "2000", 10); // 2秒
  private readonly MAX_QUEUE_SIZE = parseInt(process.env.DATA_COLLECTION_MAX_QUEUE_SIZE || "1000", 10);
  private readonly MAX_RETRY_COUNT = 3;

  // 批量写入队列和状态
  private writeQueue: BatchWriteItem[] = [];
  private batchTimer: NodeJS.Timeout | null = null;
  private isProcessingBatch = false;
  private isShuttingDown = false;
  private monitoringIntervals: Array<ReturnType<typeof setInterval>> = [];

  // 性能统计
  private stats: PerformanceStats = {
    totalWrites: 0,
    batchWrites: 0,
    singleWrites: 0,
    avgBatchSize: 0,
    avgWriteTime: 0,
    cacheHitRate: 0,
    queueSize: 0,
    errorCount: 0,
    lastFlushTime: Date.now(),
    retryCount: 0,
    failedRetries: 0,
    dedupeHits: 0,
  };

  // 写入时间样本（用于计算平均值）
  private writeTimeSamples: number[] = [];
  private readonly MAX_SAMPLES = 100;

  // 健康监控
  private readonly serviceStartTime = Date.now();
  private lastError: string | undefined;
  private lastErrorTime: number | undefined;

  // 断路器模式（Circuit Breaker）
  private circuitBreakerState: "CLOSED" | "OPEN" | "HALF_OPEN" = "CLOSED";
  private circuitBreakerFailureCount = 0;
  private circuitBreakerLastFailureTime = 0;
  private readonly CIRCUIT_BREAKER_THRESHOLD = 5; // 5次连续失败后打开断路器
  private readonly CIRCUIT_BREAKER_TIMEOUT = 60000; // 1分钟后尝试半开状态
  private readonly CIRCUIT_BREAKER_SUCCESS_THRESHOLD = 3; // 半开状态下3次成功后关闭断路器

  // 限流器（Rate Limiter）
  private readonly rateLimiter = new Map<string, { count: number; resetTime: number }>();
  private readonly RATE_LIMIT_WINDOW = 60000; // 1分钟窗口
  private readonly RATE_LIMIT_MAX_REQUESTS = 1000; // 每分钟最多1000次请求

  // 数据验证缓存（避免重复验证）
  private readonly validationCache = new Map<string, { valid: boolean; timestamp: number }>();
  private readonly VALIDATION_CACHE_TTL = 300000; // 5分钟

  private constructor() {
    registerBackgroundTaskStopper(() => this.stopMonitoring());
    this.initializeService();
    this.setupBatchProcessor();
    this.setupGracefulShutdown();
  }

  public static getInstance(): DataCollectionService {
    if (!DataCollectionService.instance) {
      DataCollectionService.instance = new DataCollectionService();
    }
    return DataCollectionService.instance;
  }

  private get adminQueryDeps() {
    return {
      isMongoReady: () => this.isMongoReady(),
      recordError: (message: string, error: any) => this.recordError(message, error),
    };
  }

  private async initializeService() {
    try {
      // 确保数据目录存在
      if (!existsSync(this.DATA_DIR)) {
        await mkdir(this.DATA_DIR, { recursive: true });
        logger.info("已创建数据收集目录");
      }

      // 启动性能监控
      this.startPerformanceMonitoring();

      // 启动健康检查
      this.startHealthCheck();

      // 启动缓存清理
      this.startCacheCleanup();

      logger.info("[DataCollection] Service initialized with batch optimization", {
        batchSize: this.BATCH_SIZE,
        batchTimeout: this.BATCH_TIMEOUT,
        maxQueueSize: this.MAX_QUEUE_SIZE,
        circuitBreakerEnabled: true,
        rateLimitEnabled: true,
      });
    } catch (error) {
      logger.error("初始化数据收集服务失败:", error);
      this.recordError("Service initialization failed", error);
    }
  }

  // =============== 批量写入优化实现 ===============

  private setupBatchProcessor() {
    // 定期处理批量写入
    const interval = setInterval(() => {
      if (this.writeQueue.length > 0 && !this.isProcessingBatch) {
        this.processBatch();
      }
    }, this.BATCH_TIMEOUT);
    interval.unref?.();
  }

  private setupGracefulShutdown() {
    const gracefulShutdown = async () => {
      logger.info("[数据收集] 开始优雅关闭");
      this.isShuttingDown = true;

      // 等待批量写入完成。原来的 `waitCount < 30000` 按每轮 +1 计，实际上限是
      // 30000 秒而不是 30 秒；改成按绝对截止时间判断，并压到 shutdown 的总宽限内。
      const deadline = Date.now() + SHUTDOWN_DRAIN_MS;
      while (this.writeQueue.length > 0 && Date.now() < deadline) {
        logger.info(`[数据收集] 等待队列清空: 剩余 ${this.writeQueue.length} 项`);
        await new Promise((resolve) => setTimeout(resolve, 500));
      }

      // 强制处理剩余队列
      if (this.writeQueue.length > 0) {
        logger.warn(`[DataCollection] Force processing ${this.writeQueue.length} remaining items`);
        await this.processBatch();
      }

      // 清理定时器
      if (this.batchTimer) {
        clearTimeout(this.batchTimer);
      }

      // 输出最终统计
      logger.info("[DataCollection] Final performance stats:", this.getPerformanceStats());

      // 优雅关闭完成，不调用 process.exit(0) — 由上层关闭管理器负责
      logger.info("[DataCollection] Graceful shutdown complete");
    };

    // G13-15: 不再自行 process.on("SIGTERM"/"SIGINT")。shutdown.ts 的头注释明确
    // 要求各服务只注册步骤，由它统一编排；自己挂信号会让关闭顺序失控。
    registerShutdownStep("dataCollection.drain", gracefulShutdown);
    installShutdownHandlers();
  }

  private async processBatch() {
    if (this.isProcessingBatch || this.writeQueue.length === 0) {
      return;
    }

    // 检查断路器状态
    if (!this.checkCircuitBreaker()) {
      logger.warn("[DataCollection] Circuit breaker is OPEN, skipping batch processing");
      return;
    }

    this.isProcessingBatch = true;
    const startTime = Date.now();
    let batch: BatchWriteItem[] = [];

    try {
      // 取出批量数据
      const batchSize = Math.min(this.BATCH_SIZE, this.writeQueue.length);
      batch = this.writeQueue.splice(0, batchSize);

      if (batch.length === 0) {
        this.isProcessingBatch = false;
        return;
      }

      logger.debug(`[DataCollection] Processing batch of ${batch.length} items`);

      // 执行批量写入（带超时保护）
      await withOperationTimeout(this.executeBulkWrite(batch), 30000, "Batch write timeout");

      // 更新统计
      const writeTime = Date.now() - startTime;
      this.updatePerformanceStats(batch.length, writeTime, true);

      // 断路器：成功操作
      this.recordCircuitBreakerSuccess();

      logger.info(`[DataCollection] Batch write completed: ${batch.length} items in ${writeTime}ms`);
    } catch (error) {
      logger.error("[DataCollection] Batch processing failed:", error);
      this.stats.errorCount++;

      // 断路器：失败操作
      this.recordCircuitBreakerFailure();
      this.recordError("Batch processing failed", error);

      // 重试机制：将失败的项目重新加入队列（增加重试计数）
      const retryItems = batch
        .filter((item) => item.retryCount < this.MAX_RETRY_COUNT)
        .map((item) => {
          this.stats.retryCount++;
          return { ...item, retryCount: item.retryCount + 1 };
        });

      const failedItems = batch.filter((item) => item.retryCount >= this.MAX_RETRY_COUNT);
      if (failedItems.length > 0) {
        this.stats.failedRetries += failedItems.length;
        logger.error(`[DataCollection] ${failedItems.length} items exceeded max retry count and were dropped`);

        // 可选：将失败的数据写入降级文件
        await this.saveDegradedData(failedItems).catch((err) =>
          logger.error("[DataCollection] Failed to save degraded data:", err),
        );
      }

      if (retryItems.length > 0) {
        // 使用指数退避策略
        const delay = Math.min(1000 * 2 ** retryItems[0].retryCount, 10000);
        setTimeout(() => {
          this.writeQueue.unshift(...retryItems);
          logger.warn(`[DataCollection] ${retryItems.length} items queued for retry after ${delay}ms`);
        }, delay);
      }
    } finally {
      this.isProcessingBatch = false;
      this.stats.queueSize = this.writeQueue.length;
    }
  }

  private async executeBulkWrite(batch: BatchWriteItem[]) {
    if (mongoose.connection.readyState !== 1) {
      throw new Error("MongoDB 未连接");
    }

    const Model = DataCollectionModel;
    const operations = batch.map((item) => ({
      insertOne: {
        document: {
          userId: item.data.userId,
          action: item.data.action,
          timestamp: item.data.timestamp,
          details: item.data.details,
          riskScore: Number(item.data.riskScore || 0),
          riskLevel: item.data.riskLevel || "LOW",
          analysis: item.data.analysis || {},
          hash: item.data.hash || undefined,
          duplicate: Boolean(item.data.duplicate),
          category: item.data.category || undefined,
          tags: Array.isArray(item.data.tags) ? item.data.tags.slice(0, 50) : [],
          encryptedRaw: item.data.encryptedRaw || undefined,
        },
      },
    }));

    // 使用 bulkWrite 进行批量操作
    const result = await Model.bulkWrite(operations, {
      ordered: false, // 非顺序执行，提升并发性能
      writeConcern: { w: 1, j: false }, // 优化写入关注点
    });

    logger.debug(`[DataCollection] BulkWrite result:`, {
      insertedCount: result.insertedCount,
      modifiedCount: result.modifiedCount,
      upsertedCount: result.upsertedCount,
    });

    return result;
  }

  private updatePerformanceStats(itemCount: number, writeTime: number, isBatch: boolean) {
    this.stats.totalWrites += itemCount;

    if (isBatch) {
      this.stats.batchWrites++;
      this.stats.avgBatchSize =
        (this.stats.avgBatchSize * (this.stats.batchWrites - 1) + itemCount) / this.stats.batchWrites;
    } else {
      this.stats.singleWrites++;
    }

    // 更新写入时间样本
    this.writeTimeSamples.push(writeTime);
    if (this.writeTimeSamples.length > this.MAX_SAMPLES) {
      this.writeTimeSamples.shift();
    }

    // 计算平均写入时间
    this.stats.avgWriteTime = this.writeTimeSamples.reduce((a, b) => a + b, 0) / this.writeTimeSamples.length;
    this.stats.lastFlushTime = Date.now();
  }

  private startPerformanceMonitoring() {
    // 每10分钟输出性能统计
    const interval = setInterval(
      () => {
        const stats = this.getPerformanceStats();
        logger.info("[DataCollection] Performance stats:", stats);

        // 清理过期的去重缓存
        this.cleanupDedupeCache(Date.now());
      },
      10 * 60 * 1000,
    ); // 10分钟
    interval.unref?.();
    this.monitoringIntervals.push(interval);
  }

  private startHealthCheck() {
    // 每30秒检查服务健康状态
    const interval = setInterval(() => {
      const health = this.getHealthStatus();

      if (health.status === "unhealthy") {
        logger.error("[DataCollection] Service is UNHEALTHY:", health);
      } else if (health.status === "degraded") {
        logger.warn("[DataCollection] Service is DEGRADED:", health);
      } else {
        logger.debug("[DataCollection] Service is HEALTHY:", health);
      }
    }, 30000); // 30秒
    interval.unref?.();
    this.monitoringIntervals.push(interval);
  }

  private startCacheCleanup() {
    // 每5分钟清理过期缓存
    const interval = setInterval(
      () => {
        this.cleanupValidationCache();
        this.cleanupRateLimiter();
        logger.debug("[DataCollection] Cache cleanup completed");
      },
      5 * 60 * 1000,
    ); // 5分钟
    interval.unref?.();
    this.monitoringIntervals.push(interval);
  }

  /** 停止三个后台监控定时器（测试拆卸用；生产侧走 shutdown 编排）。 */
  public stopMonitoring(): void {
    for (const interval of this.monitoringIntervals) {
      clearInterval(interval);
    }
    this.monitoringIntervals = [];
  }

  // =============== 断路器模式实现 ===============

  private checkCircuitBreaker(): boolean {
    const now = Date.now();

    // 如果断路器关闭，允许通过
    if (this.circuitBreakerState === "CLOSED") {
      return true;
    }

    // 如果断路器打开，检查是否可以转为半开状态
    if (this.circuitBreakerState === "OPEN") {
      if (now - this.circuitBreakerLastFailureTime >= this.CIRCUIT_BREAKER_TIMEOUT) {
        logger.info("[DataCollection] Circuit breaker transitioning to HALF_OPEN");
        this.circuitBreakerState = "HALF_OPEN";
        this.circuitBreakerFailureCount = 0;
        return true;
      }
      return false;
    }

    // 半开状态：允许通过，但会根据结果决定是否关闭或重新打开
    return true;
  }

  private recordCircuitBreakerSuccess(): void {
    if (this.circuitBreakerState === "HALF_OPEN") {
      this.circuitBreakerFailureCount++;

      if (this.circuitBreakerFailureCount >= this.CIRCUIT_BREAKER_SUCCESS_THRESHOLD) {
        logger.info("[DataCollection] Circuit breaker closing after successful operations");
        this.circuitBreakerState = "CLOSED";
        this.circuitBreakerFailureCount = 0;
      }
    } else if (this.circuitBreakerState === "CLOSED") {
      // 重置失败计数
      this.circuitBreakerFailureCount = 0;
    }
  }

  private recordCircuitBreakerFailure(): void {
    this.circuitBreakerFailureCount++;
    this.circuitBreakerLastFailureTime = Date.now();

    if (this.circuitBreakerState === "CLOSED") {
      if (this.circuitBreakerFailureCount >= this.CIRCUIT_BREAKER_THRESHOLD) {
        logger.error("[DataCollection] Circuit breaker OPENING after consecutive failures");
        this.circuitBreakerState = "OPEN";
      }
    } else if (this.circuitBreakerState === "HALF_OPEN") {
      logger.warn("[DataCollection] Circuit breaker reopening after failure in HALF_OPEN state");
      this.circuitBreakerState = "OPEN";
      this.circuitBreakerFailureCount = 0;
    }
  }

  // =============== 限流器实现 ===============

  private checkRateLimit(userId: string): boolean {
    const now = Date.now();
    const key = `rate_limit_${userId}`;

    const limiter = this.rateLimiter.get(key);

    if (!limiter || now >= limiter.resetTime) {
      // 创建新的限流记录
      this.rateLimiter.set(key, {
        count: 1,
        resetTime: now + this.RATE_LIMIT_WINDOW,
      });
      return true;
    }

    if (limiter.count >= this.RATE_LIMIT_MAX_REQUESTS) {
      logger.warn(`[DataCollection] Rate limit exceeded for user: ${userId}`);
      return false;
    }

    limiter.count++;
    return true;
  }

  private cleanupRateLimiter(): void {
    const now = Date.now();
    let cleaned = 0;

    for (const [key, limiter] of this.rateLimiter.entries()) {
      if (now >= limiter.resetTime) {
        this.rateLimiter.delete(key);
        cleaned++;
      }
    }

    if (cleaned > 0) {
      logger.debug(`[DataCollection] Cleaned ${cleaned} expired rate limiters`);
    }
  }

  // =============== 验证缓存实现 ===============

  private getCachedValidation(dataHash: string): boolean | null {
    const cached = this.validationCache.get(dataHash);

    if (!cached) {
      return null;
    }

    const now = Date.now();
    if (now - cached.timestamp >= this.VALIDATION_CACHE_TTL) {
      this.validationCache.delete(dataHash);
      return null;
    }

    return cached.valid;
  }

  private setCachedValidation(dataHash: string, valid: boolean): void {
    this.validationCache.set(dataHash, {
      valid,
      timestamp: Date.now(),
    });
  }

  private cleanupValidationCache(): void {
    const now = Date.now();
    let cleaned = 0;

    for (const [key, cache] of this.validationCache.entries()) {
      if (now - cache.timestamp >= this.VALIDATION_CACHE_TTL) {
        this.validationCache.delete(key);
        cleaned++;
      }
    }

    if (cleaned > 0) {
      logger.debug(`[DataCollection] Cleaned ${cleaned} expired validation cache entries`);
    }
  }

  // =============== 错误记录 ===============

  private recordError(message: string, error: any): void {
    this.lastError = `${message}: ${error instanceof Error ? error.message : String(error)}`;
    this.lastErrorTime = Date.now();
  }

  // =============== 降级数据保存 ===============

  private async saveDegradedData(items: BatchWriteItem[]): Promise<void> {
    try {
      const degradedDir = join(this.DATA_DIR, "degraded");
      if (!existsSync(degradedDir)) {
        await mkdir(degradedDir, { recursive: true });
      }

      const filename = `degraded-${Date.now()}.json`;
      const filepath = join(degradedDir, filename);

      await writeFile(filepath, JSON.stringify(items, null, 2));
      logger.info(`[DataCollection] Saved ${items.length} degraded items to ${filename}`);
    } catch (error) {
      logger.error("[DataCollection] Failed to save degraded data:", error);
    }
  }

  public getPerformanceStats(): PerformanceStats {
    return {
      ...this.stats,
      queueSize: this.writeQueue.length,
      cacheHitRate:
        this.stats.dedupeHits > 0 ? this.stats.dedupeHits / (this.stats.totalWrites + this.stats.dedupeHits) : 0,
    };
  }

  public getHealthStatus(): HealthStatus {
    const now = Date.now();
    const uptime = now - this.serviceStartTime;
    const queueUtilization = this.writeQueue.length / this.MAX_QUEUE_SIZE;
    const errorRate = this.stats.totalWrites > 0 ? this.stats.errorCount / this.stats.totalWrites : 0;

    // 判断健康状态
    let status: "healthy" | "degraded" | "unhealthy" = "healthy";

    if (this.circuitBreakerState === "OPEN" || errorRate > 0.5 || queueUtilization > 0.9 || !this.isMongoReady()) {
      status = "unhealthy";
    } else if (
      this.circuitBreakerState === "HALF_OPEN" ||
      errorRate > 0.2 ||
      queueUtilization > 0.7 ||
      this.stats.avgWriteTime > 5000
    ) {
      status = "degraded";
    }

    return {
      status,
      uptime,
      queueUtilization,
      errorRate,
      avgWriteLatency: this.stats.avgWriteTime,
      mongoConnected: this.isMongoReady(),
      lastError: this.lastError,
      lastErrorTime: this.lastErrorTime,
    };
  }

  public resetPerformanceStats() {
    this.stats = {
      totalWrites: 0,
      batchWrites: 0,
      singleWrites: 0,
      avgBatchSize: 0,
      avgWriteTime: 0,
      cacheHitRate: 0,
      queueSize: 0,
      errorCount: 0,
      lastFlushTime: Date.now(),
      retryCount: 0,
      failedRetries: 0,
      dedupeHits: 0,
    };
    this.writeTimeSamples = [];
    logger.info("[DataCollection] Performance stats reset");
  }

  // 优雅关闭服务
  public async gracefulShutdown(): Promise<void> {
    logger.info("[DataCollection] Graceful shutdown requested");
    this.isShuttingDown = true;

    // 等待批量写入队列处理完成
    let waitTime = 0;
    const maxWaitTime = 30000; // 最多等待30秒

    while (this.writeQueue.length > 0 && waitTime < maxWaitTime) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      waitTime += 1000;
      logger.debug(`[DataCollection] Waiting for queue: ${this.writeQueue.length} items, ${waitTime / 1000}s elapsed`);
    }

    // 强制处理剩余的批量写入
    if (this.writeQueue.length > 0) {
      logger.warn(`[DataCollection] Force processing ${this.writeQueue.length} remaining items`);
      await this.processBatch();
    }

    // 清理定时器
    if (this.batchTimer) {
      clearTimeout(this.batchTimer);
      this.batchTimer = null;
    }

    // 输出最终统计
    const finalStats = this.getPerformanceStats();
    logger.info("[DataCollection] Graceful shutdown completed. Final stats:", finalStats);
  }

  private validate(data: any) {
    if (!data || typeof data !== "object") {
      throw new Error("无效的数据格式");
    }
    if (!data.userId || !data.action || !data.timestamp) {
      throw new Error("缺少必需字段");
    }

    // 检查限流
    if (!this.checkRateLimit(data.userId || "anonymous")) {
      throw new Error("请求频率超限，请稍后重试");
    }

    // 生成数据哈希用于缓存验证
    const dataHash = computeHash({
      userId: data.userId,
      action: data.action,
      timestamp: data.timestamp,
    });

    // 检查验证缓存
    const cachedValidation = this.getCachedValidation(dataHash);
    if (cachedValidation !== null) {
      if (!cachedValidation) {
        throw new Error("数据验证失败（缓存）");
      }
      return; // 验证通过（从缓存）
    }

    // 执行完整验证
    try {
      validateDataFields(data);
      // 缓存验证结果
      this.setCachedValidation(dataHash, true);
    } catch (error) {
      // 缓存失败结果
      this.setCachedValidation(dataHash, false);
      throw error;
    }
  }

  // Map 保持插入顺序且写入时间单调递增，因此遇到第一个未过期项即可停止
  private cleanupDedupeCache(now: number) {
    for (const [h, t] of this.hashSeenAt) {
      if (now - t <= this.dedupeTTLms) break;
      this.hashSeenAt.delete(h);
    }
  }

  private prepareRecord = async (data: any) => {
    // 先清洗与裁剪，后做敏感信息脱敏、分类与风控评估
    const sanitizedDetails = ensureSizeLimit(clampDetails(sanitizeForMongo(data.details ?? {})));
    const { redacted, piiDetected, tags: piiTags } = redactPII(sanitizedDetails);

    const { category, tags: catTags } = classify(String(data.action || ""), redacted);
    const hash = computeHash({ userId: data.userId, action: data.action, redacted });
    const now = Date.now();
    this.cleanupDedupeCache(now);
    const lastSeen = this.hashSeenAt.get(hash) || 0;
    const duplicate = now - lastSeen < this.dedupeTTLms;

    // 记录去重缓存命中
    if (duplicate) {
      this.stats.dedupeHits++;
    }

    // 先删后插：保证条目移动到插入顺序末尾，使 cleanupDedupeCache 的前缀扫描成立
    this.hashSeenAt.delete(hash);
    this.hashSeenAt.set(hash, now);

    const risk = await evaluateRisk(this.riskEngine, { details: redacted });

    if (risk.blocked) {
      logger.warn("[DataCollection] 风控判定为拦截", {
        userId: data.userId,
        action: data.action,
        riskLevel: risk.riskLevel,
        reason: risk.reason,
      });

      // RC-10：把风控拦截接成账户维度的信号，由 evaluateAccountRisk 聚合进 riskScore/riskTier。
      recordAbuseSignal({
        userId: typeof data.userId === "string" ? data.userId : "",
        fingerprint:
          typeof (redacted as { fingerprint?: unknown })?.fingerprint === "string"
            ? String((redacted as { fingerprint?: unknown }).fingerprint)
            : "data-collection",
        action: String(data.action || "unknown"),
        riskScore: risk.riskScore,
        riskLevel: risk.riskLevel,
        reason: risk.reason,
        flags: risk.flags,
        ipAddress:
          typeof (redacted as { ip?: unknown })?.ip === "string"
            ? String((redacted as { ip?: unknown }).ip)
            : "",
      });
    }

    const allTags = Array.from(
      new Set([
        ...(piiTags || []),
        ...(catTags || []),
        ...(risk.flags || []),
        ...(risk.blocked ? ["RISK_BLOCKED"] : []),
      ]),
    );

    // 可选：加密存储原始详情（仅管理员后台可解密查看）
    const encryptedRaw = encryptRawDetails(data.details, this.rawSecret);

    return {
      userId: data.userId,
      action: data.action,
      timestamp: data.timestamp,
      details: redacted,
      riskScore: risk.riskScore,
      riskLevel: risk.riskLevel,
      analysis: {
        piiDetected,
        duplicate,
        hash,
        flags: risk.flags,
        blocked: risk.blocked,
        blockReason: risk.reason,
      },
      hash,
      duplicate,
      category,
      tags: allTags,
      encryptedRaw,
    };
  };

  // 仅供后台路由调用：解密原始详情
  public decryptRawDetails(doc: any): any | null {
    return decryptRawDetailsHelper(doc, this.rawSecret);
  }

  private async saveToMongo(data: any): Promise<string> {
    // 检查断路器状态
    if (!this.checkCircuitBreaker()) {
      throw new Error("Circuit breaker is OPEN - MongoDB operations are temporarily suspended");
    }

    if (mongoose.connection.readyState !== 1) {
      throw new Error("MongoDB 未连接");
    }

    const startTime = Date.now();

    try {
      const doc = {
        userId: data.userId,
        action: data.action,
        timestamp: data.timestamp,
        details: data.details,
        riskScore: Number(data.riskScore || 0),
        riskLevel: data.riskLevel || "LOW",
        analysis: data.analysis || {},
        hash: data.hash || undefined,
        duplicate: Boolean(data.duplicate),
        category: data.category || undefined,
        tags: Array.isArray(data.tags) ? data.tags.slice(0, 50) : [],
        encryptedRaw: data.encryptedRaw || undefined,
      } as any;

      // 添加超时保护
      const created = (await withOperationTimeout(DataCollectionModel.create(doc), 10000, "MongoDB write timeout")) as any;

      // 更新性能统计
      const writeTime = Date.now() - startTime;
      this.updatePerformanceStats(1, writeTime, false);

      // 断路器：成功操作
      this.recordCircuitBreakerSuccess();

      logger.debug("Data saved to MongoDB (single write)", {
        writeTime,
        userId: data.userId,
        action: data.action,
      });

      return created?._id ? String(created._id) : "";
    } catch (error) {
      // 断路器：失败操作
      this.recordCircuitBreakerFailure();
      this.recordError("MongoDB write failed", error);
      throw error;
    }
  }

  // 批量写入入口方法
  private async addToBatchQueue(data: any): Promise<void> {
    // 检查队列大小限制
    if (this.writeQueue.length >= this.MAX_QUEUE_SIZE) {
      logger.warn(`[DataCollection] Queue size limit reached (${this.MAX_QUEUE_SIZE}), forcing batch process`);
      await this.processBatch();
    }

    // 添加到批量队列
    const batchItem: BatchWriteItem = {
      data,
      timestamp: Date.now(),
      retryCount: 0,
    };

    this.writeQueue.push(batchItem);
    this.stats.queueSize = this.writeQueue.length;

    // 如果达到批量大小，立即处理
    if (this.writeQueue.length >= this.BATCH_SIZE) {
      setImmediate(() => this.processBatch());
    } else if (!this.batchTimer) {
      // 设置超时处理
      this.batchTimer = setTimeout(() => {
        this.batchTimer = null;
        this.processBatch();
      }, this.BATCH_TIMEOUT);
    }
  }

  private async saveToFile(data: any): Promise<void> {
    const saveDir = process.env.NODE_ENV === "test" ? this.TEST_DATA_DIR : this.DATA_DIR;
    const saveFile = join(saveDir, `data-${Date.now()}.json`);
    if (!existsSync(saveDir)) {
      await mkdir(saveDir, { recursive: true });
    }
    const serializable = {
      userId: data.userId,
      action: data.action,
      timestamp: data.timestamp,
      details: data.details,
      riskScore: Number(data.riskScore || 0),
      riskLevel: data.riskLevel || "LOW",
      analysis: data.analysis || {},
      hash: data.hash || undefined,
      duplicate: Boolean(data.duplicate),
      category: data.category || undefined,
      tags: Array.isArray(data.tags) ? data.tags.slice(0, 50) : [],
      encryptedRaw: data.encryptedRaw || undefined,
    };
    await writeFile(saveFile, JSON.stringify(serializable, null, 2));
    logger.info("Data saved to local file");
  }

  public async saveData(
    data: any,
    mode: StorageMode = "both",
    forceBatch = true,
  ): Promise<{ savedTo: StorageMode | "mongo_fallback_file" | "batch_queued"; id?: string; error?: string }> {
    try {
      // 验证数据（包含限流检查）
      this.validate(data);

      // 智能预处理与分析（带超时保护）
      const prepared = (await withOperationTimeout(this.prepareRecord(data), 5000, "Data preparation timeout")) as any;

      if (mode === "file") {
        await this.saveToFile(prepared);
        return { savedTo: "file" };
      }

      if (process.env.NODE_ENV === "test" && mode === "both") {
        await this.saveToFile(prepared);
        return { savedTo: "file" };
      }

      // 如果服务正在关闭，强制同步写入
      if (this.isShuttingDown) {
        forceBatch = false;
      }

      // 如果断路器打开，自动降级到文件存储（仅当mode为mongo或both时）
      if (!this.checkCircuitBreaker() && (mode === "mongo" || mode === "both")) {
        logger.warn("[DataCollection] Circuit breaker is OPEN, falling back to file storage");
        await this.saveToFile(prepared);
        return { savedTo: "mongo_fallback_file", error: "Circuit breaker active" };
      }

      if (mode === "mongo") {
        if (forceBatch && !this.isShuttingDown) {
          // 使用批量写入队列
          await this.addToBatchQueue(prepared);
          return { savedTo: "mongo" };
        } else {
          // 直接写入
          try {
            const id = await this.saveToMongo(prepared);
            return { savedTo: "mongo", id };
          } catch (err) {
            logger.error("[DataCollection] Direct MongoDB write failed:", err);
            throw err;
          }
        }
      }

      // both: 优先 Mongo，失败则文件兜底
      try {
        if (forceBatch && !this.isShuttingDown) {
          // 使用批量写入队列
          await this.addToBatchQueue(prepared);
          return { savedTo: "both" };
        } else {
          // 直接写入
          const id = await this.saveToMongo(prepared);
          return { savedTo: "both", id };
        }
      } catch (err) {
        const errorMsg = err instanceof Error ? err.message : String(err);
        logger.error("[DataCollection] MongoDB 保存失败，回退到本地文件:", err);

        try {
          await this.saveToFile(prepared);
          return { savedTo: "mongo_fallback_file", error: errorMsg };
        } catch (fileErr) {
          logger.error("[DataCollection] File fallback also failed:", fileErr);
          throw new Error(`Both MongoDB and file storage failed: ${errorMsg}`);
        }
      }
    } catch (error) {
      const _errorMsg = error instanceof Error ? error.message : String(error);
      logger.error("[DataCollection] saveData failed:", error);
      this.recordError("saveData failed", error);
      throw error;
    }
  }

  // 强制刷新批量队列（用于测试或紧急情况）
  public async flushBatchQueue(): Promise<{ flushedCount: number; remainingCount: number }> {
    const initialCount = this.writeQueue.length;

    if (initialCount === 0) {
      return { flushedCount: 0, remainingCount: 0 };
    }

    logger.info(`[DataCollection] Manual flush requested: ${initialCount} items in queue`);

    await this.processBatch();

    const remainingCount = this.writeQueue.length;
    const flushedCount = initialCount - remainingCount;

    logger.info(`[DataCollection] Manual flush completed: ${flushedCount} flushed, ${remainingCount} remaining`);

    return { flushedCount, remainingCount };
  }

  // =============== Admin management helpers (Mongo only) ===============
  public isMongoReady(): boolean {
    return mongoose.connection.readyState === 1;
  }

  public async list(params: {
    page?: number;
    limit?: number;
    userId?: string;
    action?: string;
    start?: string;
    end?: string;
    sort?: "desc" | "asc";
    riskLevel?: string;
    category?: string;
  }): Promise<{ items: any[]; total: number; page: number; limit: number; executionTime: number }> {
    return listRecords(params, this.adminQueryDeps);
  }

  public async getById(id: string): Promise<any | null> {
    return getRecordById(id, this.adminQueryDeps);
  }

  public async deleteById(id: string): Promise<{ deleted: boolean; executionTime: number }> {
    return deleteRecordById(id, this.adminQueryDeps);
  }

  public async deleteBatch(ids: string[]): Promise<{ deletedCount: number; executionTime: number; errors: string[] }> {
    return deleteRecordsBatch(ids, this.adminQueryDeps);
  }

  // 删除全部数据收集记录（管理员）
  public async deleteAll(): Promise<{ deletedCount: number; executionTime: number }> {
    return deleteAllRecords(this.adminQueryDeps);
  }

  // Action 版本：封装确认校验与响应体
  public async deleteAllAction(payload: { confirm?: boolean }): Promise<{ statusCode: number; body: any }> {
    return deleteAllRecordsAction(payload, () => this.deleteAll());
  }

  public async getStats() {
    return getCollectionStats(this.adminQueryDeps);
  }
}

export const dataCollectionService = DataCollectionService.getInstance();

/**
 * 把「风控引擎判定拦截」写成账户维度的滥用信号（RC-10 / RC-20）。
 *
 * 事件类型固定 `ACCOUNT_ABUSE_*` 前缀 —— `evaluateAccountRisk` 的账户聚合正是按这个前缀计数
 *（见 `accountRiskService.ACCOUNT_ABUSE_EVENT_PREFIX`），因此这里命名不能再自由发挥。
 *
 * 写失败只记日志：这是增强信号，不能因为它把上报链路打成 500。
 */
function recordAbuseSignal(params: {
  userId: string;
  fingerprint: string;
  action: string;
  riskScore: number;
  riskLevel: string;
  reason?: string;
  flags?: string[];
  ipAddress?: string;
}): void {
  // 事件名前缀由 accountRiskService 统一维护（ACCOUNT_ABUSE_*）—— 各调用点自己拼随时会漂，
  // 而账户聚合正是按该前缀计数（漂一个字母就变成“拦了但风险分不动”）。
  recordAccountAbuseSignal({
    userId: params.userId,
    eventType: "ACCOUNT_ABUSE_RISK_BLOCKED",
    fingerprint: params.fingerprint,
    action: params.action,
    reason: params.reason,
    riskScore: params.riskScore,
    flags: params.flags,
    ipAddress: params.ipAddress,
  });
}

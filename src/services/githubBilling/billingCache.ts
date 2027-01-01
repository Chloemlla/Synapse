import mongoose from "mongoose";
import logger from "../../utils/logger";
import {
  CACHE_LIMIT_SWEEP_INTERVAL_MS,
  GitHubBillingCacheModel,
  type GitHubBillingUsage,
  type ParsedCurlCommand,
} from "./typesAndHelpers";

let cacheLimitSweeper: ReturnType<typeof setInterval> | null = null;

/** 预热去重锁：同一 customerId 同时只允许一个预热在飞，避免扇出。 */
export const warmupLocks = new Map<string, Promise<void>>();

function startCacheLimitSweeper(): void {
  if (cacheLimitSweeper) {
    return;
  }
  cacheLimitSweeper = setInterval(() => {
    if (mongoose.connection.readyState !== 1) {
      return;
    }
    void enforceCacheLimit();
  }, CACHE_LIMIT_SWEEP_INTERVAL_MS);
  cacheLimitSweeper.unref?.();
}

/**
 * 从缓存获取 GitHub Billing 数据（智能缓存策略）
 */
export async function getCachedBillingData(
  customerId: string,
  config?: ParsedCurlCommand,
  onWarmup?: (customerId: string, config?: ParsedCurlCommand) => Promise<void>,
): Promise<GitHubBillingUsage | null> {
  try {
    if (mongoose.connection.readyState !== 1) {
      return null;
    }

    const cached = await GitHubBillingCacheModel.findOne({
      customerId,
      expiresAt: { $gt: new Date() },
    });

    if (cached) {
      // 更新访问统计
      await GitHubBillingCacheModel.updateOne(
        { customerId },
        {
          $inc: { accessCount: 1 },
          $set: { lastAccessed: new Date() },
        },
      );

      // 检查是否需要预热缓存（距离过期时间小于25%时）
      const now = new Date();
      const timeToExpire = cached.expiresAt.getTime() - now.getTime();
      const totalTTL = cached.expiresAt.getTime() - cached.createdAt.getTime();

      if (timeToExpire < totalTTL * 0.25 && onWarmup) {
        // 异步预热缓存，不阻塞当前请求
        onWarmup(customerId, config).catch((error: Error) => {
          logger.warn(`缓存预热失败 (客户ID: ${customerId}):`, error);
        });
      }

      return cached.data;
    }

    return null;
  } catch (error) {
    logger.error("获取缓存的 GitHub Billing 数据失败:", error);
    return null;
  }
}

/**
 * 计算智能TTL - 基于访问模式调整缓存时间
 */
export async function calculateIntelligentTTL(customerId: string): Promise<number> {
  try {
    const cached = await GitHubBillingCacheModel.findOne({ customerId });

    if (!cached) {
      return 60; // 默认60分钟
    }

    const accessCount = cached.accessCount || 0;
    const priority = cached.priority || "medium";

    // 基础TTL
    let baseTTL = 60;

    // 根据优先级调整
    switch (priority) {
      case "high":
        baseTTL = 120; // 高优先级缓存更长时间
        break;
      case "low":
        baseTTL = 30; // 低优先级缓存较短时间
        break;
      default:
        baseTTL = 60; // 中等优先级
    }

    // 根据访问频率调整
    if (accessCount > 50) {
      baseTTL *= 1.5; // 高频访问延长50%
    } else if (accessCount > 20) {
      baseTTL *= 1.2; // 中频访问延长20%
    } else if (accessCount < 5) {
      baseTTL *= 0.8; // 低频访问减少20%
    }

    // 限制TTL范围在15分钟到4小时之间
    return Math.max(15, Math.min(240, Math.round(baseTTL)));
  } catch (error) {
    logger.error("计算智能TTL失败:", error);
    return 60; // 出错时返回默认值
  }
}

/**
 * 缓存大小限制和LRU淘汰
 */
export async function enforceCacheLimit(): Promise<void> {
  try {
    const MAX_CACHE_SIZE = 1000; // 最大缓存条目数

    // 先用 O(1) 的元数据估算做触发判断，避免每次都全集合计数
    const estimatedCount = await GitHubBillingCacheModel.estimatedDocumentCount();
    if (estimatedCount <= MAX_CACHE_SIZE) {
      return;
    }

    const totalCount = await GitHubBillingCacheModel.countDocuments();

    if (totalCount > MAX_CACHE_SIZE) {
      const excessCount = totalCount - MAX_CACHE_SIZE;

      // 按最后访问时间排序，删除最久未访问的记录
      const oldestEntries = await GitHubBillingCacheModel.find()
        .sort({ lastAccessed: 1, accessCount: 1 })
        .limit(excessCount)
        .select("customerId");

      const customerIdsToDelete = oldestEntries.map((entry) => entry.customerId);

      // soft-delete-exempt: ephemeral cache or admin config key cleanup
      await GitHubBillingCacheModel.deleteMany({
        customerId: { $in: customerIdsToDelete },
      });

      logger.info(`LRU淘汰: 删除了 ${excessCount} 个最久未访问的缓存条目`);
    }
  } catch (error) {
    logger.error("执行缓存限制失败:", error);
  }
}

/**
 * 缓存 GitHub Billing 数据（增强版）
 */
export async function cacheBillingData(
  customerId: string,
  data: GitHubBillingUsage,
  ttlMinutes: number = 60,
): Promise<void> {
  try {
    if (mongoose.connection.readyState !== 1) {
      return;
    }

    // 缓存上限改为后台定时淘汰，不再阻塞写入路径
    startCacheLimitSweeper();

    const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);
    const now = new Date();

    await GitHubBillingCacheModel.findOneAndUpdate(
      { customerId },
      {
        $set: {
          data,
          lastUpdated: now,
          expiresAt,
          lastAccessed: now,
        },
        $setOnInsert: {
          createdAt: now,
          accessCount: 0,
          priority: "medium",
        },
      },
      { upsert: true },
    );

    logger.info(`GitHub Billing 数据已缓存，客户ID: ${customerId}, 过期时间: ${expiresAt}`);
  } catch (error) {
    logger.error("缓存 GitHub Billing 数据失败:", error);
    // 缓存失败不应该影响主要功能，所以不抛出错误
  }
}

/**
 * 获取缓存性能统计
 */
export async function getCachePerformanceMetrics(): Promise<{
  totalEntries: number;
  hitRate: number;
  avgAccessCount: number;
  cacheSize: number;
  expiredEntries: number;
  topAccessedEntries: Array<{ customerId: string; accessCount: number }>;
}> {
  try {
    if (mongoose.connection.readyState !== 1) {
      return {
        totalEntries: 0,
        hitRate: 0,
        avgAccessCount: 0,
        cacheSize: 0,
        expiredEntries: 0,
        topAccessedEntries: [],
      };
    }

    const now = new Date();

    // 基础统计
    const totalEntries = await GitHubBillingCacheModel.countDocuments();
    const expiredEntries = await GitHubBillingCacheModel.countDocuments({
      expiresAt: { $lt: now },
    });

    // 访问统计
    const accessStats = await GitHubBillingCacheModel.aggregate([
      {
        $group: {
          _id: null,
          avgAccessCount: { $avg: "$accessCount" },
          totalAccessCount: { $sum: "$accessCount" },
        },
      },
    ]);

    // 热门缓存条目
    const topAccessed = await GitHubBillingCacheModel.find()
      .sort({ accessCount: -1 })
      .limit(10)
      .select("customerId accessCount");

    // 计算缓存大小（估算）
    const sampleEntry = await GitHubBillingCacheModel.findOne();
    const estimatedEntrySize = sampleEntry ? JSON.stringify(sampleEntry.toObject()).length : 1024;
    const cacheSize = totalEntries * estimatedEntrySize;

    // 计算命中率（基于访问次数）
    const avgAccessCount = accessStats[0]?.avgAccessCount || 0;
    const hitRate = totalEntries > 0 ? Math.min(avgAccessCount / 10, 1) : 0;

    return {
      totalEntries,
      hitRate: Math.round(hitRate * 100) / 100,
      avgAccessCount: Math.round(avgAccessCount * 100) / 100,
      cacheSize,
      expiredEntries,
      topAccessedEntries: topAccessed.map((entry) => ({
        customerId: entry.customerId,
        accessCount: entry.accessCount,
      })),
    };
  } catch (error) {
    logger.error("获取缓存性能统计失败:", error);
    return {
      totalEntries: 0,
      hitRate: 0,
      avgAccessCount: 0,
      cacheSize: 0,
      expiredEntries: 0,
      topAccessedEntries: [],
    };
  }
}

/**
 * 记录缓存命中/未命中
 */
export async function recordCacheMetrics(customerId: string, hit: boolean): Promise<void> {
  try {
    // 这里可以扩展为更详细的指标收集
    // 目前通过 getCachedBillingData 中的 accessCount 更新来跟踪
    if (hit) {
      logger.info(`缓存命中: ${customerId}`);
    } else {
      logger.info(`缓存未命中: ${customerId}`);
    }
  } catch (error) {
    logger.error("记录缓存指标失败:", error);
  }
}

/**
 * 清除指定客户的缓存
 */
export async function clearCache(customerId: string): Promise<void> {
  try {
    if (mongoose.connection.readyState === 1) {
      // soft-delete-exempt: ephemeral cache or admin config key cleanup
      await GitHubBillingCacheModel.deleteOne({ customerId });
      logger.info(`已清除客户 ${customerId} 的缓存`);
    }
  } catch (error) {
    logger.error("清除缓存失败:", error);
    throw new Error(`清除缓存失败: ${error instanceof Error ? error.message : "未知错误"}`);
  }
}

/**
 * 清除所有过期缓存
 */
export async function clearExpiredCache(): Promise<void> {
  try {
    if (mongoose.connection.readyState === 1) {
      // soft-delete-exempt: ephemeral cache or admin config key cleanup
      const result = await GitHubBillingCacheModel.deleteMany({
        expiresAt: { $lt: new Date() },
      });
      logger.info(`已清除 ${result.deletedCount} 条过期缓存`);
    }
  } catch (error) {
    logger.error("清除过期缓存失败:", error);
    throw new Error(`清除过期缓存失败: ${error instanceof Error ? error.message : "未知错误"}`);
  }
}

/**
 * 获取所有缓存的客户ID列表
 */
export async function getCachedCustomerIds(): Promise<string[]> {
  try {
    if (mongoose.connection.readyState !== 1) {
      return [];
    }

    const cached = await GitHubBillingCacheModel.find({ expiresAt: { $gt: new Date() } }, { customerId: 1 });

    return cached.map((item) => item.customerId);
  } catch (error) {
    logger.error("获取缓存客户ID列表失败:", error);
    return [];
  }
}

/**
 * 获取所有缓存的客户详细信息
 */
export async function getCachedCustomersDetails(): Promise<
  Array<{
    customerId: string;
    lastFetched: string;
    billableAmount: number;
  }>
> {
  try {
    logger.info(`[getCachedCustomersDetails] 开始获取缓存客户详细信息`);

    if (mongoose.connection.readyState !== 1) {
      logger.warn(`[getCachedCustomersDetails] MongoDB连接状态异常: ${mongoose.connection.readyState}`);
      return [];
    }

    logger.info(`[getCachedCustomersDetails] MongoDB连接正常，查询缓存数据`);

    const cached = await GitHubBillingCacheModel.find(
      { expiresAt: { $gt: new Date() } },
      { customerId: 1, lastUpdated: 1, data: 1, accessCount: 1, createdAt: 1 },
    );

    logger.info(`[getCachedCustomersDetails] 找到 ${cached.length} 个有效缓存条目`);

    return cached.map((item) => {
      // 尝试多种可能的字段名来获取计费金额
      let billableAmount = 0;
      if (item.data) {
        const data = item.data as any;

        // 优先尝试新的折扣格式中的 billable_amount
        billableAmount =
          data?.billable_amount ||
          // 实际的API响应结构 data.usage.billableAmount
          data?.usage?.billableAmount ||
          data?.data?.usage?.billableAmount ||
          // 备用：标准的 GitHub API 字段名
          data.billable_usage ||
          data.total_usage ||
          // 其他可能的嵌套字段
          data?.usage?.billable_usage ||
          data?.billing?.billable_usage ||
          data?.amount ||
          0;

        // 如果有折扣详情，尝试计算总金额
        if (billableAmount === 0 && data?.discount_details && Array.isArray(data.discount_details)) {
          billableAmount = data.discount_details.reduce((total: number, discount: any) => {
            return total + (discount.currentAmount || 0);
          }, 0);
        }
      }

      logger.info(`[getCachedCustomersDetails] 处理客户 ${item.customerId}:`);
      logger.info(`  - 最后更新: ${item.lastUpdated.toISOString()}`);
      logger.info(`  - 访问次数: ${item.accessCount || 0}`);
      logger.info(`  - 创建时间: ${item.createdAt?.toISOString() || "未知"}`);
      logger.info(`  - 计费金额: $${billableAmount}`);
      logger.info(`  - 数据大小: ${item.data ? JSON.stringify(item.data).length : 0} bytes`);

      const result = {
        customerId: item.customerId,
        lastFetched: item.lastUpdated.toISOString(),
        billableAmount: billableAmount,
      };

      logger.info(`[getCachedCustomersDetails] 返回结果:`, result);
      return result;
    });
  } catch (error) {
    logger.error("获取缓存客户详细信息失败:", error);
    return [];
  }
}

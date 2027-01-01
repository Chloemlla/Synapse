import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import axios from "axios";
import { load } from "cheerio";
import { mongoose } from "../services/mongoService";
import logger from "../utils/logger";
import { registerBackgroundTaskStopper } from "../utils/backgroundTaskRegistry";
import {
  ImageRecordModel,
  LatestRecordModel,
  type ChatProviderDoc,
} from "./librechat/models";
import {
  buildChatFailureDiagnostics,
  buildChatProviderFailureAttempt,
  mergeChatProviderFailureAttempt,
} from "./librechat/diagnostics";
import { SerialAtomicJsonWriter } from "./librechat/atomicJsonWriter";
import {
  assertConversationOwnerKey,
  normalizeChatHistory,
} from "./librechat/history";
import type {
  ChatFailureDiagnostics,
  ChatHistory,
  ChatMessage,
  ChatProviderFailureAttempt,
  ImageRecord,
  PaginationOptions,
  SSEClient,
} from "./librechat/types";
import {
  buildWireRequest,
  extractWireText,
  normalizeWire,
  validateContentParts,
  wireStreamEvent,
  type ChatWireFormat,
  type WireChatContent,
  type WireChatMessage,
} from "./librechat/wire";
import { type ProviderRequirement, type ResolvedProvider } from "./librechat/selection";
import { sanitizeAssistantText } from "./librechat/sanitize";
import type { StructuredSpec } from "./librechat/structured";
import type {
  StructuredExtractionOutcome,
  StructuredQuorumOutcome,
} from "./librechat/structuredRunner";
import {
  isModelIdentityQuery,
  LIBRECHAT_SYSTEM_PROMPT,
  normalizeBaseUrl,
  type ChatOnceResult,
  type InternalConversationMeta,
  type ProviderDescriptor,
  type SendMessageOptions,
} from "./librechat/typesAndHelpers";
import {
  buildProviderTryListFromCache,
  describeProviderCandidates,
  envProviderCandidate,
  executeChatOnce,
  executeExtractStructured,
  executeExtractStructuredQuorum,
  getProvidersFreshFromCache,
  loadProvidersFromDb,
  type ProviderCacheState,
} from "./librechat/providers";
import {
  appendHistoryMessageToStore,
  clearOwnerMessagesInStore,
  countMemoryMessages,
  ensureFileHistoryLoaded,
  getMemoryMessages,
  getOwnerMessagesFromStore,
  markFallbackWritePending,
  markMongoOwnerHealthy,
  mergeOwnerMessages,
  prepareOwnerHistory as prepareOwnerHistoryInStore,
  reconcileOwnerAfterMongoWrite,
  removeHistoryMessagesFromStore,
  replaceHistoryMessageInStore,
  replaceMemoryOwnerMessages,
  saveChatHistoryToFile,
  updateHistoryMessageContentInStore,
  withOwnerLock,
  type HistoryStoreContext,
} from "./librechat/historyStore";
import {
  cleanupSSEClients,
  indexSSEClient,
  registerSSEClient as registerSSEClientInHub,
  removeSSEClient as removeSSEClientInHub,
  sendSSENotification as sendSSENotificationInHub,
  startSSECleanup,
  unindexSSEClient,
  type SSEHubState,
} from "./librechat/sseHub";
import {
  adminBatchDeleteUsersOp,
  adminDeleteAllUsersActionOp,
  adminDeleteAllUsersOp,
  adminDeleteGuestHistoriesOp,
  adminDeleteUserOp,
  adminGetUserHistoryOp,
  adminListUsersOp,
  exportHistoryTextOp,
  type AdminOpsContext,
} from "./librechat/adminOps";

export type { ProviderDescriptor, ChatOnceResult, SendMessageOptions };

class LibreChatService {
  private static instance: LibreChatService;
  private latestRecord: ImageRecord | null = null;
  private readonly DATA_DIR = join(process.cwd(), "data");
  private readonly DATA_FILE = join(this.DATA_DIR, "lc_data.json");
  private readonly CHAT_HISTORY_FILE = join(this.DATA_DIR, "chat_history.json");
  private isRunning: boolean = false;
  private intervalId: NodeJS.Timeout | null = null;
  private chatHistory: ChatMessage[] = [];
  private readonly historyWriter = new SerialAtomicJsonWriter();
  private readonly ownerLocks = new Map<string, Promise<void>>();
  private readonly ownersUsingFileFallback = new Set<string>();
  private readonly ownersWithPendingFallbackWrites = new Set<string>();
  private readonly fallbackBaselines = new Map<string, ChatMessage[]>();
  private readonly initializationPromise: Promise<void>;
  private fileHistoryLoaded = false;
  private fileHistoryLoadPromise: Promise<void> | null = null;
  private restoreFileHistoryOnFallback = true;
  private readonly MAX_MEMORY_MESSAGES = 10000; // 限制内存中的最大消息数量
  private readonly MAX_USER_MESSAGES = 1000; // 限制单个用户的最大消息数量

  // provider 缓存（Mongo 可配置多组）
  private providersCache: ChatProviderDoc[] = [];
  private providersLoadedAt: number = 0;
  private readonly PROVIDERS_TTL_MS = 60_000;

  // 新增：SSE 连接管理
  private sseClients: Map<string, SSEClient> = new Map();
  private readonly sseClientsByOwner = new Map<string, Set<SSEClient>>();
  private sseCleanupInterval: NodeJS.Timeout | null = null;
  private readonly MAX_SSE_CLIENTS = 1000; // 限制最大 SSE 连接数
  private readonly MAX_SSE_CLIENTS_PER_OWNER = 10; // G3-20: 同一 ownerKey 的连接数上限

  private readonly providerState: ProviderCacheState;
  private readonly historyContext: HistoryStoreContext;
  private readonly sseState: SSEHubState;
  private readonly adminContext: AdminOpsContext;

  private constructor() {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;

    this.providerState = {
      get providersCache() {
        return self.providersCache;
      },
      set providersCache(value) {
        self.providersCache = value;
      },
      get providersLoadedAt() {
        return self.providersLoadedAt;
      },
      set providersLoadedAt(value) {
        self.providersLoadedAt = value;
      },
      get PROVIDERS_TTL_MS() {
        return self.PROVIDERS_TTL_MS;
      },
    };

    this.historyContext = {
      get chatHistory() {
        return self.chatHistory;
      },
      set chatHistory(value) {
        self.chatHistory = value;
      },
      get historyWriter() {
        return self.historyWriter;
      },
      get ownerLocks() {
        return self.ownerLocks;
      },
      get ownersUsingFileFallback() {
        return self.ownersUsingFileFallback;
      },
      get ownersWithPendingFallbackWrites() {
        return self.ownersWithPendingFallbackWrites;
      },
      get fallbackBaselines() {
        return self.fallbackBaselines;
      },
      get initializationPromise() {
        return self.initializationPromise;
      },
      get fileHistoryLoaded() {
        return self.fileHistoryLoaded;
      },
      set fileHistoryLoaded(value) {
        self.fileHistoryLoaded = value;
      },
      get fileHistoryLoadPromise() {
        return self.fileHistoryLoadPromise;
      },
      set fileHistoryLoadPromise(value) {
        self.fileHistoryLoadPromise = value;
      },
      get restoreFileHistoryOnFallback() {
        return self.restoreFileHistoryOnFallback;
      },
      set restoreFileHistoryOnFallback(value) {
        self.restoreFileHistoryOnFallback = value;
      },
      get CHAT_HISTORY_FILE() {
        return self.CHAT_HISTORY_FILE;
      },
      get MAX_MEMORY_MESSAGES() {
        return self.MAX_MEMORY_MESSAGES;
      },
      get MAX_USER_MESSAGES() {
        return self.MAX_USER_MESSAGES;
      },
    };

    this.sseState = {
      get sseClients() {
        return self.sseClients;
      },
      set sseClients(value) {
        self.sseClients = value;
      },
      get sseClientsByOwner() {
        return self.sseClientsByOwner;
      },
      get sseCleanupInterval() {
        return self.sseCleanupInterval;
      },
      set sseCleanupInterval(value) {
        self.sseCleanupInterval = value;
      },
      get MAX_SSE_CLIENTS() {
        return self.MAX_SSE_CLIENTS;
      },
      get MAX_SSE_CLIENTS_PER_OWNER() {
        return self.MAX_SSE_CLIENTS_PER_OWNER;
      },
    };

    this.adminContext = {
      get chatHistory() {
        return self.chatHistory;
      },
      set chatHistory(value) {
        self.chatHistory = value;
      },
      saveChatHistory: () => self.saveChatHistory(),
      getOwnerMessages: (ownerKey: string) => self.getOwnerMessages(ownerKey),
    };

    registerBackgroundTaskStopper(() => this.cleanup());
    this.initializationPromise = this.initializeService();
    this.startSSECleanup();
  }

  public static getInstance(): LibreChatService {
    if (!LibreChatService.instance) {
      LibreChatService.instance = new LibreChatService();
    }
    return LibreChatService.instance;
  }

  private async initializeService() {
    try {
      if (mongoose.connection.readyState === 1) {
        // MongoDB: 加载最新记录（优先从单例集合获取）
        const latestDoc = await LatestRecordModel.findById("latest").lean();
        if (latestDoc) {
          const d: any = latestDoc;
          this.latestRecord = {
            updateTime: d.updateTime,
            updateTimeShanghai: d.updateTimeShanghai,
            imageUrl: d.imageUrl,
          };
          logger.info("从 MongoDB 加载最新的 LibreChat 记录 (librechat_latest)");
        } else {
          // 回退：尝试从历史图片集合中读取最近一条（仅保留 imageUrl）
          const latest = await ImageRecordModel.findOne().sort({ createdAt: -1 }).lean();
          this.latestRecord = latest
            ? { updateTime: new Date().toISOString(), imageUrl: (latest as any).imageUrl }
            : null;
          if (this.latestRecord) {
            logger.info("从 MongoDB 加载回退的 LibreChat 图片记录 (librechat_images)");
          }
        }
        // MongoDB 历史按 owner 按需读取，避免把单个 owner 的文档误当作全局历史。
        this.chatHistory = [];
        this.restoreFileHistoryOnFallback = false;
        logger.info("MongoDB 聊天历史已启用按 owner 延迟加载");
        if (!this.isRunning && process.env.NODE_ENV !== "test") {
          this.startPeriodicCheck();
        }
        // 预加载 providers（忽略失败，不阻塞服务）
        this.loadProviders().catch(() => undefined);
        return;
      }
    } catch (error) {
      logger.error("从 MongoDB 加载 LibreChat 数据失败，降级为本地文件:", error);
    }
    // 本地文件兜底
    try {
      if (!existsSync(this.DATA_DIR)) {
        await mkdir(this.DATA_DIR, { recursive: true });
        logger.info("创建 LibreChat 服务的数据目录");
      }
      if (existsSync(this.DATA_FILE)) {
        const data = await readFile(this.DATA_FILE, "utf-8");
        this.latestRecord = JSON.parse(data);
        logger.info("加载之前的 LibreChat 镜像记录");
      }
      if (existsSync(this.CHAT_HISTORY_FILE)) {
        const data = await readFile(this.CHAT_HISTORY_FILE, "utf-8");
        const parsed = JSON.parse(data);
        const rawMessages = Array.isArray(parsed) ? (parsed as ChatMessage[]) : [];
        this.chatHistory = normalizeChatHistory(rawMessages);
        const dropped = rawMessages.length - this.chatHistory.length;
        logger.info(`从本地文件加载聊天历史: ${this.chatHistory.length} 条消息`);
        if (dropped > 0) logger.warn(`忽略了 ${dropped} 条缺少有效 owner 的旧聊天消息`);
      }
      this.fileHistoryLoaded = true;
      if (!this.isRunning && process.env.NODE_ENV !== "test") {
        this.startPeriodicCheck();
      }
    } catch (error) {
      logger.error("Error initializing LibreChat service:", error);
    }
  }

  private async saveRecord(record: ImageRecord) {
    try {
      await writeFile(this.DATA_FILE, JSON.stringify(record, null, 2));
      this.latestRecord = record;
      logger.info(`已保存新的 LibreChat 镜像记录: ${record.imageUrl}`);
      // 同步保存到 MongoDB（单例 upsert）
      if (mongoose.connection.readyState === 1) {
        await LatestRecordModel.findByIdAndUpdate(
          "latest",
          { ...record, updatedAt: new Date() },
          { upsert: true, setDefaultsOnInsert: true },
        );
        logger.info("已将最新的 LibreChat 记录写入/更新到 MongoDB");
      }
    } catch (error) {
      logger.error("保存 LibreChat 记录时出错:", error);
    }
  }

  private async saveChatHistory() {
    return saveChatHistoryToFile(this.historyContext);
  }

  private async loadProviders(): Promise<ChatProviderDoc[]> {
    return loadProvidersFromDb(this.providerState);
  }

  private async getProvidersFresh(): Promise<ChatProviderDoc[]> {
    return getProvidersFreshFromCache(this.providerState);
  }

  /** 环境变量兼底 provider(与既有行为同口径:CHAT_BASE_URL + CHAT_API_KEY 都在才算配置)。 */
  private envProviderCandidate(): ChatProviderDoc | null {
    return envProviderCandidate();
  }

  private buildProviderTryList(
    envFallbackFirst = false,
    requirement: ProviderRequirement = {},
  ): ResolvedProvider[] {
    return buildProviderTryListFromCache(this.providerState, envFallbackFirst, requirement);
  }

  /** 当前可用的 provider 概览(无凭据),给管理端/评测报告用。 */
  public async listProviderCandidates(requirement: ProviderRequirement = {}): Promise<ProviderDescriptor[]> {
    await this.getProvidersFresh();
    return describeProviderCandidates(this.buildProviderTryList(false, requirement));
  }

  /**
   * X3-03:一次性、不写会话历史的上游调用。内部服务(抽取/审查/评测)走这里。
   */
  public async chatOnce(input: {
    system: string;
    messages: WireChatMessage[];
    requirement?: ProviderRequirement;
    responseFormat?: "json";
    maxTokens?: number;
    timeoutMs?: number;
  }): Promise<ChatOnceResult> {
    return executeChatOnce(
      input,
      () => this.getProvidersFresh(),
      (envFallbackFirst, requirement) => this.buildProviderTryList(envFallbackFirst, requirement),
    );
  }

  /**
   * X2-08:结构化抽取(可含一次修复轮)。失败返回 `ok:false` + 稳定 code,
   * 绝不编一个默认对象回去(G-06)。
   */
  public async extractStructured(input: {
    spec: StructuredSpec;
    user: WireChatContent;
    system?: string;
    requirement?: ProviderRequirement;
    maxRepairTurns?: number;
  }): Promise<StructuredExtractionOutcome> {
    return executeExtractStructured(input, (req) => this.chatOnce(req));
  }

  /**
   * X3-07:多票表决。每一票用 `exclude` 排掉用过的 provider,尽量拿到真正不同的模型;
   * 池子不够时就复用(结果里 `distinctProviders:false` 会诚实告知,别让“3 票”骗人)。
   */
  public async extractStructuredQuorum(input: {
    spec: StructuredSpec;
    user: WireChatContent;
    system?: string;
    votes?: number;
    minVotes?: number;
    threshold?: number;
    requirement?: ProviderRequirement;
  }): Promise<StructuredQuorumOutcome & { distinctProviders: boolean }> {
    return executeExtractStructuredQuorum(input, (req) => this.chatOnce(req));
  }

  private async withOwnerLock<T>(ownerKey: string, action: () => Promise<T>): Promise<T> {
    return withOwnerLock(this.historyContext, ownerKey, action);
  }

  private async ensureFileHistoryLoaded(): Promise<void> {
    return ensureFileHistoryLoaded(this.historyContext);
  }

  private getMemoryMessages(ownerKey: string): ChatMessage[] {
    return getMemoryMessages(this.historyContext, ownerKey);
  }

  private countMemoryMessages(ownerKey: string): number {
    return countMemoryMessages(this.historyContext, ownerKey);
  }

  private mergeOwnerMessages(ownerKey: string, ...sources: ChatMessage[][]): ChatMessage[] {
    return mergeOwnerMessages(ownerKey, ...sources);
  }

  private replaceMemoryOwnerMessages(ownerKey: string, messages: ChatMessage[]): void {
    replaceMemoryOwnerMessages(this.historyContext, ownerKey, messages);
  }

  private markFallbackWritePending(ownerKey: string, baseline?: ChatMessage[]): void {
    markFallbackWritePending(this.historyContext, ownerKey, baseline);
  }

  private markMongoOwnerHealthy(ownerKey: string, canonicalMessages?: ChatMessage[]): void {
    markMongoOwnerHealthy(this.historyContext, ownerKey, canonicalMessages);
  }

  private async reconcileOwnerAfterMongoWrite(ownerKey: string): Promise<void> {
    return reconcileOwnerAfterMongoWrite(this.historyContext, ownerKey);
  }

  public async prepareOwnerHistory(ownerKey: string, legacyOwnerId?: string): Promise<void> {
    return prepareOwnerHistoryInStore(this.historyContext, ownerKey, legacyOwnerId);
  }

  private async getOwnerMessages(ownerKey: string): Promise<ChatMessage[]> {
    return getOwnerMessagesFromStore(this.historyContext, ownerKey);
  }

  private async appendHistoryMessage(
    ownerKey: string,
    message: ChatMessage,
    internal?: InternalConversationMeta,
  ): Promise<number> {
    return appendHistoryMessageToStore(this.historyContext, ownerKey, message, internal);
  }

  private async updateHistoryMessageContent(ownerKey: string, id: string, content: string): Promise<number> {
    return updateHistoryMessageContentInStore(this.historyContext, ownerKey, id, content);
  }

  private async replaceHistoryMessage(ownerKey: string, replacement: ChatMessage): Promise<number> {
    return replaceHistoryMessageInStore(this.historyContext, ownerKey, replacement);
  }

  private async removeHistoryMessages(ownerKey: string, ids: string[]): Promise<void> {
    return removeHistoryMessagesFromStore(this.historyContext, ownerKey, ids);
  }

  private async clearOwnerMessages(ownerKey: string): Promise<void> {
    return clearOwnerMessagesInStore(this.historyContext, ownerKey);
  }

  private async fetchAndRecord() {
    try {
      // The upstream repository was transferred out of the `danny-avila` user
      // account into the `LibreChat-AI` organisation. Repo URLs follow the 301,
      // but a package page does not: the old path keeps answering 404, which
      // made this scrape throw and the hourly check record nothing.
      const url = "https://github.com/LibreChat-AI/LibreChat/pkgs/container/librechat-dev";
      // G7-32: this HTML scrape previously had no timeout and no response-size
      // limit; a slow/broken GitHub response would hang the periodic task.
      const response = await axios.get(url, {
        timeout: 15000,
        maxContentLength: 2 * 1024 * 1024,
      });

      // 使用 JSDOM 解析 HTML
      const $ = load(response.data);

      // 查找 Docker 命令
      const dockerCommand = $("clipboard-copy").first().attr("value") || "";
      if (dockerCommand) {
        const filteredCommand = dockerCommand.replace("docker pull ", "");
        // 生成时间：UTC 和 上海时间（UTC+8）
        const now = new Date();
        const fmt = new Intl.DateTimeFormat("zh-CN", {
          timeZone: "Asia/Shanghai",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false,
        });
        const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
        const shanghai = `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;

        // 创建新记录
        const newRecord: ImageRecord = {
          updateTime: now.toISOString(),
          updateTimeShanghai: shanghai,
          imageUrl: filteredCommand,
        };

        // 保存记录
        await this.saveRecord(newRecord);
      } else {
        // G7-32: the CSS selector silently breaking was invisible. Make it
        // observable.
        logger.warn("[LibreChat] GitHub image scrape returned no clipboard-copy value — selector may have changed.");
      }
    } catch (error) {
      logger.error("获取 LibreChat 镜像数据时出错:", error);
    }
  }

  private startPeriodicCheck() {
    this.isRunning = true;
    this.fetchAndRecord(); // 立即执行一次

    // 每小时检查一次
    this.intervalId = setInterval(() => {
      this.fetchAndRecord();
    }, 3600000); // 3600000 ms = 1 hour
    this.intervalId.unref?.();
  }

  public getLatestRecord(): ImageRecord | null {
    // 访问时确保持久化（若 MongoDB 已连接）
    if (this.latestRecord && mongoose.connection.readyState === 1) {
      LatestRecordModel.findByIdAndUpdate(
        "latest",
        { ...this.latestRecord, updatedAt: new Date() },
        { upsert: true, setDefaultsOnInsert: true },
      ).catch((err: unknown) => {
        logger.error("更新或插入最新记录失败:", err);
      });
    }
    return this.latestRecord;
  }

  // 新增：SSE 连接管理方法
  private startSSECleanup() {
    startSSECleanup(this.sseState);
  }

  private indexSSEClient(client: SSEClient): void {
    indexSSEClient(this.sseState, client);
  }

  private unindexSSEClient(client: SSEClient): void {
    unindexSSEClient(this.sseState, client);
  }

  /**
   * 注册SSE客户端连接
   */
  public registerSSEClient(ownerKey: string, res: any): string {
    return registerSSEClientInHub(this.sseState, ownerKey, res);
  }

  /**
   * 移除SSE客户端连接
   */
  public removeSSEClient(clientId: string): void {
    removeSSEClientInHub(this.sseState, clientId);
  }

  /**
   * 向指定用户发送SSE通知
   */
  private sendSSENotification(ownerKey: string, eventType: string, data: any): void {
    sendSSENotificationInHub(this.sseState, ownerKey, eventType, data);
  }

  /**
   * 发送聊天消息
   */
  public async sendMessage(
    ownerKey: string,
    message: string,
    onDelta?: (delta: string) => void,
    onFailure?: (diagnostics: ChatFailureDiagnostics) => void,
    options: SendMessageOptions = {},
  ): Promise<string> {
    assertConversationOwnerKey(ownerKey);
    await this.initializationPromise;
    const internalMeta = options.internal
      ? { component: options.internal.component, name: options.internal.name }
      : undefined;

    // X1:附件图片先过校验 —— 拒绝要发生在花钱之前,也要发生在历史写入之前。
    const imageParts = (Array.isArray(options.parts) ? options.parts : []).filter((part) => part?.type === "image");
    if (imageParts.length) {
      const issues = validateContentParts(imageParts);
      if (issues.length) {
        // 图不入库(X1-08),所以连用户消息也不写:一条被拒的请求不该污了历史。
        const rejected = "附带的图片没能处理（可能是外链、格式不支持或太大），请换一张图或用文字描述。";
        onFailure?.(buildChatFailureDiagnostics("content_rejected", []));
        this.sendSSENotification(ownerKey, "message_completed", { messageId: "", hasResponse: false, reason: "content_rejected" });
        logger.warn("[LibreChat] 图片件被拒绝，未发起上游调用", { ownerKey, codes: issues.map((issue) => issue.code) });
        return rejected;
      }
    }

    // 先将用户消息写入历史
    const userMsg: ChatMessage = {
      id: randomUUID(),
      message,
      role: "user",
      timestamp: new Date().toISOString(),
      ownerKey,
    };
    await this.appendHistoryMessage(ownerKey, userMsg, internalMeta);
    logger.info("已保存 LibreChat 用户消息", { ownerKey, messageId: userMsg.id });

    // 若用户询问“你是什么模型”等同类问题，严格保持沉默并直接返回空字符串
    if (isModelIdentityQuery(message)) {
      logger.info("拦截模型识别类问题，按规则保持沉默");
      // 发送SSE通知：消息完成
      this.sendSSENotification(ownerKey, "message_completed", {
        messageId: userMsg.id,
        hasResponse: false,
        reason: "model_identity_query",
      });
      return "";
    }

    // 尝试加载 DB 提供者
    let providers: ResolvedProvider[] = [];
    try {
      await this.getProvidersFresh();
      providers = this.buildProviderTryList(false);
    } catch {
      providers = [];
    }

    // 如果 DB 无配置，则回退到环境变量
    if (!providers.length) {
      const envBase = normalizeBaseUrl(process.env.CHAT_BASE_URL || "");
      const envKey = process.env.CHAT_API_KEY || "";
      const envModel = process.env.CHAT_MODEL || "gpt-oss-120b";
      if (envBase && envKey) {
        providers = [
          {
            baseUrl: envBase,
            apiKey: envKey,
            model: envModel,
            wire: normalizeWire(process.env.CHAT_WIRE),
            // 环境变量兼底默认不算能识图,CHAT_VISION=1 才抬这个位。
            vision: process.env.CHAT_VISION === "1",
            source: "env",
          },
        ];
      }
    }

    // 如果仍未配置，返回降级本地回复
    if (!providers.length) {
      logger.warn("未配置任何聊天提供者（DB/ENV），使用本地模拟回复");
      const fallback = "系统暂未配置对话服务，已返回本地示例回答。";
      const aiErrorDetails = buildChatFailureDiagnostics("no_provider_configured", []);
      onFailure?.(aiErrorDetails);
      const aiMsg: ChatMessage = {
        id: randomUUID(),
        message: fallback,
        role: "assistant",
        timestamp: new Date().toISOString(),
        ownerKey,
        aiErrorDetails,
      };
      const totalMessages = await this.appendHistoryMessage(ownerKey, aiMsg, internalMeta);
      logger.info("已保存 LibreChat 降级回复", { ownerKey, messageId: aiMsg.id, totalMessages });

      // 发送SSE通知：消息完成（降级回复）
      this.sendSSENotification(ownerKey, "message_completed", {
        messageId: aiMsg.id,
        hasResponse: true,
        responseLength: fallback.length,
        totalMessages,
        isFallback: true,
      });

      return fallback;
    }

    // 组织对话上下文，只读取 canonical owner 的最近消息。
    const recent = (await this.getOwnerMessages(ownerKey)).slice(-20);

    if (imageParts.length && !providers.some((provider) => provider.vision)) {
      // X1-06 fail-closed:没有能看图的就**不查上游**,而不是剔掉图再问 —— 后者会得到
      // 一个“看过图”的假答案,比直说不可用更难发现。
      const unavailable = "这个问题需要看图，但暂时没有支持识图的模型可用。请先用文字描述图片内容。";
      const unavailableDetails = buildChatFailureDiagnostics("vision_unavailable", []);
      onFailure?.(unavailableDetails);
      const skipMsg: ChatMessage = {
        id: randomUUID(),
        message: unavailable,
        role: "assistant",
        timestamp: new Date().toISOString(),
        ownerKey,
        aiErrorDetails: unavailableDetails,
      };
      const skipTotal = await this.appendHistoryMessage(ownerKey, skipMsg, internalMeta);
      this.sendSSENotification(ownerKey, "message_completed", {
        messageId: skipMsg.id,
        hasResponse: true,
        responseLength: unavailable.length,
        totalMessages: skipTotal,
        isFallback: true,
      });
      return unavailable;
    }

    // G7-31: cap the input-token budget. A malicious caller could otherwise push
    // arbitrarily long history into every request, inflating provider cost.
    const MAX_PROMPT_CHARS = 12000;
    let budget = MAX_PROMPT_CHARS;
    const recentMessages: { role: "user" | "assistant"; content: WireChatContent }[] = [];
    for (let i = recent.length - 1; i >= 0; i--) {
      const m = recent[i];
      const text = typeof m.message === "string" ? m.message : "";
      const clipped = text.length > 4000 ? text.slice(0, 4000) : text;
      if (clipped.length > budget) break;
      budget -= clipped.length;
      recentMessages.unshift({
        role: (m.role === "assistant" ? "assistant" : "user") as "user" | "assistant",
        content: clipped,
      });
      if (recentMessages.length >= 12) break;
    }

    // X1-01:图片只拼到**本轮**最后一条用户消息上(历史里那份只有文字 —— X1-08)。
    if (imageParts.length) {
      const lastTurn = recentMessages[recentMessages.length - 1];
      const text = lastTurn && lastTurn.role === "user" ? String(lastTurn.content ?? "") : message;
      const withImages: { role: "user" | "assistant"; content: WireChatContent } = {
        role: "user",
        content: [{ type: "text", text }, ...imageParts],
      };
      if (lastTurn && lastTurn.role === "user") recentMessages[recentMessages.length - 1] = withImages;
      else recentMessages.push(withImages);
    }

    const messagesPayload = [
      {
        role: "system",
        content: LIBRECHAT_SYSTEM_PROMPT,
      },
      ...recentMessages,
    ];

    // 依序尝试 providers，失败自动切换到下一个
    let failureAttempts: ChatProviderFailureAttempt[] = [];
    const isStream = typeof onDelta === "function";

    // G7-31: overall deadline across provider failover — 4 providers each with
    // a 300s timeout previously let a single request hang for 20 minutes.
    const requestStart = Date.now();
    const overallDeadlineMs = isStream ? 300_000 : 60_000;
    const providerBaseTimeout = isStream ? 300_000 : 60_000;
    const maxTokens = Number(process.env.LIBRECHAT_MAX_TOKENS || 2048);

    for (const p of providers) {
      const baseURL = p.baseUrl;
      const apiKey = p.apiKey;
      const model = p.model;

      const elapsed = Date.now() - requestStart;
      const remainingBudget = overallDeadlineMs - elapsed;
      if (remainingBudget <= 0) {
        logger.warn("[LibreChat] overall request deadline exceeded", { ownerKey, providerCount: providers.length });
        break;
      }
      const timeout = Math.min(providerBaseTimeout, remainingBudget);

      try {
        const wire = normalizeWire(p.wire);
        const spec = buildWireRequest({
          baseUrl: baseURL,
          apiKey,
          model,
          wire,
          system: String(messagesPayload[0]?.content ?? ""),
          messages: messagesPayload.slice(1).map((m) => ({
            role: m.role === "assistant" ? "assistant" : "user",
            // 字符串原样走(文本请求体逐字节不变,G-04);只有带图轮次才是件数组。
            content: m.content as WireChatContent,
          })),
          temperature: 0.7,
          stream: isStream,
          maxTokens,
        });
        const resp = await axios.post(spec.url, spec.body, {
          headers: spec.headers,
          timeout,
          responseType: isStream ? "stream" : "json",
          // 避免使用系统代理造成的 302 循环重定向
          proxy: false,
          // 限制重定向次数，防止 provider 端异常配置导致死循环
          maxRedirects: 5,
          // G7-17: cap the non-stream JSON response body.
          maxContentLength: 2 * 1024 * 1024,
        });

        let aiText = "";

        if (isStream) {
          const stream = resp.data;
          const MAX_STREAM_BYTES = 2 * 1024 * 1024; // G7-31: cap cumulative stream output
          let streamBytes = 0;
          await new Promise<void>((resolve, reject) => {
            let buffer = "";
            stream.on("data", (chunk: Buffer) => {
              streamBytes += chunk.length;
              if (streamBytes > MAX_STREAM_BYTES) {
                reject(Object.assign(new Error("Provider stream exceeded response size limit"), { code: "STREAM_RESPONSE_TOO_LARGE" }));
                stream.destroy();
                return;
              }
              buffer += chunk.toString();
              const lines = buffer.split("\n");
              buffer = lines.pop() || "";

              for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed || trimmed === "data: [DONE]") continue;
                if (trimmed.startsWith("data: ")) {
                  try {
                    const parsed = JSON.parse(trimmed.slice(6));
                    const event = wireStreamEvent(wire, parsed);
                    if (event.kind === "text") {
                      aiText += event.text;
                      onDelta?.(event.text);
                    }
                  } catch (_e) {
                    // 忽略解析错误
                  }
                }
              }
            });

            stream.on("end", () => resolve());
            stream.on("error", (err: Error) => reject(err));
          });
          aiText = sanitizeAssistantText(aiText);
        } else {
          // 按 wire 解析并清洗 think 标签；无法解析时维持原占位文案
          const aiTextRaw = extractWireText(wire, resp?.data)?.trim() || "（无有效回复）";
          aiText = sanitizeAssistantText(aiTextRaw);
        }

        // 持久化助手回复
        const aiMsg: ChatMessage = {
          id: randomUUID(),
          message: aiText,
          role: "assistant",
          timestamp: new Date().toISOString(),
          ownerKey,
        };
        const totalMessages = await this.appendHistoryMessage(ownerKey, aiMsg, internalMeta);
        logger.info("已保存 LibreChat AI 回复", { ownerKey, messageId: aiMsg.id, totalMessages });

        // 发送SSE通知：消息完成
        this.sendSSENotification(ownerKey, "message_completed", {
          messageId: aiMsg.id,
          hasResponse: true,
          responseLength: aiText.length,
          totalMessages,
        });

        return aiText;
      } catch (err: unknown) {
        const failureAttempt = buildChatProviderFailureAttempt(p, err);
        failureAttempts = mergeChatProviderFailureAttempt(failureAttempts, failureAttempt);
        logger.error("调用聊天提供者失败，尝试下一个", {
          baseURL: failureAttempt.baseUrl,
          model: failureAttempt.model,
          status: failureAttempt.status,
          code: failureAttempt.code,
          error: failureAttempt.message,
        });
        // Partial deltas may already be visible; do not append a second provider's
        // response to them. Surface the existing explicit fallback/failure event.
        if (failureAttempt.code === "STREAM_RESPONSE_TOO_LARGE") break;
        // 继续尝试下一个 provider
      }
    }

    // 所有 provider 失败，返回降级
    logger.error("所有聊天提供者均失败，返回本地降级回复", {
      attempts: failureAttempts.map(({ baseUrl, model, status, code, message }) => ({
        baseUrl,
        model,
        status,
        code,
        message,
      })),
    });
    const fallback = "对话服务暂不可用，请稍后重试。";
    const aiErrorDetails = buildChatFailureDiagnostics("all_providers_failed", failureAttempts);
    onFailure?.(aiErrorDetails);
    const aiMsg: ChatMessage = {
      id: randomUUID(),
      message: fallback,
      role: "assistant",
      timestamp: new Date().toISOString(),
      ownerKey,
      aiErrorDetails,
    };
    const totalMessages = await this.appendHistoryMessage(ownerKey, aiMsg, internalMeta);
    logger.info("已保存 LibreChat 错误降级回复", { ownerKey, messageId: aiMsg.id, totalMessages });

    // 发送SSE通知：消息完成（降级回复）
    this.sendSSENotification(ownerKey, "message_completed", {
      messageId: aiMsg.id,
      hasResponse: true,
      responseLength: fallback.length,
      totalMessages,
      isFallback: true,
    });

    return fallback;
  }

  /**
   * 获取聊天历史
   */
  public async getHistory(
    ownerKey: string,
    options: PaginationOptions = { page: 1, limit: 20 },
  ): Promise<ChatHistory> {
    const ownerMessages = await this.getOwnerMessages(ownerKey);
    const total = ownerMessages.length;
    const startIndex = (options.page - 1) * options.limit;
    const endIndex = startIndex + options.limit;
    const messages = ownerMessages.slice(startIndex, endIndex);

    logger.info("返回 LibreChat 历史记录", {
      ownerKey,
      total,
      page: options.page,
      limit: options.limit,
      returned: messages.length,
    });
    return {
      messages,
      total,
    };
  }

  /**
   * 清除聊天历史
   */
  public async clearHistory(ownerKey: string): Promise<void> {
    assertConversationOwnerKey(ownerKey);
    await this.clearOwnerMessages(ownerKey);
    logger.info("已清除 LibreChat owner 历史", { ownerKey });
  }

  /**
   * 按消息ID删除（仅删除属于 canonical owner 的消息）
   */
  public async deleteMessage(ownerKey: string, id: string): Promise<{ removed: number }> {
    const removed = (await this.getOwnerMessages(ownerKey)).some((message) => message.id === id) ? 1 : 0;
    if (removed) await this.removeHistoryMessages(ownerKey, [id]);
    return { removed };
  }

  /**
   * 批量按消息ID删除（仅删除属于 canonical owner 的消息）
   */
  public async deleteMessages(ownerKey: string, ids: string[]): Promise<{ removed: number }> {
    const idSet = new Set(ids || []);
    const removed = (await this.getOwnerMessages(ownerKey)).filter((message) => idSet.has(message.id)).length;
    if (removed > 0) await this.removeHistoryMessages(ownerKey, [...idSet]);
    return { removed };
  }

  /**
   * 修改单条消息内容（仅允许修改属于 canonical owner 的消息）
   */
  public async updateMessage(ownerKey: string, id: string, content: string): Promise<{ updated: number }> {
    const updated = await this.updateHistoryMessageContent(ownerKey, id, content);
    return { updated };
  }

  /**
   * 携带上下文重试指定的助手消息：用该消息之前的上下文重新向提供者请求，并用新内容覆盖原助手消息
   */
  public async retryMessage(ownerKey: string, messageId: string): Promise<string> {
    assertConversationOwnerKey(ownerKey);
    const userMessages = await this.getOwnerMessages(ownerKey);
    // 定位要重试的助手消息
    const targetIdxInUser = userMessages.findIndex((m) => m.id === messageId && m.role === "assistant");
    if (targetIdxInUser === -1) {
      return "";
    }
    const targetMessage = userMessages[targetIdxInUser];
    // 构造上下文：取该消息之前此用户的消息
    const context = userMessages.slice(0, targetIdxInUser);
    // 若最后一条用户消息是模型身份询问，按规则保持沉默
    const lastUserMsg = [...context].reverse().find((m) => m.role !== "assistant");
    if (lastUserMsg && isModelIdentityQuery(lastUserMsg.message)) {
      return "";
    }

    // 准备 provider 列表
    let providers: { baseUrl: string; apiKey: string; model: string; wire: ChatWireFormat }[] = [];
    try {
      await this.getProvidersFresh();
      providers = this.buildProviderTryList(false);
    } catch {
      providers = [];
    }
    if (!providers.length) {
      const envBase = normalizeBaseUrl(process.env.CHAT_BASE_URL || "");
      const envKey = process.env.CHAT_API_KEY || "";
      const envModel = process.env.CHAT_MODEL || "gpt-oss-120b";
      if (envBase && envKey) {
        providers = [{ baseUrl: envBase, apiKey: envKey, model: envModel, wire: normalizeWire(process.env.CHAT_WIRE) }];
      }
    }

    // 构造 OpenAI 兼容 messages
    const messagesPayload = [
      {
        role: "system",
        content: LIBRECHAT_SYSTEM_PROMPT,
      },
      ...context.map((m) => ({
        role: (m.role === "assistant" ? "assistant" : "user") as "user" | "assistant",
        content: typeof m.message === "string" ? m.message.slice(0, 4000) : "",
      })),
    ];

    // 依序尝试 providers
    let failureAttempts: ChatProviderFailureAttempt[] = [];
    for (const p of providers) {
      const baseURL = p.baseUrl;
      const apiKey = p.apiKey;
      const model = p.model;
      try {
        const wire = normalizeWire(p.wire);
        const spec = buildWireRequest({
          baseUrl: baseURL,
          apiKey,
          model,
          wire,
          system: String(messagesPayload[0]?.content ?? ""),
          messages: messagesPayload.slice(1).map((m) => ({
            role: m.role === "assistant" ? "assistant" : "user",
            content: typeof m.content === "string" ? m.content : "",
          })),
          temperature: 0.7,
          stream: false,
          maxTokens: Number(process.env.LIBRECHAT_MAX_TOKENS || 2048),
        });
        const resp = await axios.post(spec.url, spec.body, {
          headers: spec.headers,
          timeout: 60_000,
          proxy: false,
          maxRedirects: 5,
        });
        const aiTextRaw = extractWireText(wire, resp?.data)?.trim() || "（无有效回复）";
        const aiText = sanitizeAssistantText(aiTextRaw);

        // 覆盖原助手消息
        const nowIso = new Date().toISOString();
        const previousMessage = { ...targetMessage };
        delete previousMessage.aiErrorDetails;
        const updatedMsg: ChatMessage = {
          ...previousMessage,
          message: aiText,
          timestamp: nowIso,
        };
        await this.replaceHistoryMessage(ownerKey, updatedMsg);

        // 发送SSE通知：重试完成
        this.sendSSENotification(ownerKey, "retry_completed", {
          messageId: updatedMsg.id,
          hasResponse: true,
          responseLength: aiText.length,
        });

        return aiText;
      } catch (err: unknown) {
        const failureAttempt = buildChatProviderFailureAttempt(p, err);
        failureAttempts = mergeChatProviderFailureAttempt(failureAttempts, failureAttempt);
        logger.error("重试调用聊天提供者失败，尝试下一个", {
          baseURL: failureAttempt.baseUrl,
          model: failureAttempt.model,
          status: failureAttempt.status,
          code: failureAttempt.code,
          error: failureAttempt.message,
        });
      }
    }

    const failureReason = providers.length === 0 ? "no_provider_configured" : "all_providers_failed";
    const aiErrorDetails = buildChatFailureDiagnostics(failureReason, failureAttempts);
    logger.error("所有聊天提供者均失败（重试）", {
      reason: failureReason,
      attempts: failureAttempts.map(({ baseUrl, model, status, code, message }) => ({
        baseUrl,
        model,
        status,
        code,
        message,
      })),
    });
    const fallback = "对话服务暂不可用，请稍后重试。";
    // 覆盖原助手消息为降级提示
    const nowIso = new Date().toISOString();
    const updatedMsg: ChatMessage = {
      ...targetMessage,
      message: fallback,
      timestamp: nowIso,
      aiErrorDetails,
    };
    await this.replaceHistoryMessage(ownerKey, updatedMsg);

    // 发送SSE通知：重试完成（降级回复）
    this.sendSSENotification(ownerKey, "retry_completed", {
      messageId: updatedMsg.id,
      hasResponse: true,
      responseLength: fallback.length,
      isFallback: true,
    });

    return fallback;
  }

  // 仅管理员使用：列出所有用户最新概览（分页）
  public async adminListUsers(
    keyword = "",
    page = 1,
    limit = 20,
    includeDeleted = false,
    scope: "all" | "user" | "system" = "all",
  ): Promise<{ users: any[]; total: number }> {
    return adminListUsersOp(keyword, page, limit, includeDeleted, scope);
  }

  // 仅管理员使用：获取指定用户的历史（分页）
  public async adminGetUserHistory(userId: string, page = 1, limit = 20): Promise<ChatHistory> {
    return adminGetUserHistoryOp(userId, page, limit);
  }

  // 仅管理员使用：删除指定用户全部历史（Mongo 不可用时回退到内存存储）
  public async adminDeleteUser(userId: string): Promise<{ deleted: number }> {
    return adminDeleteUserOp(this.adminContext, userId);
  }

  // 仅管理员使用：一键清空全部 guest 遗留历史（登录化后的孤儿，不属于任何登录账号）。
  public async adminDeleteGuestHistories(): Promise<{ deleted: number }> {
    return adminDeleteGuestHistoriesOp(this.adminContext);
  }

  // 仅管理员使用：批量删除多个用户全部历史
  public async adminBatchDeleteUsers(
    userIds: string[],
  ): Promise<{ deleted: number; details: { userId: string; deleted: number }[] }> {
    return adminBatchDeleteUsersOp(this.adminContext, userIds);
  }

  // 仅管理员使用：删除所有用户历史（危险操作，优先 drop 集合，失败则 deleteMany）
  public async adminDeleteAllUsers(): Promise<{ deletedCount: number }> {
    return adminDeleteAllUsersOp(this.adminContext);
  }

  public async adminDeleteAllUsersAction(payload: { confirm?: boolean }): Promise<{ statusCode: number; body: any }> {
    return adminDeleteAllUsersActionOp(this.adminContext, payload);
  }

  /**
   * 导出指定 canonical owner 的全部历史为纯文本
   */
  public async exportHistoryText(ownerKey: string): Promise<{ content: string; count: number }> {
    return exportHistoryTextOp(this.adminContext, ownerKey);
  }

  // 清理方法，用于测试环境
  public cleanup() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    cleanupSSEClients(this.sseState);
    this.isRunning = false;
  }
}

export const libreChatService = LibreChatService.getInstance();

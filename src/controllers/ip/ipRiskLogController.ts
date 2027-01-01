import type { NextFunction, Request, Response } from "express";
import {
  ProxycheckLookupLogModel,
  type ProxycheckLookupDiagnosticDoc,
} from "../../models/proxycheckLookupLogModel";
import { ProxycheckProbeReportModel } from "../../models/proxycheckProbeReportModel";
import { ProxycheckQuotaModel } from "../../models/proxycheckQuotaModel";
import {
  ProxycheckRiskCacheModel,
  type ProxycheckRiskCacheDoc,
} from "../../models/proxycheckRiskCacheModel";
import {
  buildIpRiskDecision,
  CACHE_LOOKUP_STATUS,
  type IpRiskCaller,
  type IpRiskDecision,
} from "../../services/ip/ipRiskService";
import { mongoose } from "../../services/infra/mongoService";
import { currentDayKey, docToParsed, toRiskResult } from "../../services/proxycheck/proxycheckParsing";
import {
  DEFAULT_QUOTA_DAYS,
  buildIpMatcher,
  parseDiagnosticQuery,
  parseLookupQuery,
  parseProbeReportQuery,
  parseQuotaQuery,
  parseRiskCacheQuery,
} from "../../services/proxycheck/proxycheckLogQuery";
import { computePayloadSignature, fingerprintSecret, verifyPayloadSignature } from "../../services/proxycheck/proxycheckSignature";
import { RuntimeConfigService } from "../../services/runtimeConfig/runtimeConfigService";

/**
 * proxycheck.io 集成只读面板的数据源（超级管理员专用，全部 GET）。
 *
 * 四个集合原先只有写入方（lookup_logs / probe_reports 的 model 注释里记着这段历史），
 * 本文件是仓库里唯一的读取方，两个原只写集合也因此补了 { createdAt: -1 } 索引：
 * 面板要回答「上游到底打了哪些请求 / 库里现在存了什么 / 每一项交给前端的决策是什么」。
 *
 * 两条硬约束：
 *   1. 绝不在请求路径 connectMongo()：Mongo 未就绪时回 503，MISSING 就报 MISSING。
 *   2. 四把密钥只经 RuntimeConfigService.getProxycheckSetting()（已 mask）间接暴露，
 *      本文件不读 config.proxycheck 的明文，也不自行拼接任何 key 字段。
 */

// lean() 出来的文档形态由 schema 决定，这里显式声明行形状，不依赖推导。
type LooseDoc = Record<string, unknown>;

const PROXYCHECK_COLLECTIONS = [
  "proxycheck_lookup_logs",
  "proxycheck_risk_cache",
  "proxycheck_probe_reports",
  "proxycheck_daily_quotas",
] as const;

const DAY_MS = 24 * 60 * 60 * 1000;
/** 「近 24 小时」计数的窗口宽度。 */
const RECENT_WINDOW_MS = DAY_MS;
/** 配额历史一次最多取多少行（正常只有 1 行/天，留出多 key slot 的余量）。 */
const MAX_QUOTA_HISTORY_ROWS = 500;

/**
 * 缓存页（risk-cache tab）没有逐行的历史 decision：那里展示的是缓存文档本身，只能按当前阈值重算。
 * caller 固定 "first_visit_gate"：那一页要回答的是「现在有人拿这个 IP 过首访闸门，会被要求验证吗」。
 * 按 api 口径重算的话 action 永远只是「仅上报」，risk 再高也看着像什么都没干（以前就这样误用过）。
 * 当时的真实决策去 proxycheck_lookup_logs 看（含 status=cache 的命中缓存行）。
 */
const CACHE_DERIVED_CALLER: IpRiskCaller = "first_visit_gate";

interface OverviewCounts {
  /** 决策日志总行数（含 status=cache 的命中缓存行与 status=deduped 的 in-flight 合并行）。 */
  lookupLogs: number;
  lookupLogs24h: number;
  /**
   * 真的打到上游的行数，口径 = 总行数 − 命中缓存行数（status=cache 零外呼、零配额）。
   * 失败的调用仍算「打到上游」（它确实打出去了），故障分类另用 failed24h 表达，不要在这里做减法。
   * 计数改成「总数 − status=cache 计数」而非 status:{$ne:"cache"}：后者用不上索引，会退化成整表扫描。
   */
  upstreamCalls: number;
  upstreamCalls24h: number;
  /** 近 24 小时 status=failed 的行数：上游全挂时这一项就是告警信号（原先概览看不出来）。 */
  failed24h: number;
  /** 近 24 小时 status=ok 的行数。 */
  upstreamOk24h: number;
  /** 最近一条 status=failed 行的错误与发生时间；没有失败行时回 null。 */
  lastError: { message: string; at: string | null } | null;
  riskCache: number;
  riskCacheActive: number;
  probeReports: number;
  probeReports24h: number;
}

interface TodayQuota {
  dayKey: string;
  apiKeySlot: number;
  count: number;
  limit: number;
  exhausted: boolean;
  exhaustedAt: string | null;
  lastUsedAt: string | null;
}

interface QuotaRow {
  dayKey: string;
  apiKeySlot: number;
  apiKeyHash: string;
  count: number;
  exhausted: boolean;
  exhaustedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

interface CollectionIndexInfo {
  name: string;
  indexes: string[];
  exists: boolean;
}

interface LookupLogRow {
  _id: string;
  ip: string;
  apiKeySlot: number;
  apiKeyHash: string;
  status: string;
  ok: boolean;
  risk: number | null;
  deduped: boolean;
  durationMs: number;
  error: string;
  createdAt: string | null;
  /** 旧行没有这个字段（decision 落库是后加的），一律回 null。 */
  decision: IpRiskDecision | null;
  /** 带排障快照的行才有；本列表只回布尔，正文走 /upstream-diagnostics（避免一行 8KB 撑大分页）。 */
  hasDiagnostics: boolean;
}

/** 上游交互排障快照行。 */
interface UpstreamDiagnosticRow {
  _id: string;
  ip: string;
  status: string;
  error: string;
  durationMs: number;
  createdAt: string | null;
  diagnostics: ProxycheckLookupDiagnosticDoc | null;
}

function isMongoReady(): boolean {
  return mongoose.connection.readyState === 1;
}

/** 与 ipRiskService.ensureMongoIfEnabled 同义：只读探针，绝不在请求路径建连。 */
function respondMongoUnavailable(res: Response): void {
  res.status(503).json({ success: false, message: "数据库未连接，无法读取日志" });
}

function readRawString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function readFiniteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function readDate(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "string" || typeof value === "number") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

function toIso(value: unknown): string | null {
  return readDate(value)?.toISOString() ?? null;
}

function toLooseDocs(docs: unknown): LooseDoc[] {
  return Array.isArray(docs) ? (docs as LooseDoc[]) : [];
}

async function readCounts(): Promise<OverviewCounts> {
  const since = new Date(Date.now() - RECENT_WINDOW_MS);
  const now = new Date();
  const [
    lookupLogs,
    lookupLogs24h,
    cachedCalls,
    cachedCalls24h,
    failed24h,
    upstreamOk24h,
    lastErrorDoc,
    riskCache,
    riskCacheActive,
    probeReports,
    probeReports24h,
  ] = await Promise.all([
    ProxycheckLookupLogModel.countDocuments({}).exec(),
    ProxycheckLookupLogModel.countDocuments({ createdAt: { $gte: since } }).exec(),
    ProxycheckLookupLogModel.countDocuments({ status: CACHE_LOOKUP_STATUS }).exec(),
    ProxycheckLookupLogModel.countDocuments({
      createdAt: { $gte: since },
      status: CACHE_LOOKUP_STATUS,
    }).exec(),
    ProxycheckLookupLogModel.countDocuments({ createdAt: { $gte: since }, status: "failed" }).exec(),
    ProxycheckLookupLogModel.countDocuments({ createdAt: { $gte: since }, status: "ok" }).exec(),
    ProxycheckLookupLogModel.findOne({ status: "failed" })
      .sort({ createdAt: -1 })
      .select({ error: 1, createdAt: 1 })
      .lean()
      .exec(),
    ProxycheckRiskCacheModel.countDocuments({}).exec(),
    ProxycheckRiskCacheModel.countDocuments({ expiresAt: { $gt: now } }).exec(),
    ProxycheckProbeReportModel.countDocuments({}).exec(),
    ProxycheckProbeReportModel.countDocuments({ createdAt: { $gte: since } }).exec(),
  ]);

  const lastFailed = lastErrorDoc as unknown as LooseDoc | null;

  return {
    lookupLogs,
    lookupLogs24h,
    // 「真的打到上游」= 总数 − 命中缓存数，两个计数都能走索引。
    upstreamCalls: lookupLogs - cachedCalls,
    upstreamCalls24h: lookupLogs24h - cachedCalls24h,
    failed24h,
    upstreamOk24h,
    lastError: lastFailed
      ? { message: readRawString(lastFailed.error), at: toIso(lastFailed.createdAt) }
      : null,
    riskCache,
    riskCacheActive,
    probeReports,
    probeReports24h,
  };
}

/** 当日配额：manifest 里槽位恒为 0，多槽位时取最小的那个。 */
async function readTodayQuota(limit: number): Promise<TodayQuota> {
  const dayKey = currentDayKey();
  const doc = (await ProxycheckQuotaModel.findOne({ dayKey })
    .sort({ apiKeySlot: 1 })
    .lean()
    .exec()) as unknown as LooseDoc | null;

  const count = readFiniteNumber(doc?.count, 0);
  const exhaustedAt = toIso(doc?.exhaustedAt);

  return {
    dayKey: readRawString(doc?.dayKey) || dayKey,
    apiKeySlot: readFiniteNumber(doc?.apiKeySlot, 0),
    count,
    limit,
    exhausted: exhaustedAt !== null || count >= limit,
    exhaustedAt,
    lastUsedAt: toIso(doc?.lastUsedAt),
  };
}

function normalizeQuotaRow(doc: LooseDoc, limit: number): QuotaRow {
  const count = readFiniteNumber(doc.count, 0);
  const exhaustedAt = toIso(doc.exhaustedAt);

  return {
    dayKey: readRawString(doc.dayKey),
    apiKeySlot: readFiniteNumber(doc.apiKeySlot, 0),
    apiKeyHash: readRawString(doc.apiKeyHash),
    count,
    exhausted: exhaustedAt !== null || count >= limit,
    exhaustedAt,
    lastUsedAt: toIso(doc.lastUsedAt),
    createdAt: toIso(doc.createdAt),
    updatedAt: toIso(doc.updatedAt),
  };
}

/** dayKey 是 Asia/Shanghai 的 YYYY-MM-DD 字符串，字典序即时间序，可直接 $gte。 */
async function readQuotaHistory(days: number, limit: number): Promise<QuotaRow[]> {
  const fromDayKey = currentDayKey(new Date(Date.now() - (days - 1) * DAY_MS));
  const docs = await ProxycheckQuotaModel.find({ dayKey: { $gte: fromDayKey } })
    .sort({ dayKey: -1, apiKeySlot: 1 })
    .limit(MAX_QUOTA_HISTORY_ROWS)
    .lean()
    .exec();

  return toLooseDocs(docs).map((doc) => normalizeQuotaRow(doc, limit));
}

/**
 * 索引名 + TTL / unique 标记拼成一条人类可读的字符串（面板直接渲染 string[]）。
 * 默认索引名（expiresAt_1）看不出是不是 TTL，运维需要「无 TTL = 不会自动清理」这个信息。
 */
function describeIndex(index: unknown): string {
  const info = (index ?? {}) as Record<string, unknown>;
  const name = readRawString(info.name);
  if (!name) return "";

  const markers: string[] = [];
  const expireAfterSeconds = info.expireAfterSeconds;
  if (typeof expireAfterSeconds === "number") markers.push(`TTL=${expireAfterSeconds}s`);
  if (info.unique === true) markers.push("unique");

  return markers.length ? `${name} (${markers.join(", ")})` : name;
}

/** 集合不存在时 listIndexes() 抛 NamespaceNotFound：收敛成 exists:false + 空索引。 */
async function readCollectionIndexes(): Promise<CollectionIndexInfo[]> {
  const db = mongoose.connection.db;
  if (!db) {
    return PROXYCHECK_COLLECTIONS.map((name) => ({ name, indexes: [], exists: false }));
  }

  const result: CollectionIndexInfo[] = [];
  for (const name of PROXYCHECK_COLLECTIONS) {
    try {
      const indexes = await db.collection(name).listIndexes().toArray();
      result.push({
        name,
        indexes: indexes.map(describeIndex).filter((entry) => entry.length > 0),
        exists: true,
      });
    } catch {
      result.push({ name, indexes: [], exists: false });
    }
  }
  return result;
}

function toLookupLogRow(doc: LooseDoc): LookupLogRow {
  const decision = doc.decision;
  return {
    _id: String(doc._id ?? ""),
    ip: readRawString(doc.ip),
    apiKeySlot: readFiniteNumber(doc.apiKeySlot, 0),
    apiKeyHash: readRawString(doc.apiKeyHash),
    status: readRawString(doc.status),
    ok: doc.ok === true,
    risk: typeof doc.risk === "number" && Number.isFinite(doc.risk) ? doc.risk : null,
    deduped: doc.deduped === true,
    durationMs: readFiniteNumber(doc.durationMs, 0),
    error: readRawString(doc.error),
    createdAt: toIso(doc.createdAt),
    decision: decision && typeof decision === "object" ? (decision as IpRiskDecision) : null,
    hasDiagnostics: doc.diagnostics !== undefined && doc.diagnostics !== null,
  };
}

export class IpRiskLogController {
  /** GET /api/admin/proxycheck/overview —— 配置快照 + 四个集合现状 + 配额。 */
  static async getOverview(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!isMongoReady()) {
        respondMongoUnavailable(res);
        return;
      }

      const { setting } = await RuntimeConfigService.getProxycheckSetting();
      const limit = setting.config.dailyQuotaPerKey;
      const [counts, quota, quotaHistory, collections] = await Promise.all([
        readCounts(),
        readTodayQuota(limit),
        readQuotaHistory(DEFAULT_QUOTA_DAYS, limit),
        readCollectionIndexes(),
      ]);

      res.setHeader("Cache-Control", "no-store");
      res.json({ success: true, setting, counts, quota, quotaHistory, collections });
    } catch (error) {
      next(error);
    }
  }

  /** GET /api/admin/proxycheck/lookups —— 风险决策日志（上游外呼 / 命中缓存 / in-flight 合并，含落库的 decision）。 */
  static async listLookups(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!isMongoReady()) {
        respondMongoUnavailable(res);
        return;
      }

      const query = parseLookupQuery(req.query as Record<string, unknown>);
      const filter: Record<string, unknown> = {};
      const ipMatcher = buildIpMatcher(query.ip);
      if (ipMatcher) filter.ip = ipMatcher;
      if (query.status) filter.status = query.status;
      if (query.ok !== null) filter.ok = query.ok;
      if (query.deduped !== null) filter.deduped = query.deduped;

      const [docs, total] = await Promise.all([
        ProxycheckLookupLogModel.find(filter)
          .sort({ createdAt: -1 })
          .skip(query.offset)
          .limit(query.limit)
          .lean()
          .exec(),
        ProxycheckLookupLogModel.countDocuments(filter).exec(),
      ]);

      const logs = toLooseDocs(docs).map(toLookupLogRow);

      res.setHeader("Cache-Control", "no-store");
      res.json({
        success: true,
        logs,
        total,
        limit: query.limit,
        offset: query.offset,
        filters: {
          ip: query.ip || null,
          status: query.status || null,
          ok: query.ok,
          deduped: query.deduped,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  /** GET /api/admin/proxycheck/risk-cache —— 数据库已有的风险缓存 + 重算的决策。 */
  static async listRiskCache(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!isMongoReady()) {
        respondMongoUnavailable(res);
        return;
      }

      const query = parseRiskCacheQuery(req.query as Record<string, unknown>);
      const now = new Date();
      const filter: Record<string, unknown> = {};
      // TTL 后台线程最长 60s 才删过期文档，所以 expired 一律按 expiresAt 显式算，不靠索引。
      if (query.state === "active") filter.expiresAt = { $gt: now };
      else if (query.state === "expired") filter.expiresAt = { $lte: now };
      const ipMatcher = buildIpMatcher(query.ip);
      if (ipMatcher) filter.ip = ipMatcher;

      const [docs, total] = await Promise.all([
        ProxycheckRiskCacheModel.find(filter)
          .sort({ expiresAt: -1 })
          .skip(query.offset)
          .limit(query.limit)
          .lean()
          .exec(),
        ProxycheckRiskCacheModel.countDocuments(filter).exec(),
      ]);

      const entries = toLooseDocs(docs).map((doc) => {
        const cached = doc as unknown as ProxycheckRiskCacheDoc;
        const expiresAt = readDate(doc.expiresAt);
        const parsed = docToParsed(cached);

        return {
          ...doc,
          // risk 用解析后的值：旧解析器把真分写成过 0，直读 doc.risk 会让表上一个分、
          // 下面重算的决策又一个分，管理员无从判断哪个是真的。
          risk: parsed.risk,
          expired: expiresAt === null || expiresAt.getTime() <= now.getTime(),
          derivedDecision: buildIpRiskDecision(toRiskResult(parsed, true, "cache"), CACHE_DERIVED_CALLER),
        };
      });

      res.setHeader("Cache-Control", "no-store");
      res.json({
        success: true,
        entries,
        total,
        limit: query.limit,
        offset: query.offset,
        state: query.state,
      });
    } catch (error) {
      next(error);
    }
  }

  /** GET /api/admin/proxycheck/quotas —— 每日配额历史。 */
  static async listQuotas(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!isMongoReady()) {
        respondMongoUnavailable(res);
        return;
      }

      const query = parseQuotaQuery(req.query as Record<string, unknown>);
      const { setting } = await RuntimeConfigService.getProxycheckSetting();
      const limit = setting.config.dailyQuotaPerKey;
      const quotas = await readQuotaHistory(query.days, limit);

      res.setHeader("Cache-Control", "no-store");
      res.json({ success: true, quotas, limit });
    } catch (error) {
      next(error);
    }
  }

  /** GET /api/admin/proxycheck/probe-reports —— 客户端探测上报（服务端判定，不采信自报）。 */
  static async listProbeReports(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!isMongoReady()) {
        respondMongoUnavailable(res);
        return;
      }

      const query = parseProbeReportQuery(req.query as Record<string, unknown>);
      const conditions: Record<string, unknown>[] = [];
      const ipMatcher = buildIpMatcher(query.ip);
      if (ipMatcher) conditions.push({ ip: ipMatcher });
      // WebRTC 泄露筛选——以服务端判决为准：真实泄露看 mismatch.webrtcVsExit（等价于
      // flag webrtc_public_ip_leak），自报看 flag webrtc_leak_reported（不采信客户端布尔值）。
      if (query.webrtc === 'leak') {
        conditions.push({ 'mismatch.webrtcVsExit': true });
      } else if (query.webrtc === 'reported') {
        conditions.push({ flags: 'webrtc_leak_reported' });
      } else if (query.webrtc === 'any') {
        conditions.push({ $or: [{ 'mismatch.webrtcVsExit': true }, { flags: 'webrtc_leak_reported' }] });
      }
      const filter: Record<string, unknown> = conditions.length ? { $and: conditions } : {};

      const [docs, total] = await Promise.all([
        ProxycheckProbeReportModel.find(filter)
          .sort({ createdAt: -1 })
          .skip(query.offset)
          .limit(query.limit)
          .lean()
          .exec(),
        ProxycheckProbeReportModel.countDocuments(filter).exec(),
      ]);

      const reports = toLooseDocs(docs).map((doc) => ({ ...doc, createdAt: toIso(doc.createdAt) }));

      res.setHeader("Cache-Control", "no-store");
      res.json({ success: true, reports, total, limit: query.limit, offset: query.offset });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/admin/proxycheck/upstream-diagnostics —— 最近的上游交互排障快照。
   *
   * 只回带 `diagnostics` 的行（失败 + 「验签未过但已采信」），这正是「为什么报
   * proxycheck 配置错误」需要看的东西：请求 URL（key 已脱敏）、上游响应状态与响应头、
   * 上游回签值、用当前密钥重算的期望签名、响应体，以及四把密钥的长度 + 指纹。
   * 密钥明文不在其中，也不可能在其中（AGENTS.md §8）。
   */
  static async listUpstreamDiagnostics(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!isMongoReady()) {
        respondMongoUnavailable(res);
        return;
      }

      const query = parseDiagnosticQuery(req.query as Record<string, unknown>);
      const conditions: Record<string, unknown>[] = [{ diagnostics: { $exists: true } }];
      const ipMatcher = buildIpMatcher(query.ip);
      if (ipMatcher) conditions.push({ ip: ipMatcher });
      if (query.verdict) conditions.push({ "diagnostics.signature.verdict": query.verdict });
      if (query.accepted !== null) conditions.push({ "diagnostics.trustedWithoutSignature": query.accepted });
      const filter: Record<string, unknown> = { $and: conditions };

      const [docs, total] = await Promise.all([
        ProxycheckLookupLogModel.find(filter)
          .sort({ createdAt: -1 })
          .skip(query.offset)
          .limit(query.limit)
          .select({ ip: 1, status: 1, error: 1, durationMs: 1, createdAt: 1, diagnostics: 1 })
          .lean()
          .exec(),
        ProxycheckLookupLogModel.countDocuments(filter).exec(),
      ]);

      const rows: UpstreamDiagnosticRow[] = toLooseDocs(docs).map((doc) => {
        const diagnostics = doc.diagnostics;
        return {
          _id: String(doc._id ?? ""),
          ip: readRawString(doc.ip),
          status: readRawString(doc.status),
          error: readRawString(doc.error),
          durationMs: readFiniteNumber(doc.durationMs, 0),
          createdAt: toIso(doc.createdAt),
          diagnostics:
            diagnostics && typeof diagnostics === "object"
              ? (diagnostics as ProxycheckLookupDiagnosticDoc)
              : null,
        };
      });

      res.setHeader("Cache-Control", "no-store");
      res.json({
        success: true,
        rows,
        total,
        limit: query.limit,
        offset: query.offset,
        filters: { ip: query.ip || null, verdict: query.verdict || null, accepted: query.accepted },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/admin/proxycheck/upstream-diagnostics/:id/verify-signature —— 用**候选密钥**重算一次验签。
   *
   * 这是「对比为什么验签不过」的正解：已存密钥的明文永不回显（接口与日志都不行），
   * 但运维手里有一把从 Dashboard 复制的密钥。把它传进来，服务端在**已存响应体**上重算
   * HMAC-SHA256，回「对不对得上上游回签值」——拿到的是确定性结论，而不是让人去肉眼比两串 hex。
   * 候选密钥只在本次请求内使用，不落库、不写日志（连指纹都不回写日志）。
   */
  static async verifyDiagnosticSignature(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!isMongoReady()) {
        respondMongoUnavailable(res);
        return;
      }

      const id = readRawString(req.params.id).trim();
      if (!id || !mongoose.Types.ObjectId.isValid(id)) {
        res.status(400).json({ success: false, error: "诊断记录 ID 不合法" });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const candidate = typeof body.key === "string" ? body.key.trim() : "";
      if (!candidate) {
        res.status(400).json({ success: false, error: "缺少候选密钥（key）" });
        return;
      }
      if (candidate.length > 1024) {
        res.status(400).json({ success: false, error: "候选密钥过长（上限 1024 字符）" });
        return;
      }

      const doc = (await ProxycheckLookupLogModel.findById(id)
        .select({ ip: 1, createdAt: 1, diagnostics: 1 })
        .lean()
        .exec()) as unknown as LooseDoc | null;
      const diagnostics = doc?.diagnostics as ProxycheckLookupDiagnosticDoc | undefined;
      if (!doc || !diagnostics) {
        res.status(404).json({ success: false, error: "该记录没有排障快照（旧行或上游从未响应）" });
        return;
      }

      // 响应体是按字节截断过的展示副本：完整时 utf8 → Buffer 的往返是逐字节等价的；
      // 截断过就必须显式告诉调用方「这次重算不能作为判据」，否则会得出假的 mismatch。
      const rawBody = Buffer.from(diagnostics.body, "utf8");
      const storedHeader = diagnostics.signature?.headerValue ?? "";
      const verdict = verifyPayloadSignature(rawBody, candidate, storedHeader);
      const expected = computePayloadSignature(rawBody, candidate);
      const configuredFingerprint = diagnostics.signature?.key?.fingerprint ?? "";
      const candidateFingerprint = fingerprintSecret(candidate);

      res.setHeader("Cache-Control", "no-store");
      res.json({
        success: true,
        matches: verdict === "verified",
        verdict,
        bodyTruncated: diagnostics.bodyTruncated === true,
        bodyBytes: readFiniteNumber(diagnostics.bodyBytes, 0),
        upstreamSignature: storedHeader,
        expectedSignature: expected,
        candidateLength: candidate.length,
        candidateFingerprint,
        configuredKeyLength: readFiniteNumber(diagnostics.signature?.key?.length, 0),
        configuredKeyFingerprint: configuredFingerprint,
        // 指纹相同 = 你刚粘的就是服务端当前那把密钥（无论验签成不成功，这条信息都能定性）。
        candidateMatchesConfiguredKey: !!configuredFingerprint && configuredFingerprint === candidateFingerprint,
      });
    } catch (error) {
      next(error);
    }
  }
}

import { AuditLogModel } from "../../models/auditLogModel";
import { IpBanModel } from "../../models/ipBanModel";
import { SecurityEvent } from "../../models/securityEventModel";
import logger from "../../utils/logger";
import { escapeRegexLiteral } from "../../utils/regexEscape";
import { isConnected, mongoose } from "../infra/mongoService";
import { redisService } from "../infra/redisService";
import { clearIPBanCache } from "../../middleware/ipBanCheck";
import {
  BAN_DURATION,
  HONEYPOT_BAN_DURATION_MINUTES,
  HONEYPOT_REPEAT_THRESHOLD,
  HONEYPOT_REPEAT_WINDOW_MS,
  MAX_BAN_DURATION_MINUTES,
  MAX_VIOLATIONS,
  VIOLATION_COOLDOWN,
} from "./constants";
import { buildHoneypotRepeatQuery, honeypotRepeatWindowStart } from "./honeypotQuery";
import { sanitizeString, validateIpAddress } from "./validators";

export async function isIpBanned(
  ipAddress: string,
): Promise<{ banned: boolean; reason?: string; expiresAt?: Date }> {
  try {
    const validatedIp = validateIpAddress(ipAddress);
    if (!validatedIp) {
      return { banned: false };
    }

    if (!isConnected()) {
      return { banned: false };
    }

    const banDoc = await IpBanModel.findOne({
      ipAddress: validatedIp,
      expiresAt: { $gt: new Date() },
      violationCount: { $gte: MAX_VIOLATIONS },
    })
      .lean()
      .exec();

    if (banDoc) {
      return {
        banned: true,
        reason: banDoc.reason,
        expiresAt: banDoc.expiresAt,
      };
    }

    return { banned: false };
  } catch (error) {
    logger.error("检查IP封禁状态失败", error);
    return { banned: false };
  }
}

export async function recordViolation(
  ipAddress: string,
  reason: string,
  fingerprint?: string,
  userAgent?: string,
): Promise<boolean> {
  try {
    const validatedIp = validateIpAddress(ipAddress);
    if (!validatedIp) {
      return false;
    }

    if (mongoose.connection.readyState !== 1) {
      return false;
    }

    // G7-28: atomic increment + upsert. The previous read-modify-write
    // (`findOne` → `+= 1` → `save()`) dropped concurrent increments, so a
    // sustained burst of failures could keep violationCount pinned under the
    // ban threshold. `findOneAndUpdate` with `$inc` makes every concurrent
    // failure count.
    const now = new Date();
    const banDoc = await IpBanModel.findOneAndUpdate(
      { ipAddress: validatedIp },
      {
        $inc: { violationCount: 1 },
        $set: { reason },
        $setOnInsert: {
          ipAddress: validatedIp,
          fingerprint,
          userAgent,
          bannedAt: now,
          expiresAt: new Date(now.getTime() + VIOLATION_COOLDOWN),
        },
      },
      { upsert: true, new: true },
    ).exec();

    const banned = banDoc.violationCount >= MAX_VIOLATIONS;
    const expiresAt = banned
      ? new Date(now.getTime() + BAN_DURATION)
      : new Date(now.getTime() + VIOLATION_COOLDOWN);
    await IpBanModel.updateOne(
      { ipAddress: validatedIp },
      { $set: { expiresAt } },
    ).exec();

    logger.warn(`IP ${validatedIp} 违规次数增加到 ${banDoc.violationCount}`, {
      reason,
      fingerprint: `${fingerprint?.substring(0, 8)}...`,
      banned,
    });

    return banned;
  } catch (error) {
    logger.error("记录违规失败", error);
    return false;
  }
}

export async function cleanupExpiredIpBans(): Promise<number> {
  try {
    if (mongoose.connection.readyState !== 1) {
      return 0;
    }

    const result = await IpBanModel.deleteMany({ expiresAt: { $lt: new Date() } });

    if (result.deletedCount > 0) {
      logger.info(`清理了 ${result.deletedCount} 条过期IP封禁记录`);
    }

    return result.deletedCount;
  } catch (error) {
    logger.error("清理过期IP封禁记录失败", error);
    return 0;
  }
}

export type IpBanStatusFilter = "all" | "active" | "expired";
export type IpBanSortField = "bannedAt" | "expiresAt" | "violationCount" | "ipAddress";

export interface IpBanListQuery {
  page?: unknown;
  pageSize?: unknown;
  keyword?: unknown;
  status?: unknown;
  sort?: unknown;
  order?: unknown;
}

export interface IpBanListEntry {
  ipAddress: string;
  reason: string;
  violationCount: number;
  bannedAt: Date | null;
  expiresAt: Date | null;
  fingerprint?: string;
  userAgent?: string;
  /** manual = 管理员手工封；auto = 违规计数到阈值自动封。 */
  source: "manual" | "auto";
  /** 当前是否仍生效（服务端算，避免前端时区/时钟偏差造成口径不一）。 */
  active: boolean;
}

export interface IpBanListResult {
  bans: IpBanListEntry[];
  total: number;
  page: number;
  pageSize: number;
  summary: { total: number; active: number; expired: number; manual: number; automatic: number };
}

const SORT_FIELD_WHITELIST: Record<IpBanSortField, string> = {
  bannedAt: "bannedAt",
  expiresAt: "expiresAt",
  violationCount: "violationCount",
  ipAddress: "ipAddress",
};

const MAX_PAGE_SIZE = 100;

function toIpBanEntry(doc: Record<string, unknown>, now: Date): IpBanListEntry {
  const expiresAt = doc.expiresAt instanceof Date ? doc.expiresAt : doc.expiresAt ? new Date(String(doc.expiresAt)) : null;
  const bannedAt = doc.bannedAt instanceof Date ? doc.bannedAt : doc.bannedAt ? new Date(String(doc.bannedAt)) : null;
  const rawSource = typeof doc.source === "string" ? doc.source : "";
  return {
    ipAddress: String(doc.ipAddress ?? ""),
    reason: String(doc.reason ?? ""),
    violationCount: typeof doc.violationCount === "number" ? doc.violationCount : 0,
    bannedAt: bannedAt && !Number.isNaN(bannedAt.getTime()) ? bannedAt : null,
    expiresAt: expiresAt && !Number.isNaN(expiresAt.getTime()) ? expiresAt : null,
    fingerprint: typeof doc.fingerprint === "string" && doc.fingerprint ? doc.fingerprint : undefined,
    userAgent: typeof doc.userAgent === "string" && doc.userAgent ? doc.userAgent : undefined,
    // 存量文档没有 source 字段：默认当自动封（旧的手工封记录会被显示成 auto，属已知取舍，
    // 比反过来把自动封误标成“管理员干的”更保守）。
    source: rawSource === "manual" ? "manual" : "auto",
    active: Boolean(expiresAt && expiresAt.getTime() > now.getTime()),
  };
}

/**
 * 封禁名单（分页 + 关键词 + 状态筛选 + 白名单排序）。
 *
 * 为什么必须有这个接口：`getIpBanStats` 只能给出 4 个数字，封禁因此是“只写不读”的：
 * 误封了哪个网段、批量粘贴时哪一行格式错了、某个 IP 是自动判的还是手工封的、什么时候到期，
 * 管理员全看不到，只能再次输入同一个 IP 试解封来反推。
 */
export async function listIpBans(query: IpBanListQuery = {}): Promise<IpBanListResult> {
  const page = Math.max(1, Math.floor(Number(query.page) || 1));
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(Number(query.pageSize) || 20)));
  const keyword = typeof query.keyword === "string" ? query.keyword.trim().slice(0, 120) : "";
  const status: IpBanStatusFilter =
    query.status === "active" || query.status === "expired" ? query.status : "all";
  const sortKey = (typeof query.sort === "string" ? query.sort : "") as IpBanSortField;
  const sortField = SORT_FIELD_WHITELIST[sortKey] ?? "bannedAt";
  const direction: 1 | -1 = query.order === "asc" ? 1 : -1;

  const emptySummary = { total: 0, active: 0, expired: 0, manual: 0, automatic: 0 };
  if (mongoose.connection.readyState !== 1) {
    return { bans: [], total: 0, page, pageSize, summary: emptySummary };
  }

  try {
    const now = new Date();
    const filter: Record<string, unknown> = {};
    if (status === "active") filter.expiresAt = { $gt: now };
    else if (status === "expired") filter.expiresAt = { $lte: now };

    if (keyword) {
      // 关键词当字面量：IP 里的 `.` 不转义时会变成任意字符，搜 `10.0.0.1` 会连
      // `10x0y0z1` 一起命中；病态模式还能把 mongod 打满。
      const pattern = escapeRegexLiteral(keyword);
      filter.$or = [
        { ipAddress: { $regex: pattern, $options: "i" } },
        { reason: { $regex: pattern, $options: "i" } },
        { fingerprint: { $regex: pattern, $options: "i" } },
      ];
    }

    const [docs, filteredTotal, activeCount, sourceGroups] = await Promise.all([
      IpBanModel.find(filter)
        .sort({ [sortField]: direction })
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .lean(),
      IpBanModel.countDocuments(filter),
      IpBanModel.countDocuments({ expiresAt: { $gt: now } }),
      IpBanModel.aggregate<{ _id?: string; count: number }>([
        { $group: { _id: "$source", count: { $sum: 1 } } },
      ]),
    ]);

    let manual = 0;
    let automatic = 0;
    let all = 0;
    for (const group of sourceGroups) {
      const count = typeof group.count === "number" ? group.count : 0;
      all += count;
      if (group._id === "manual") manual += count;
      else automatic += count;
    }

    return {
      bans: (docs as unknown as Record<string, unknown>[]).map((doc) => toIpBanEntry(doc, now)),
      total: filteredTotal,
      page,
      pageSize,
      summary: {
        total: all,
        active: activeCount,
        expired: Math.max(0, all - activeCount),
        manual,
        automatic,
      },
    };
  } catch (error) {
    logger.error("获取IP封禁名单失败", error);
    return { bans: [], total: 0, page, pageSize, summary: emptySummary };
  }
}

export async function getIpBanStats(): Promise<{ total: number; active: number; expired: number }> {
  try {
    if (mongoose.connection.readyState !== 1) {
      return { total: 0, active: 0, expired: 0 };
    }

    const now = new Date();
    const [total, active, expired] = await Promise.all([
      IpBanModel.countDocuments(),
      IpBanModel.countDocuments({ expiresAt: { $gt: now } }),
      IpBanModel.countDocuments({ expiresAt: { $lte: now } }),
    ]);

    return { total, active, expired };
  } catch (error) {
    logger.error("获取IP封禁统计失败", error);
    return { total: 0, active: 0, expired: 0 };
  }
}

/**
 * 封禁的触发方：`manual` = 管理员手工封（默认）；`auto` = 风控自动判定。
 * 名单接口 `IpBanListEntry.source` 与后台「来源构成（手工封禁 / 自动触发）」直接读它，
 * 自动判定路径漏传就会被算进「管理员干的」，事后无法归因。
 */
export interface ManualBanIpOptions {
  source?: "manual" | "auto";
  fingerprint?: string;
  userAgent?: string;
}

export async function manualBanIp(
  ipAddress: string,
  reason: string,
  durationMinutes: number = 60,
  options: ManualBanIpOptions = {},
): Promise<{ success: boolean; error?: string; expiresAt?: Date; bannedAt?: Date }> {
  const { source = "manual", fingerprint, userAgent } = options;
  try {
    const validatedIp = validateIpAddress(ipAddress);
    if (!validatedIp) {
      return { success: false, error: "IP地址格式无效" };
    }

    const sanitizedReason = sanitizeString(reason, 500);
    if (!sanitizedReason) {
      return { success: false, error: "封禁原因无效" };
    }

    let validDuration = 60;

    if (durationMinutes !== undefined && durationMinutes !== null) {
      const duration = Number(durationMinutes);

      if (Number.isNaN(duration) || !Number.isFinite(duration)) {
        return { success: false, error: "封禁时长必须是有效的数字" };
      }

      validDuration = Math.min(Math.max(duration, 1), MAX_BAN_DURATION_MINUTES);
    }

    if (mongoose.connection.readyState !== 1) {
      return { success: false, error: "数据库连接不可用" };
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + validDuration * 60 * 1000);

    const existingBan = await IpBanModel.findOne({ ipAddress: validatedIp });

    let bannedAt = now;

    if (existingBan) {
      bannedAt = existingBan.bannedAt;
      existingBan.expiresAt = expiresAt;
      existingBan.reason = sanitizedReason;
      // 手动封禁强制达到阈值，确保 isIpBanned 立即命中
      existingBan.violationCount = MAX_VIOLATIONS;
      // 名单里要把「管理员干的」和「违规计数自动触发的」分开，否则两者都是
      // violationCount >= MAX_VIOLATIONS，事后无法归因。
      existingBan.source = source;

      if (fingerprint) {
        const sanitizedFingerprint = sanitizeString(fingerprint, 200);
        if (sanitizedFingerprint) {
          existingBan.fingerprint = sanitizedFingerprint;
        }
      }
      if (userAgent) {
        const sanitizedUserAgent = sanitizeString(userAgent, 500);
        if (sanitizedUserAgent) {
          existingBan.userAgent = sanitizedUserAgent;
        }
      }

      await existingBan.save();

      logger.info(`更新IP封禁: ${validatedIp}, 原因: ${sanitizedReason}, 新过期时间: ${expiresAt}`);
    } else {
      const banRecord = new IpBanModel({
        ipAddress: validatedIp,
        reason: sanitizedReason,
        violationCount: MAX_VIOLATIONS,
        bannedAt: now,
        expiresAt,
        source,
        fingerprint: fingerprint ? sanitizeString(fingerprint, 200) : undefined,
        userAgent: userAgent ? sanitizeString(userAgent, 500) : undefined,
      });

      await banRecord.save();

      logger.info(`手动封禁IP: ${validatedIp}, 原因: ${sanitizedReason}, 时长: ${validDuration}分钟`);
    }

    try {
      if (redisService?.isAvailable()) {
        await redisService.banIP(validatedIp, sanitizedReason, validDuration, {
          fingerprint: fingerprint ? sanitizeString(fingerprint, 200) || undefined : undefined,
          userAgent: userAgent ? sanitizeString(userAgent, 500) || undefined : undefined,
        });
        logger.info(`✅ IP封禁已同步到Redis: ${validatedIp}`);
      }
    } catch (redisError) {
      logger.warn(`同步IP封禁到Redis失败，但MongoDB已更新`, { error: redisError });
    }

    try {
      if (clearIPBanCache) {
        clearIPBanCache(validatedIp);
      }
    } catch (cacheError) {
      logger.warn(`清除IP缓存失败，但封禁已生效`, { error: cacheError });
    }

    return { success: true, expiresAt, bannedAt };
  } catch (error) {
    logger.error("手动封禁IP失败", error);
    return { success: false, error: error instanceof Error ? error.message : "未知错误" };
  }
}

export async function unbanIp(ipAddress: string): Promise<boolean> {
  try {
    const validatedIp = validateIpAddress(ipAddress);
    if (!validatedIp) {
      logger.warn(`解封IP失败：IP地址格式无效`, { ipAddress });
      return false;
    }

    if (mongoose.connection.readyState !== 1) {
      logger.warn("解封IP失败：MongoDB连接不可用");
      return false;
    }

    let mongoDeleted = false;
    let redisDeleted = false;

    const mongoResult = await IpBanModel.deleteOne({ ipAddress: validatedIp });
    mongoDeleted = mongoResult.deletedCount > 0;

    try {
      if (redisService?.isAvailable()) {
        redisDeleted = await redisService.unbanIP(validatedIp);
      }
    } catch (redisError) {
      logger.warn(`从Redis删除IP封禁失败，继续执行`, { error: redisError });
    }

    try {
      if (clearIPBanCache) {
        clearIPBanCache(validatedIp);
      }
    } catch (cacheError) {
      logger.warn(`清除IP缓存失败，继续执行`, { error: cacheError });
    }

    if (mongoDeleted || redisDeleted) {
      logger.info(`✅ 手动解除IP封禁: ${validatedIp}`, {
        mongoDeleted,
        redisDeleted,
        source: mongoDeleted && redisDeleted ? "both" : mongoDeleted ? "mongodb" : "redis",
      });
      return true;
    }

    logger.warn(`⚠️ IP未在封禁列表中: ${validatedIp}`);
    return false;
  } catch (error) {
    logger.error("手动解除IP封禁失败", error);
    return false;
  }
}

// ---------------------------------------------------------------------------
// 封禁溯源
// ---------------------------------------------------------------------------

/** 溯源里回看的业务事件窗口：7 天足够覆盖一次封禁的前因（攻击通常集中在这段时间）。 */
const TRACE_EVENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const TRACE_EVENT_LIMIT = 50;
/** 审计回看 60 天（`AuditLogModel` 的 TTL 上限，再往前查必然查不到）。 */
const TRACE_AUDIT_WINDOW_MS = 60 * 24 * 60 * 60 * 1000;
const TRACE_AUDIT_SCAN_LIMIT = 200;
const TRACE_AUDIT_LIMIT = 20;

export interface IpBanTraceEvent {
  id: string;
  eventType: string;
  riskScore: number;
  ipAddress: string;
  userAgent?: string;
  createdAt: Date | null;
  /** 蜜罐命中才有：命中类型 / 路径 / 方法（来自 eventData）。 */
  kind?: string;
  path?: string;
  method?: string;
}

export interface IpBanTraceRule {
  key: string;
  label: string;
  windowMinutes: number;
  threshold: number;
  banDays: number;
  /** 计入判据的匿名命中次数。 */
  hitsInWindow: number;
  /** 窗口内全部命中（含已登录），用来解释“为什么有命中却没封”。 */
  totalHitsInWindow: number;
  triggered: boolean;
}

export interface IpBanTraceAuditEntry {
  id: string;
  action: string;
  username: string;
  role: string;
  result: string;
  createdAt: Date | null;
  reason?: string;
}

export interface IpBanTrace {
  ipAddress: string;
  generatedAt: Date;
  /** 当前（或最近一次）封禁记录；从未封禁过则为 null。 */
  ban: IpBanListEntry | null;
  /** 自动处置判据的实时复核结果：后台据此说明「为什么被封」。 */
  rules: IpBanTraceRule[];
  /** 窗口内该 IP 的业务事件（蜜罐命中在最前）。 */
  events: IpBanTraceEvent[];
  /** 该 IP 的管理操作（封禁 / 解封 / 自动判定）。 */
  auditTrail: IpBanTraceAuditEntry[];
  windows: { eventsDays: number; auditDays: number };
}

function toTraceEvent(doc: Record<string, unknown>): IpBanTraceEvent {
  const data = (doc.eventData ?? {}) as Record<string, unknown>;
  const createdAt = doc.createdAt instanceof Date ? doc.createdAt : doc.createdAt ? new Date(String(doc.createdAt)) : null;
  return {
    id: String(doc._id ?? ""),
    eventType: String(doc.eventType ?? ""),
    riskScore: typeof doc.riskScore === "number" ? doc.riskScore : 0,
    ipAddress: String(doc.ipAddress ?? ""),
    userAgent: typeof doc.userAgent === "string" && doc.userAgent ? doc.userAgent : undefined,
    createdAt: createdAt && !Number.isNaN(createdAt.getTime()) ? createdAt : null,
    kind: typeof data.kind === "string" ? data.kind : undefined,
    path: typeof data.path === "string" ? data.path : undefined,
    method: typeof data.method === "string" ? data.method : undefined,
  };
}

/**
 * 封禁溯源：一次性给出「判决书 + 证据 + 操作史」。
 *
 * 为什么需要：名单页只能看到 IP / 原因 / 到期，管理员要判断「这封得对不对」必须自己去
 * 事件页搜 IP、再去审计页搜 IP，两处口径还不一致。这里把三件事合并：
 * 1. **判据复核**：按当前阈值实时重算窗口内命中数，说明是判据命中还是人工封的；
 * 2. **证据**：窗口内该 IP 的事件（含蜜罐命中的路径/UA，直接对应 `/admin/account-risk` 里那一条）；
 * 3. **操作史**：谁封的、谁解的、什么时候（自动判定记 `system:honeypot`）。
 *
 * 已知边界：批量封禁的审计 detail 只有 `count`，没有逐 IP 明细，因此匹配不到 `ipAddress`，
 * 这类操作只能靠封禁记录本身的原因文本还原。
 */
export async function getIpBanTrace(ipAddress: string): Promise<IpBanTrace> {
  const now = new Date();
  const empty: IpBanTrace = {
    ipAddress,
    generatedAt: now,
    ban: null,
    rules: [],
    events: [],
    auditTrail: [],
    windows: { eventsDays: TRACE_EVENT_WINDOW_MS / 86400000, auditDays: TRACE_AUDIT_WINDOW_MS / 86400000 },
  };

  const validatedIp = validateIpAddress(ipAddress);
  if (!validatedIp || mongoose.connection.readyState !== 1) {
    return empty;
  }

  try {
    const honeypotWindowStart = honeypotRepeatWindowStart(now);
    const eventWindowStart = new Date(now.getTime() - TRACE_EVENT_WINDOW_MS);
    const auditWindowStart = new Date(now.getTime() - TRACE_AUDIT_WINDOW_MS);

    const [banDoc, honeypotHitsInWindow, totalHoneypotHits, eventDocs, auditDocs] = await Promise.all([
      IpBanModel.findOne({ ipAddress: validatedIp }).lean().exec(),
      // 与处分判据用同一个过滤器（只统计匿名命中）：口径分裂会让溯源显示“已触发”但实际没封。
      SecurityEvent.countDocuments(buildHoneypotRepeatQuery(validatedIp, honeypotWindowStart)),
      SecurityEvent.countDocuments({
        eventType: "HONEYPOT_HIT",
        ipAddress: validatedIp,
        createdAt: { $gte: honeypotWindowStart },
      }),
      SecurityEvent.find({ ipAddress: validatedIp, createdAt: { $gte: eventWindowStart } })
        .sort({ createdAt: -1 })
        .limit(TRACE_EVENT_LIMIT)
        .lean()
        .exec(),
      AuditLogModel.find({ module: "ipban", createdAt: { $gte: auditWindowStart } })
        .sort({ createdAt: -1 })
        .limit(TRACE_AUDIT_SCAN_LIMIT)
        .lean()
        .exec(),
    ]);

    const rules: IpBanTraceRule[] = [
      {
        key: "honeypot-repeat",
        label: "蜜罐连续命中",
        windowMinutes: Math.round(HONEYPOT_REPEAT_WINDOW_MS / 60000),
        threshold: HONEYPOT_REPEAT_THRESHOLD,
        banDays: Math.round(HONEYPOT_BAN_DURATION_MINUTES / 1440),
        hitsInWindow: honeypotHitsInWindow,
        totalHitsInWindow: totalHoneypotHits,
        // 判据是「匿名命中 ≥ 阈值」；封禁记录本身由 honeypotBan 落库，这里只做实时复核。
        triggered: honeypotHitsInWindow >= HONEYPOT_REPEAT_THRESHOLD,
      },
    ];

    const auditTrail: IpBanTraceAuditEntry[] = [];
    for (const doc of auditDocs as unknown as Record<string, unknown>[]) {
      const detail = (doc.detail ?? {}) as Record<string, unknown>;
      // `detail.ipAddress` 没有索引，所以先在 module 上取一批（有 `module+createdAt` 索引），
      // 再在内存里按 IP 精确匹配；匹配不到就是批量操作，跳过。
      // IPv6 大小写与首尾空白不统一，比较前先归一，否则同一地址会“查不到操作史”。
      const detailIp = String(detail.ipAddress ?? "").trim().toLowerCase();
      if (detailIp !== validatedIp.toLowerCase()) continue;
      const createdAt =
        doc.createdAt instanceof Date ? doc.createdAt : doc.createdAt ? new Date(String(doc.createdAt)) : null;
      auditTrail.push({
        id: String(doc._id ?? ""),
        action: String(doc.action ?? ""),
        username: String(doc.username ?? ""),
        role: String(doc.role ?? ""),
        result: String(doc.result ?? ""),
        createdAt: createdAt && !Number.isNaN(createdAt.getTime()) ? createdAt : null,
        reason: typeof detail.reason === "string" ? detail.reason : undefined,
      });
      if (auditTrail.length >= TRACE_AUDIT_LIMIT) break;
    }

    return {
      ...empty,
      ban: banDoc ? toIpBanEntry(banDoc as unknown as Record<string, unknown>, now) : null,
      rules,
      events: (eventDocs as unknown as Record<string, unknown>[]).map(toTraceEvent),
      auditTrail,
    };
  } catch (error) {
    logger.error("获取IP封禁溯源失败", error);
    return empty;
  }
}

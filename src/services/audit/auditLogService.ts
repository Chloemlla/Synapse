import { appendFile, mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { NextFunction, Request, Response } from "express";
import { AuditLogModel, AUDIT_LOG_RETENTION_DAYS as AUDIT_LOG_RETENTION_DAYS_FROM_SCHEMA, type IAuditLog } from "../../models/auditLogModel";
import { sanitizeAuditPayload } from "../../utils/auditRedaction";
import { buildAuditExclusionClauses, parsePathExclusions } from "../../utils/pathExclusions";
import { escapeRegexLiteral } from "../../utils/regexEscape";
import logger from "../../utils/logger";
import { registerShutdownStep, installShutdownHandlers } from "../infra/shutdown";
import { registerBackgroundTaskStopper } from "../../utils/backgroundTaskRegistry";
import {
  ALLOWED_AUDIT_MODULES,
  inferAuditModuleFromPath,
  isAuditLogRuntimeEnabled,
  isBackendApiPath,
} from "./auditLogMetadata";
import {
  AUDIT_MODULES,
  AUDIT_MODULE_GROUP_LABELS,
  AUDIT_MODULE_GROUP_ORDER,
  AUDIT_RESULT_LABELS,
  AUDIT_ROLE_FILTER_ORDER,
  AUDIT_ROLE_LABELS,
  AUDIT_SORT_OPTIONS,
  isAuditSortOrder,
} from "./auditLogCatalog";

// ── Batch audit log buffer ───────────────────────────────────────────────
// Accumulate audit entries in memory and flush periodically to reduce
// per-request MongoDB write overhead.  Flush interval: 1s, max batch: 50.
const AUDIT_BATCH_FLUSH_MS = 1000;
const AUDIT_BATCH_MAX_SIZE = 50;
const AUDIT_BATCH_MAX_RETRIES = 5;
const AUDIT_BATCH_MAX_BUFFER = 500;
const AUDIT_FALLBACK_FILE = join(process.cwd(), "data", "audit-fallback.jsonl");
const AUDIT_FALLBACK_ALERT_COOLDOWN_MS = 15 * 60 * 1000;
const AUDIT_FALLBACK_MAX_REPLAY_BATCH = 500;
const auditBatchBuffer: AuditEntry[] = [];
let auditBatchTimer: ReturnType<typeof setInterval> | null = null;
let auditBatchRetryTimer: ReturnType<typeof setTimeout> | null = null;
let auditBatchRetryCount = 0;
let lastFallbackAlertAt = 0;

export interface AuditFallbackStatus {
  exists: boolean;
  filePath: string;
  sizeBytes: number;
  pendingLines: number;
  oldestFallbackAt: string | null;
}

export interface AuditFallbackReplayResult {
  attempted: number;
  replayed: number;
  remaining: number;
  malformed: number;
  skippedReason?: string;
}

async function notifyFallbackSpill(count: number, reason: string): Promise<void> {
  if (process.env.NODE_ENV === "test") return;
  const now = Date.now();
  if (now - lastFallbackAlertAt < AUDIT_FALLBACK_ALERT_COOLDOWN_MS) return;
  lastFallbackAlertAt = now;
  try {
    const { sendAdminAlert } = await import("../admin/adminAlertService.js");
    if (typeof sendAdminAlert !== "function") return;
    await sendAdminAlert({
      level: "critical",
      subject: "审计日志写入降级到兜底文件",
      text: `本次有 ${count} 条审计记录写入 MongoDB 失败并已落盘至 data/audit-fallback.jsonl（原因：${reason}）。请检查数据库状态，或前往「/admin/audit-hub」执行重放。`,
      detail: { count, reason, file: "data/audit-fallback.jsonl" },
    });
  } catch (alertErr) {
    logger.warn("[AuditBatch] 审计兜底告警投递失败", {
      error: alertErr instanceof Error ? alertErr.message : String(alertErr),
    });
  }
}

async function appendAuditFallback(entries: AuditEntry[], reason = "mongo_write_failed"): Promise<void> {
  try {
    await mkdir(join(process.cwd(), "data"), { recursive: true });
    const lines = entries.map((e) => `${JSON.stringify({ ...e, createdAt: e.createdAt ?? new Date(), fallbackAt: new Date() })}\n`).join("");
    await appendFile(AUDIT_FALLBACK_FILE, lines, "utf-8");
    void notifyFallbackSpill(entries.length, reason);
  } catch (fallbackError) {
    logger.error("[AuditBatch] 审计落盘兜底也失败", {
      count: entries.length,
      error: fallbackError instanceof Error ? fallbackError.message : String(fallbackError),
    });
  }
}

export async function getAuditFallbackStatus(): Promise<AuditFallbackStatus> {
  try {
    const info = await stat(AUDIT_FALLBACK_FILE);
    if (info.size === 0) {
      return { exists: true, filePath: "data/audit-fallback.jsonl", sizeBytes: 0, pendingLines: 0, oldestFallbackAt: null };
    }
    const raw = await readFile(AUDIT_FALLBACK_FILE, "utf-8");
    const lines = raw.split(/\r?\n/).filter((line) => line.trim().length > 0);
    let oldestFallbackAt: string | null = null;
    if (lines.length > 0) {
      try {
        const first = JSON.parse(lines[0]) as { fallbackAt?: string; createdAt?: string };
        oldestFallbackAt = typeof first.fallbackAt === "string"
          ? first.fallbackAt
          : typeof first.createdAt === "string"
            ? first.createdAt
            : null;
      } catch {
        oldestFallbackAt = null;
      }
    }
    return {
      exists: true,
      filePath: "data/audit-fallback.jsonl",
      sizeBytes: info.size,
      pendingLines: lines.length,
      oldestFallbackAt,
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      return { exists: false, filePath: "data/audit-fallback.jsonl", sizeBytes: 0, pendingLines: 0, oldestFallbackAt: null };
    }
    throw error;
  }
}

/**
 * 重放 `data/audit-fallback.jsonl` 中暂存的审计条目。
 * - 成功写入的行会从文件移除；
 * - 解析失败或写入失败的行会原子保留，绝不静默丢弃。
 */
export async function replayAuditFallbackFile(options: { maxEntries?: number } = {}): Promise<AuditFallbackReplayResult> {
  const maxEntries = Math.min(Math.max(1, Math.floor(options.maxEntries ?? AUDIT_FALLBACK_MAX_REPLAY_BATCH) || AUDIT_FALLBACK_MAX_REPLAY_BATCH), 5_000);
  let raw = "";
  try {
    raw = await readFile(AUDIT_FALLBACK_FILE, "utf-8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      return { attempted: 0, replayed: 0, remaining: 0, malformed: 0, skippedReason: "no_fallback_file" };
    }
    throw error;
  }

  const nonEmptyLines = raw.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (nonEmptyLines.length === 0) {
    await unlink(AUDIT_FALLBACK_FILE).catch(() => undefined);
    return { attempted: 0, replayed: 0, remaining: 0, malformed: 0 };
  }

  const head = nonEmptyLines.slice(0, maxEntries);
  const tail = nonEmptyLines.slice(maxEntries);
  const validEntries: Array<{ line: string; doc: Record<string, unknown> }> = [];
  const keepLines: string[] = [];
  let malformed = 0;

  for (const line of head) {
    try {
      const parsed = JSON.parse(line) as Record<string, unknown>;
      if (!parsed || typeof parsed !== "object" || !parsed.action || !parsed.module) {
        malformed += 1;
        keepLines.push(line);
        continue;
      }
      const { fallbackAt: _fallbackAt, ...rest } = parsed;
      const createdAtRaw = rest.createdAt;
      const createdAtDate =
        typeof createdAtRaw === "string" || typeof createdAtRaw === "number"
          ? new Date(createdAtRaw)
          : new Date();
      validEntries.push({
        line,
        doc: {
          ...rest,
          createdAt: Number.isNaN(createdAtDate.getTime()) ? new Date() : createdAtDate,
        },
      });
    } catch {
      malformed += 1;
      keepLines.push(line);
    }
  }

  let replayed = 0;
  if (validEntries.length > 0) {
    try {
      await AuditLogModel.insertMany(validEntries.map((item) => item.doc), { ordered: false });
      replayed = validEntries.length;
    } catch (insertError) {
      logger.error("[AuditFallback] 重放写入 MongoDB 失败，保留未重放行", {
        attempted: validEntries.length,
        error: insertError instanceof Error ? insertError.message : String(insertError),
      });
      keepLines.push(...validEntries.map((item) => item.line));
    }
  }

  const remainingLines = [...keepLines, ...tail];
  if (remainingLines.length === 0) {
    await unlink(AUDIT_FALLBACK_FILE).catch(() => undefined);
  } else {
    const tmpFile = `${AUDIT_FALLBACK_FILE}.tmp.${process.pid}`;
    await writeFile(tmpFile, `${remainingLines.join("\n")}\n`, "utf-8");
    await rename(tmpFile, AUDIT_FALLBACK_FILE);
  }

  if (replayed > 0 || remainingLines.length > 0) {
    logger.info("[AuditFallback] 兜底审计重放完成", {
      attempted: head.length,
      replayed,
      remaining: remainingLines.length,
      malformed,
    });
  }

  return { attempted: head.length, replayed, remaining: remainingLines.length, malformed };
}

function ensureAuditBatchFlush(): void {
  if (auditBatchTimer) return;
  auditBatchTimer = setInterval(() => {
    flushAuditBatch().catch((err) => logger.error("[AuditBatch] 定时刷新失败", err));
  }, AUDIT_BATCH_FLUSH_MS);
  // Allow the Node process to exit even if the timer is still pending.
  if (auditBatchTimer && typeof auditBatchTimer === "object" && "unref" in auditBatchTimer) {
    auditBatchTimer.unref();
  }
}

async function flushAuditBatch(): Promise<void> {
  if (auditBatchBuffer.length === 0) return;
  const batch = auditBatchBuffer.splice(0, auditBatchBuffer.length);
  try {
    await AuditLogModel.insertMany(
      batch.map((entry) => ({ ...entry, createdAt: entry.createdAt ?? new Date() })),
      { ordered: false },
    );
    auditBatchRetryCount = 0;
  } catch (err) {
    // G5-06: 失败不丢弃——先重试（指数退避 + 上限），超限落盘兜底，而不是静默消失。
    logger.error("[AuditBatch] 批量写入失败", {
      count: batch.length,
      error: err instanceof Error ? err.message : String(err),
      retryCount: auditBatchRetryCount,
    });
    if (auditBatchRetryCount >= AUDIT_BATCH_MAX_RETRIES) {
      auditBatchRetryCount = 0;
      await appendAuditFallback(batch);
      return;
    }
    auditBatchRetryCount += 1;

    // 缓冲有界：若缓冲已超上限，直接把最旧的批次落盘兜底，避免内存无界。
    if (auditBatchBuffer.length + batch.length > AUDIT_BATCH_MAX_BUFFER) {
      await appendAuditFallback(batch);
      return;
    }

    // 放回缓冲头部，指数退避后重试。
    auditBatchBuffer.unshift(...batch);
    const backoffMs = Math.min(1_000 * 2 ** auditBatchRetryCount, 30_000);
    auditBatchRetryTimer = setTimeout(() => {
      auditBatchRetryTimer = null;
      flushAuditBatch().catch((retryErr) =>
        logger.error("[AuditBatch] 重试刷新失败", retryErr),
      );
    }, backoffMs);
    auditBatchRetryTimer.unref?.();
  }
}

/**
 * 停止批量刷新定时器（测试拆卸用）。定时器一旦活过 Jest 拆卸测试环境的时点，
 * 回调里的 mongoose 惰性 require 就会撞上 jest-runtime 的拆卸守卫并把
 * process.exitCode 悄悄置 1（断言全绿、步骤 exit 1），必须在拆卸之前切断。
 */
export function stopAuditBatchFlush(): void {
  if (auditBatchTimer) {
    clearInterval(auditBatchTimer);
    auditBatchTimer = null;
  }
  if (auditBatchRetryTimer) {
    clearTimeout(auditBatchRetryTimer);
    auditBatchRetryTimer = null;
  }
}

/** G5-06: 供统一关闭编排调用的强制冲洗（SIGTERM/SIGINT 下不丢缓冲）。 */
export async function flushAuditBatchForShutdown(): Promise<void> {
  if (auditBatchBuffer.length > 0) {
    await flushAuditBatch();
  }
}

registerShutdownStep("audit-log", flushAuditBatchForShutdown);
registerBackgroundTaskStopper(stopAuditBatchFlush);
installShutdownHandlers();

export interface AuditEntry {
  requestId?: string;
  userId: string;
  username: string;
  role: string;
  action: string;
  module: IAuditLog["module"];
  targetId?: string;
  targetName?: string;
  result: "success" | "failure";
  errorMessage?: string;
  detail?: Record<string, any>;
  ip: string;
  userAgent?: string;
  path?: string;
  method?: string;
  createdAt?: Date;
}

/** 转义正则特殊字符 */
// 关键词当字面量。本文件原先用更宽的字符集（额外转义 # 与空白），语义等价 ——
// 统一到 utils/regexEscape 后，全仓只有一份转义实现。
const escapeRegex = escapeRegexLiteral;

const ALLOWED_RESULTS = new Set(["success", "failure"]);
const ALLOWED_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
const MAX_PAGE_SIZE = 100;
const MAX_EXPORT_ROWS = 5000;
// 保留期与 TTL 索引同源（models/auditLogModel.ts）：接口只把它作为事实回报给前端，
// 两边写不同数字会让「保留 N 天」的提示与实际过期行为不一致。
const AUDIT_LOG_RETENTION_DAYS = AUDIT_LOG_RETENTION_DAYS_FROM_SCHEMA;

const AUDIT_LOG_DEDUP_ROUTE_LOGS = process.env.AUDIT_LOG_DEDUP_ROUTE_LOGS !== "false";
const AUDIT_LOG_CAPTURE_PAYLOADS = process.env.AUDIT_LOG_CAPTURE_PAYLOADS === "true";
const AUDIT_LOG_CAPTURE_SUCCESS_PAYLOADS = process.env.AUDIT_LOG_CAPTURE_SUCCESS_PAYLOADS === "true";
const parsedAuditPayloadLimit = Number(process.env.AUDIT_PAYLOAD_STRING_LIMIT || 1000);
const AUDIT_PAYLOAD_STRING_LIMIT = Number.isFinite(parsedAuditPayloadLimit)
  ? Math.max(256, Math.min(4000, parsedAuditPayloadLimit))
  : 1000;
// G1-24: 脱敏字段判定统一到 utils/auditRedaction，不再在此维护第二份列表。

function shouldCapturePayload(result: "success" | "failure"): boolean {
  if (!AUDIT_LOG_CAPTURE_PAYLOADS) {
    return false;
  }
  return result === "failure" || AUDIT_LOG_CAPTURE_SUCCESS_PAYLOADS;
}

function sanitizePayload(obj: unknown): unknown {
  return sanitizeAuditPayload(obj, { maxStringLength: AUDIT_PAYLOAD_STRING_LIMIT });
}

function getRequestPathname(req: Request): string {
  const rawPath = req.path || req.originalUrl || req.url || "";
  const [pathname] = rawPath.split("?");
  return pathname || "/";
}

// G5-07: 中断请求的失败审计按 IP 采样，避免被用作审计文档放大。
const closeFailureAuditThrottle = new Map<string, number>();
const CLOSE_FAILURE_AUDIT_THROTTLE_MS = 10_000;

function shouldSampleCloseFailure(ip: string): boolean {
  const now = Date.now();
  const last = closeFailureAuditThrottle.get(ip);
  if (last && now - last < CLOSE_FAILURE_AUDIT_THROTTLE_MS) return false;
  closeFailureAuditThrottle.set(ip, now);
  if (closeFailureAuditThrottle.size > 10_000) closeFailureAuditThrottle.clear();
  return true;
}

export interface AuditLogQueryParams {
  page?: number;
  pageSize?: number;
  requestId?: string;
  module?: string;
  action?: string;
  userId?: string;
  username?: string;
  role?: string;
  result?: string;
  startDate?: string;
  endDate?: string;
  keyword?: string;
  method?: string;
  path?: string;
  ip?: string;
  targetId?: string;
  targetName?: string;
  statusCode?: number | string;
  minDurationMs?: number | string;
  maxDurationMs?: number | string;
  /** 时间排序：默认 `desc`（最新在前）。 */
  sort?: "desc" | "asc";
  /**
   * 否选：不要看哪些请求。逗号分隔，条目形如 `GET /api/x` 或 `/api/x`。
   * 最常用于排除探活/轮询与遥测上报本身的噪音，见 utils/pathExclusions.ts。
   */
  exclude?: string;
}

function safePageNumber(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.floor(parsed) : fallback;
}

function parseBoundedInteger(value: unknown, min: number, max: number): number | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return undefined;
  }

  const integer = Math.floor(parsed);
  if (integer < min || integer > max) {
    return undefined;
  }

  return integer;
}

function parseDateBoundary(value: string, boundary: "start" | "end"): Date | undefined {
  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const suffix = boundary === "start" ? "T00:00:00.000Z" : "T23:59:59.999Z";
    const date = new Date(`${trimmed}${suffix}`);
    return Number.isNaN(date.getTime()) ? undefined : date;
  }

  const date = new Date(trimmed);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function sanitizedText(value: unknown, maxLength: number, pattern: RegExp): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim().slice(0, maxLength);
  if (!trimmed || !pattern.test(trimmed)) {
    return undefined;
  }

  return trimmed;
}

function escapedContainsFilter(value: string): RegExp {
  return new RegExp(escapeRegex(value), "i");
}

function getDetailNumber(log: Record<string, any>, key: "durationMs" | "statusCode"): number | undefined {
  const value = log.detail?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function csvCell(value: unknown): string {
  if (value === undefined || value === null) {
    return "";
  }

  const raw =
    typeof value === "string" || typeof value === "number" || typeof value === "boolean"
      ? String(value)
      : JSON.stringify(value);
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

function mergeRecentDateFilter(createdAtFilter: unknown, since: Date): Record<string, Date> {
  const current =
    createdAtFilter && typeof createdAtFilter === "object" && !Array.isArray(createdAtFilter)
      ? (createdAtFilter as Record<string, Date>)
      : {};

  const merged: Record<string, Date> = { ...current };
  if (!merged.$gte || merged.$gte < since) {
    merged.$gte = since;
  }

  return merged;
}

export class AuditLogService {
  /**
   * 写入一条审计日志（fire-and-forget，不阻塞业务）
   */
  static async log(entry: AuditEntry): Promise<void> {
    // Use batch buffer for lower latency while preserving the real event timestamp.
    ensureAuditBatchFlush();
    auditBatchBuffer.push(entry.createdAt ? entry : { ...entry, createdAt: new Date() });
    if (auditBatchBuffer.length >= AUDIT_BATCH_MAX_SIZE) {
      flushAuditBatch().catch((err) => {
        logger.error("[AuditLog] 批量写入失败", err);
      });
    }
  }

  /**
   * 构建安全的静态过滤条件（不含任何用户可控字符串）
   */
  private static buildStaticFilter(params: {
    requestId?: string;
    module?: string;
    action?: string;
    userId?: string;
    username?: string;
    role?: string;
    result?: string;
    startDate?: string;
    endDate?: string;
    method?: string;
    path?: string;
    ip?: string;
    targetId?: string;
    targetName?: string;
    statusCode?: number | string;
    minDurationMs?: number | string;
    maxDurationMs?: number | string;
    exclude?: string;
  }): Record<string, any> {
    const filter: Record<string, any> = {};

    const requestId = sanitizedText(params.requestId, 80, /^[a-zA-Z0-9_-]+$/);
    if (requestId) {
      filter.requestId = requestId;
    }

    if (params.module && ALLOWED_AUDIT_MODULES.has(params.module as IAuditLog["module"])) {
      filter.module = params.module;
    }
    const action = sanitizedText(params.action, 100, /^[a-zA-Z0-9_.:/ -]+$/);
    if (action) {
      filter.action = escapedContainsFilter(action);
    }
    const userId = sanitizedText(params.userId, 80, /^[a-zA-Z0-9_-]+$/);
    if (userId) {
      filter.userId = userId;
    }
    const username = sanitizedText(params.username, 80, /^[a-zA-Z0-9\u4e00-\u9fff @._-]+$/);
    if (username) {
      filter.username = escapedContainsFilter(username);
    }
    const role = sanitizedText(params.role, 40, /^[a-zA-Z0-9_-]+$/);
    if (role) {
      filter.role = role;
    }
    if (params.result && ALLOWED_RESULTS.has(params.result)) {
      filter.result = params.result;
    }
    const method = typeof params.method === "string" ? params.method.trim().toUpperCase() : "";
    if (ALLOWED_METHODS.has(method)) {
      filter.method = method;
    }
    const path = sanitizedText(params.path, 200, /^[a-zA-Z0-9/?#&=._~:%+-]+$/);
    if (path) {
      filter.path = escapedContainsFilter(path);
    }
    const ip = sanitizedText(params.ip, 80, /^[a-zA-Z0-9:._-]+$/);
    if (ip) {
      filter.ip = escapedContainsFilter(ip);
    }
    const targetId = sanitizedText(params.targetId, 100, /^[a-zA-Z0-9_.:-]+$/);
    if (targetId) {
      filter.targetId = targetId;
    }
    const targetName = sanitizedText(params.targetName, 100, /^[a-zA-Z0-9\u4e00-\u9fff @._:-]+$/);
    if (targetName) {
      filter.targetName = escapedContainsFilter(targetName);
    }

    const statusCode = parseBoundedInteger(params.statusCode, 100, 599);
    if (statusCode !== undefined) {
      filter["detail.statusCode"] = statusCode;
    }
    const minDurationMs = parseBoundedInteger(params.minDurationMs, 0, 60 * 60 * 1000);
    const maxDurationMs = parseBoundedInteger(params.maxDurationMs, 0, 60 * 60 * 1000);
    const durationFilter: Record<string, number> = {};
    if (minDurationMs !== undefined) {
      durationFilter.$gte = minDurationMs;
    }
    if (maxDurationMs !== undefined) {
      durationFilter.$lte = maxDurationMs;
    }
    if (Object.keys(durationFilter).length > 0) {
      filter["detail.durationMs"] = durationFilter;
    }

    // 否选放在最后：它是「减法」，与上面所有「加法」条件正交（$nor 各自独立成立即可）。
    const exclusions = parsePathExclusions(params.exclude);
    if (exclusions.length > 0) {
      filter.$nor = buildAuditExclusionClauses(exclusions);
    }

    if (params.startDate || params.endDate) {
      const dateFilter: Record<string, Date> = {};
      if (params.startDate) {
        const d = parseDateBoundary(params.startDate, "start");
        if (d) dateFilter.$gte = d;
      }
      if (params.endDate) {
        const d = parseDateBoundary(params.endDate, "end");
        if (d) dateFilter.$lte = d;
      }
      if (Object.keys(dateFilter).length > 0) filter.createdAt = dateFilter;
    }

    return filter;
  }

  /**
   * 将 keyword 净化为纯字母数字（彻底切断污点链）
   */
  private static sanitizeKeyword(raw: unknown): string | null {
    if (typeof raw !== "string") return null;
    // 只保留字母、数字、空格、@、.、-、_，最长 100 字符
    const cleaned = raw.replace(/[^a-zA-Z0-9\u4e00-\u9fff @._-]/g, "").slice(0, 100);
    return cleaned.length > 0 ? cleaned : null;
  }

  /**
   * 分页查询审计日志
   */
  static async query(params: AuditLogQueryParams = {}) {
    const page = safePageNumber(params.page, 1);
    const pageSize = safePageNumber(params.pageSize, 20);

    // 静态过滤条件统一白名单校验；模糊匹配字段只使用转义后的 RegExp。
    const filter = AuditLogService.buildStaticFilter(params);

    // keyword 搜索：净化后构造 RegExp 对象
    const safeKeyword = AuditLogService.sanitizeKeyword(params.keyword);
    if (safeKeyword) {
      const re = new RegExp(escapeRegex(safeKeyword), "i");
      filter.$or = [
        { requestId: re },
        { username: re },
        { userId: re },
        { action: re },
        { targetId: re },
        { targetName: re },
        { ip: re },
        { path: re },
      ];
    }

    const safePage = Math.max(1, page);
    const safeSize = Math.min(MAX_PAGE_SIZE, Math.max(1, pageSize));
    const skip = (safePage - 1) * safeSize;

    const sortOrder = isAuditSortOrder(params.sort) ? params.sort : "desc";
    const [logs, total] = await Promise.all([
      AuditLogModel.find(filter)
        .sort({ createdAt: sortOrder === "asc" ? 1 : -1 })
        .skip(skip)
        .limit(safeSize)
        .lean(),
      AuditLogModel.countDocuments(filter),
    ]);

    return { logs, total, page: safePage, pageSize: safeSize, sort: sortOrder };
  }

  /**
   * 获取模块和操作类型的聚合统计
   */
  static async getStats(params: AuditLogQueryParams = {}) {
    const filter = AuditLogService.buildStaticFilter(params);
    const safeKeyword = AuditLogService.sanitizeKeyword(params.keyword);
    if (safeKeyword) {
      const re = new RegExp(escapeRegex(safeKeyword), "i");
      filter.$or = [
        { requestId: re },
        { username: re },
        { userId: re },
        { action: re },
        { targetId: re },
        { targetName: re },
        { ip: re },
        { path: re },
      ];
    }

    // 默认时间窗口：未指定日期范围时统计最近 7 天，避免全集合聚合
    if (!filter.createdAt) {
      filter.createdAt = { $gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) };
    }
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recentFilter = {
      ...filter,
      createdAt: mergeRecentDateFilter(filter.createdAt, since24h),
    };

    // 单次扫描：所有聚合统计通过一个 $facet 流水线完成
    const [facetResult] = await AuditLogModel.aggregate([
      { $match: filter },
      {
        $facet: {
          total: [{ $count: "count" }],
          byModule: [{ $group: { _id: "$module", count: { $sum: 1 } } }, { $sort: { count: -1 } }],
          byResult: [{ $group: { _id: "$result", count: { $sum: 1 } } }],
          topActions: [
            { $group: { _id: "$action", count: { $sum: 1 } } },
            { $sort: { count: -1 } },
            { $limit: 8 },
          ],
          topUsers: [
            { $group: { _id: "$username", userId: { $first: "$userId" }, count: { $sum: 1 } } },
            { $sort: { count: -1 } },
            { $limit: 8 },
          ],
          byMethod: [{ $group: { _id: "$method", count: { $sum: 1 } } }, { $sort: { count: -1 } }],
          byRole: [{ $group: { _id: "$role", count: { $sum: 1 } } }, { $sort: { count: -1 } }],
          topIps: [
            { $group: { _id: "$ip", count: { $sum: 1 } } },
            { $sort: { count: -1 } },
            { $limit: 8 },
          ],
          byStatusCode: [
            { $match: { "detail.statusCode": { $type: "number" } } },
            { $group: { _id: "$detail.statusCode", count: { $sum: 1 } } },
            { $sort: { _id: 1 } },
          ],
          durationStats: [
            { $match: { "detail.durationMs": { $type: "number" } } },
            {
              $group: {
                _id: null,
                averageDurationMs: { $avg: "$detail.durationMs" },
                maxDurationMs: { $max: "$detail.durationMs" },
              },
            },
          ],
          recentCount: [{ $match: recentFilter }, { $count: "count" }],
        },
      },
    ]);

    const total = facetResult.total[0]?.count ?? 0;
    const recentCount = facetResult.recentCount[0]?.count ?? 0;
    const byModule = facetResult.byModule;
    const byResult = facetResult.byResult;
    const topActions = facetResult.topActions;
    const topUsers = facetResult.topUsers;
    const byMethod = facetResult.byMethod;
    const byRole = facetResult.byRole;
    const topIps = facetResult.topIps;
    const byStatusCode = facetResult.byStatusCode;
    const durationStats = facetResult.durationStats;

    return {
      byModule: byModule.map((m: { _id: string; count: number }) => ({ module: m._id, count: m.count })),
      byResult: byResult.map((r: { _id: string; count: number }) => ({ result: r._id, count: r.count })),
      topActions: topActions.map((a: { _id: string; count: number }) => ({ action: a._id, count: a.count })),
      topUsers: topUsers.map((u: { _id: string; userId?: string; count: number }) => ({
        username: u._id || "unknown",
        userId: u.userId || "unknown",
        count: u.count,
      })),
      byMethod: byMethod
        .filter((m: { _id?: string; count: number }) => Boolean(m._id))
        .map((m: { _id: string; count: number }) => ({ method: m._id, count: m.count })),
      // 老版本/替身可能没有这两个 facet 字段：缺省按空数组，避免整个统计接口 500。
      byRole: (byRole || []).map((r: { _id?: string; count: number }) => ({
        role: r._id || "unknown",
        count: r.count,
      })),
      topIps: (topIps || [])
        .filter((item: { _id?: string; count: number }) => Boolean(item._id))
        .map((item: { _id: string; count: number }) => ({ ip: item._id, count: item.count })),
      byStatusCode: byStatusCode.map((s: { _id: number; count: number }) => ({ statusCode: s._id, count: s.count })),
      averageDurationMs: Math.round(durationStats[0]?.averageDurationMs || 0),
      maxDurationMs: durationStats[0]?.maxDurationMs || 0,
      last24h: recentCount,
      total,
    };
  }

  static getCapabilities() {
    return {
      // `modules` 保持字符串数组（旧调用方按值判断）；新增的都是「值 + 中文名」的展示层数据。
      modules: Array.from(ALLOWED_AUDIT_MODULES).sort(),
      moduleCatalog: AUDIT_MODULES.map((item) => ({
        value: item.value,
        label: item.label,
        group: item.group,
        groupLabel: AUDIT_MODULE_GROUP_LABELS[item.group],
        hint: item.hint,
      })),
      moduleGroups: AUDIT_MODULE_GROUP_ORDER.map((group) => ({
        value: group,
        label: AUDIT_MODULE_GROUP_LABELS[group],
      })),
      // 只列真正会出现在库里的角色；`anonymous` 仅用于展示文案，不进筛选器。
      roles: AUDIT_ROLE_FILTER_ORDER.filter((value) => Boolean(AUDIT_ROLE_LABELS[value])).map((value) => ({
        value,
        label: AUDIT_ROLE_LABELS[value],
      })),
      results: Array.from(ALLOWED_RESULTS),
      resultLabels: AUDIT_RESULT_LABELS,
      methods: Array.from(ALLOWED_METHODS),
      sortOptions: AUDIT_SORT_OPTIONS,
      maxPageSize: MAX_PAGE_SIZE,
      maxExportRows: MAX_EXPORT_ROWS,
      retentionDays: AUDIT_LOG_RETENTION_DAYS,
      payloadCaptureEnabled: AUDIT_LOG_CAPTURE_PAYLOADS,
      successPayloadCaptureEnabled: AUDIT_LOG_CAPTURE_SUCCESS_PAYLOADS,
    };
  }

  static async exportCsv(params: AuditLogQueryParams = {}) {
    const filter = AuditLogService.buildStaticFilter(params);
    const safeKeyword = AuditLogService.sanitizeKeyword(params.keyword);
    if (safeKeyword) {
      const re = new RegExp(escapeRegex(safeKeyword), "i");
      filter.$or = [
        { requestId: re },
        { username: re },
        { userId: re },
        { action: re },
        { targetId: re },
        { targetName: re },
        { ip: re },
        { path: re },
      ];
    }

    const logs = await AuditLogModel.find(filter).sort({ createdAt: -1 }).limit(MAX_EXPORT_ROWS).lean();
    const headers = [
      "createdAt",
      "result",
      "module",
      "action",
      "username",
      "userId",
      "role",
      "method",
      "path",
      "statusCode",
      "durationMs",
      "ip",
      "requestId",
      "targetId",
      "targetName",
      "errorMessage",
      "userAgent",
      "detail",
    ];

    const rows = logs.map((log: Record<string, any>) =>
      [
        log.createdAt instanceof Date ? log.createdAt.toISOString() : log.createdAt,
        log.result,
        log.module,
        log.action,
        log.username,
        log.userId,
        log.role,
        log.method,
        log.path,
        getDetailNumber(log, "statusCode"),
        getDetailNumber(log, "durationMs"),
        log.ip,
        log.requestId,
        log.targetId,
        log.targetName,
        log.errorMessage,
        log.userAgent,
        log.detail,
      ]
        .map(csvCell)
        .join(","),
    );

    return {
      csv: [headers.join(","), ...rows].join("\n"),
      count: logs.length,
      maxRows: MAX_EXPORT_ROWS,
      filename: `audit-logs-${new Date().toISOString().slice(0, 10)}.csv`,
    };
  }

  /**
   * 全局审计中间件：自动拦截所有请求，覆盖所有事件
   */
  static globalAuditMiddleware() {
    return (req: Request, res: Response, next: NextFunction) => {
      if (!isAuditLogRuntimeEnabled()) {
        return next();
      }

      if ((req as any).__globalAuditAttached) {
        return next();
      }
      (req as any).__globalAuditAttached = true;

      const pathname = getRequestPathname(req);

      // 过滤掉静态文件、Swagger UI 等非 API 请求
      if (!isBackendApiPath(pathname)) {
        return next();
      }

      const startTime = Date.now();
      let audited = false;

      const originalJson = res.json.bind(res);
      const originalSend = res.send.bind(res);

      const writeAudit = (result: "success" | "failure", errorMessage?: string, resBody?: any) => {
        if (audited) return;
        audited = true;

        if (AUDIT_LOG_DEDUP_ROUTE_LOGS && (req as any).__routeAuditEnabled) {
          return;
        }

        const user = (req as any).user;
        const durationMs = Date.now() - startTime;

        const safeModule = inferAuditModuleFromPath(pathname);
        const actionStr = `${req.method.toLowerCase()} ${pathname}`;

        const capturePayload = shouldCapturePayload(result);

        const entry: AuditEntry = {
          requestId: (req as any).requestId,
          userId: user?.id || user?._id || "unknown",
          username: user?.username || user?.name || "unknown",
          role: user?.role || "unknown",
          action: actionStr.substring(0, 100),
          module: safeModule,
          result,
          errorMessage: errorMessage ? String(errorMessage).substring(0, 500) : undefined,
          detail: {
            durationMs,
            statusCode: res.statusCode,
            // G5-07: query 走与 body 相同的脱敏 + 长度上限，避免 URL 里的 token/code/口令明文落盘。
            query: Object.keys(req.query).length ? sanitizePayload(req.query) : undefined,
            reqBody: capturePayload && Object.keys(req.body || {}).length ? sanitizePayload(req.body) : undefined,
            resBody: capturePayload && resBody !== undefined ? sanitizePayload(resBody) : undefined,
          },
          ip: req.ip || req.socket.remoteAddress || "unknown",
          userAgent: req.headers["user-agent"],
          path: (req.originalUrl || req.path || "").substring(0, AUDIT_PAYLOAD_STRING_LIMIT),
          method: req.method,
        };

        AuditLogService.log(entry).catch((err) => {
          logger.error("[GlobalAudit] 写入全局审计日志失败", err);
        });
      };

      res.json = (body: any) => {
        const statusCode = res.statusCode;
        if (statusCode >= 200 && statusCode < 400) {
          writeAudit("success", undefined, body);
        } else {
          writeAudit("failure", body?.error || body?.message || "Request failed", body);
        }
        return originalJson(body);
      };

      res.send = (body: any) => {
        const statusCode = res.statusCode;
        if (statusCode >= 200 && statusCode < 400) {
          writeAudit("success", undefined, body);
        } else {
          writeAudit("failure", typeof body === "string" ? body : "Request failed", body);
        }
        return originalSend(body);
      };

      // 捕获请求异常终止（G5-07: 按 IP 采样，防放大器）
      res.on("close", () => {
        if (!res.writableEnded && shouldSampleCloseFailure(req.ip || req.socket.remoteAddress || "unknown")) {
          writeAudit("failure", "Connection closed prematurely");
        }
      });

      next();
    };
  }
}

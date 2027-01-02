import { LOG_RETENTION_REGISTRY } from "../../config/logRetentionPolicy";
import { AuditLogModel } from "../../models/auditLogModel";
import { ClientTelemetryEventModel } from "../../models/clientTelemetryModel";
import {
  EcoEnchantsAuditLogModel,
  EcoEnchantsOpsAuditLogModel,
  EcoEnchantsRiskEventModel,
  EcoEnchantsTelemetryEventModel,
  EcoEnchantsWebhookEventModel,
} from "../../models/ecoEnchantsModel";
import { ForensicAuditLogModel } from "../../models/forensicAuditModel";
import { IpqsLookupLogModel } from "../../models/ipqsLookupLogModel";
import { LegalHoldModel, type LegalHoldScope } from "../../models/legalHoldModel";
import { AdminActionAudit } from "../../models/lumen/AdminActionAudit";
import { CrashReport } from "../../models/lumen/CrashReport";
import { LifecycleEvent } from "../../models/lumen/LifecycleEvent";
import { TelemetryUpload } from "../../models/lumen/TelemetryUpload";
import { SecurityEvent } from "../../models/securityEventModel";
import { TamperEventModel } from "../../models/tamperEventModel";
import { sanitizeAuditPayload } from "../../utils/auditRedaction";
import { mongoose } from "../infra/mongoService";
import { WebhookEventModel } from "../integrations/webhookEventService";
import { listLegalHoldSnapshotProviders } from "../legal/legalHoldSnapshotRegistry";
import { getTraceModel } from "../turnstile/models";
import { getAuditFallbackStatus, type AuditFallbackStatus } from "./auditLogService";
import { verifyForensicAuditChain } from "./forensicAuditService";

/**
 * 审计与遥测聚合观测中心服务（Phase 4）。
 *
 * 为后台大屏（`/admin/audit-hub`）提供四类核心能力：
 * 1. `getAuditHubOverview`：全站审计/安全/客户端遥测/崩溃/Webhook/验证链路的聚合 KPI、同比上一周期差值、分桶趋势、兜底队列与保留策略快照；
 * 2. `compareAuditWindows`：任意两个时间窗（A vs B）的逐项对比及模块增量 Top 排行；
 * 3. `drilldownByRequestId`：按 `requestId` / `traceId` 跨系统下钻串联；
 * 4. `buildSubjectTimeline`：按 `user` / `ip` / `fingerprint` 聚合安全、审计、取证（仅 superadmin）与法律保留时间线。
 */

const MIN_WINDOW_HOURS = 1;
const MAX_WINDOW_HOURS = 24 * 90;
const MAX_TIMELINE_LIMIT = 200;

export interface WindowMetrics {
  auditTotal: number;
  auditFailures: number;
  auditSuccessRate: number;
  auditAvgDurationMs: number;
  auditMaxDurationMs: number;
  forensicTotal: number | null;
  ecoenchantsAuditTotal: number;
  ecoenchantsOpsTotal: number;
  lumenAdminActionsTotal: number;
  securityEventsTotal: number;
  tamperEventsTotal: number;
  ecoenchantsRiskTotal: number;
  clientTelemetryTotal: number;
  clientTelemetryErrors: number;
  lumenCrashTotal: number;
  lumenLifecycleTotal: number;
  lumenTelemetryUploadsTotal: number;
  ecoenchantsTelemetryTotal: number;
  webhookTotal: number;
  ecoenchantsWebhookTotal: number;
  shcTracesTotal: number;
  shcTracesFailed: number;
  byModule: Array<{ key: string; count: number }>;
  byTelemetryKind: Array<{ key: string; count: number }>;
  byTelemetryLevel: Array<{ key: string; count: number }>;
}

export interface MetricDelta {
  key: string;
  label: string;
  group: "audit" | "security" | "telemetry" | "integration";
  current: number;
  previous: number;
  delta: number;
  deltaPercent: number | null;
}

export interface TrendBucket {
  bucketStart: string;
  label: string;
  auditTotal: number;
  auditFailures: number;
  securityTotal: number;
  telemetryErrors: number;
}

export interface HubTimelineEvent {
  source: string;
  category: "audit" | "forensic" | "security" | "telemetry" | "verification" | "hold" | "integration";
  id: string;
  title: string;
  level?: string;
  actor?: string;
  ip?: string;
  requestId?: string;
  createdAt: string;
  detail?: Record<string, unknown>;
}

function mongoReady(): boolean {
  return mongoose.connection.readyState === 1;
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number" && Number.isFinite(value)) return new Date(value).toISOString();
  if (typeof value === "string") {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return new Date(0).toISOString();
}

function clampWindowHours(raw: unknown, fallback = 24): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(MAX_WINDOW_HOURS, Math.max(MIN_WINDOW_HOURS, Math.floor(num)));
}

function clampLimit(raw: unknown, fallback = 100): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(MAX_TIMELINE_LIMIT, Math.max(1, Math.floor(num)));
}

function parseDate(raw: unknown, boundary: "start" | "end"): Date | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const suffix = boundary === "start" ? "T00:00:00.000Z" : "T23:59:59.999Z";
    const date = new Date(`${trimmed}${suffix}`);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const date = new Date(trimmed);
  return Number.isNaN(date.getTime()) ? null : date;
}

function safeCount(
  errors: Record<string, string>,
  key: string,
  fn: () => Promise<number>,
): Promise<number> {
  return fn().catch((error) => {
    errors[key] = error instanceof Error ? error.message : String(error);
    return 0;
  });
}

async function safeList<T>(
  errors: Record<string, string>,
  key: string,
  fn: () => Promise<T[]>,
): Promise<T[]> {
  try {
    return await fn();
  } catch (error) {
    errors[key] = error instanceof Error ? error.message : String(error);
    return [];
  }
}

export function computeMetricDelta(
  key: string,
  label: string,
  group: MetricDelta["group"],
  current: number,
  previous: number,
): MetricDelta {
  const delta = current - previous;
  const deltaPercent = previous === 0 ? (current === 0 ? 0 : null) : Math.round((delta / previous) * 1000) / 10;
  return { key, label, group, current, previous, delta, deltaPercent };
}

async function collectWindowMetrics(
  start: Date,
  end: Date,
  includeForensic: boolean,
  errors: Record<string, string>,
): Promise<WindowMetrics> {
  const dateFilter = { $gte: start, $lte: end };
  const epochFilter = { $gte: start.getTime(), $lte: end.getTime() };
  const shcModel = getTraceModel();

  const [
    auditAgg,
    forensicTotal,
    ecoenchantsAuditTotal,
    ecoenchantsOpsTotal,
    lumenAdminActionsTotal,
    securityEventsTotal,
    tamperEventsTotal,
    ecoenchantsRiskTotal,
    clientTelemetryAgg,
    lumenCrashTotal,
    lumenLifecycleTotal,
    lumenTelemetryUploadsTotal,
    ecoenchantsTelemetryTotal,
    webhookTotal,
    ecoenchantsWebhookTotal,
    shcTracesTotal,
    shcTracesFailed,
  ] = await Promise.all([
    AuditLogModel.aggregate([
      { $match: { createdAt: dateFilter } },
      {
        $facet: {
          total: [{ $count: "count" }],
          failures: [{ $match: { result: "failure" } }, { $count: "count" }],
          durations: [
            { $match: { "detail.durationMs": { $type: "number" } } },
            {
              $group: {
                _id: null,
                avg: { $avg: "$detail.durationMs" },
                max: { $max: "$detail.durationMs" },
              },
            },
          ],
          byModule: [
            { $group: { _id: "$module", count: { $sum: 1 } } },
            { $sort: { count: -1 } },
            { $limit: 12 },
          ],
        },
      },
    ]).catch((err) => {
      errors.audit_logs = err instanceof Error ? err.message : String(err);
      return [{}];
    }),
    includeForensic
      ? safeCount(errors, "forensic_audit_logs", () => ForensicAuditLogModel.countDocuments({ createdAt: dateFilter }))
      : Promise.resolve(-1),
    safeCount(errors, "ecoenchants_audit_logs", () => EcoEnchantsAuditLogModel.countDocuments({ createdAt: dateFilter })),
    safeCount(errors, "ecoenchants_ops_audit_logs", () => EcoEnchantsOpsAuditLogModel.countDocuments({ createdAt: dateFilter })),
    safeCount(errors, "lumen_admin_actions", () => AdminActionAudit.countDocuments({ recordedAt: epochFilter })),
    safeCount(errors, "securityevents", () => SecurityEvent.countDocuments({ createdAt: dateFilter })),
    safeCount(errors, "tamper_events", () => TamperEventModel.countDocuments({ timestamp: dateFilter })),
    safeCount(errors, "ecoenchants_risk_events", () => EcoEnchantsRiskEventModel.countDocuments({ createdAt: dateFilter })),
    ClientTelemetryEventModel.aggregate([
      { $match: { receivedAt: dateFilter } },
      {
        $facet: {
          total: [{ $count: "count" }],
          errors: [{ $match: { level: "error" } }, { $count: "count" }],
          byKind: [
            { $group: { _id: "$kind", count: { $sum: 1 } } },
            { $sort: { count: -1 } },
            { $limit: 12 },
          ],
          byLevel: [
            { $group: { _id: "$level", count: { $sum: 1 } } },
            { $sort: { count: -1 } },
          ],
        },
      },
    ]).catch((err) => {
      errors.client_telemetry_events = err instanceof Error ? err.message : String(err);
      return [{}];
    }),
    safeCount(errors, "lumen_crash_reports", () => CrashReport.countDocuments({ receivedAt: epochFilter })),
    safeCount(errors, "lumen_lifecycle_events", () => LifecycleEvent.countDocuments({ receivedAt: epochFilter })),
    safeCount(errors, "lumen_telemetry_uploads", () => TelemetryUpload.countDocuments({ receivedAt: epochFilter })),
    safeCount(errors, "ecoenchants_telemetry_events", () => EcoEnchantsTelemetryEventModel.countDocuments({ receivedAt: dateFilter })),
    safeCount(errors, "webhook_events", () => WebhookEventModel.countDocuments({ receivedAt: dateFilter })),
    safeCount(errors, "ecoenchants_webhook_events", () => EcoEnchantsWebhookEventModel.countDocuments({ receivedAt: dateFilter })),
    safeCount(errors, "shc_traces", () => shcModel.countDocuments({ time: dateFilter })),
    safeCount(errors, "shc_traces_failed", () => shcModel.countDocuments({ time: dateFilter, success: false })),
  ]);

  const auditFacet = (auditAgg[0] ?? {}) as Record<string, any[]>;
  const auditTotal = auditFacet.total?.[0]?.count ?? 0;
  const auditFailures = auditFacet.failures?.[0]?.count ?? 0;
  const auditAvgDurationMs = Math.round(auditFacet.durations?.[0]?.avg ?? 0);
  const auditMaxDurationMs = Math.round(auditFacet.durations?.[0]?.max ?? 0);
  const byModule = (auditFacet.byModule ?? []).map((row: any) => ({
    key: String(row._id ?? "other"),
    count: Number(row.count ?? 0),
  }));

  const telFacet = (clientTelemetryAgg[0] ?? {}) as Record<string, any[]>;
  const clientTelemetryTotal = telFacet.total?.[0]?.count ?? 0;
  const clientTelemetryErrors = telFacet.errors?.[0]?.count ?? 0;
  const byTelemetryKind = (telFacet.byKind ?? []).map((row: any) => ({
    key: String(row._id ?? "console"),
    count: Number(row.count ?? 0),
  }));
  const byTelemetryLevel = (telFacet.byLevel ?? []).map((row: any) => ({
    key: String(row._id ?? "info"),
    count: Number(row.count ?? 0),
  }));

  return {
    auditTotal,
    auditFailures,
    auditSuccessRate: auditTotal > 0 ? Math.round(((auditTotal - auditFailures) / auditTotal) * 1000) / 10 : 100,
    auditAvgDurationMs,
    auditMaxDurationMs,
    forensicTotal: includeForensic ? Math.max(0, forensicTotal) : null,
    ecoenchantsAuditTotal,
    ecoenchantsOpsTotal,
    lumenAdminActionsTotal,
    securityEventsTotal,
    tamperEventsTotal,
    ecoenchantsRiskTotal,
    clientTelemetryTotal,
    clientTelemetryErrors,
    lumenCrashTotal,
    lumenLifecycleTotal,
    lumenTelemetryUploadsTotal,
    ecoenchantsTelemetryTotal,
    webhookTotal,
    ecoenchantsWebhookTotal,
    shcTracesTotal,
    shcTracesFailed,
    byModule,
    byTelemetryKind,
    byTelemetryLevel,
  };
}

function buildComparisonDeltas(current: WindowMetrics, previous: WindowMetrics): MetricDelta[] {
  const rows: MetricDelta[] = [
    computeMetricDelta("auditTotal", "操作审计总请求", "audit", current.auditTotal, previous.auditTotal),
    computeMetricDelta("auditFailures", "操作审计失败", "audit", current.auditFailures, previous.auditFailures),
    computeMetricDelta("ecoenchantsAuditTotal", "EcoEnchants 审计", "audit", current.ecoenchantsAuditTotal, previous.ecoenchantsAuditTotal),
    computeMetricDelta("ecoenchantsOpsTotal", "EcoEnchants 运维链", "audit", current.ecoenchantsOpsTotal, previous.ecoenchantsOpsTotal),
    computeMetricDelta("lumenAdminActionsTotal", "Lumen 管理动作", "audit", current.lumenAdminActionsTotal, previous.lumenAdminActionsTotal),
    computeMetricDelta("securityEventsTotal", "安全风控事件", "security", current.securityEventsTotal, previous.securityEventsTotal),
    computeMetricDelta("tamperEventsTotal", "防篡改事件", "security", current.tamperEventsTotal, previous.tamperEventsTotal),
    computeMetricDelta("ecoenchantsRiskTotal", "EcoEnchants 风险", "security", current.ecoenchantsRiskTotal, previous.ecoenchantsRiskTotal),
    computeMetricDelta("shcTracesFailed", "人机验证失败", "security", current.shcTracesFailed, previous.shcTracesFailed),
    computeMetricDelta("clientTelemetryTotal", "客户端遥测事件", "telemetry", current.clientTelemetryTotal, previous.clientTelemetryTotal),
    computeMetricDelta("clientTelemetryErrors", "客户端遥测错误", "telemetry", current.clientTelemetryErrors, previous.clientTelemetryErrors),
    computeMetricDelta("lumenCrashTotal", "Lumen 崩溃报告", "telemetry", current.lumenCrashTotal, previous.lumenCrashTotal),
    computeMetricDelta("lumenLifecycleTotal", "Lumen 生命周期", "telemetry", current.lumenLifecycleTotal, previous.lumenLifecycleTotal),
    computeMetricDelta("lumenTelemetryUploadsTotal", "Lumen 遥测上传", "telemetry", current.lumenTelemetryUploadsTotal, previous.lumenTelemetryUploadsTotal),
    computeMetricDelta("ecoenchantsTelemetryTotal", "EcoEnchants 遥测", "telemetry", current.ecoenchantsTelemetryTotal, previous.ecoenchantsTelemetryTotal),
    computeMetricDelta("webhookTotal", "Webhook 事件", "integration", current.webhookTotal, previous.webhookTotal),
    computeMetricDelta("ecoenchantsWebhookTotal", "EcoEnchants Webhook", "integration", current.ecoenchantsWebhookTotal, previous.ecoenchantsWebhookTotal),
    computeMetricDelta("shcTracesTotal", "人机验证总追踪", "integration", current.shcTracesTotal, previous.shcTracesTotal),
  ];
  if (current.forensicTotal !== null && previous.forensicTotal !== null) {
    rows.splice(2, 0, computeMetricDelta("forensicTotal", "取证审计事件", "audit", current.forensicTotal, previous.forensicTotal));
  }
  return rows;
}

async function collectTrendSeries(
  start: Date,
  end: Date,
  bucketsCount: number,
  errors: Record<string, string>,
): Promise<TrendBucket[]> {
  const spanMs = Math.max(60_000, end.getTime() - start.getTime());
  const bucketMs = Math.max(60_000, Math.ceil(spanMs / bucketsCount));
  const buckets: TrendBucket[] = [];
  for (let i = 0; i < bucketsCount; i += 1) {
    const bucketStart = new Date(start.getTime() + i * bucketMs);
    const label = spanMs <= 48 * 3600_000
      ? bucketStart.toISOString().slice(11, 16)
      : bucketStart.toISOString().slice(5, 10);
    buckets.push({
      bucketStart: bucketStart.toISOString(),
      label,
      auditTotal: 0,
      auditFailures: 0,
      securityTotal: 0,
      telemetryErrors: 0,
    });
  }

  const bucketExpr = (field: string) => ({
    $floor: { $divide: [{ $subtract: [{ $toLong: `$${field}` }, start.getTime()] }, bucketMs] },
  });

  const [auditBuckets, securityBuckets, telemetryBuckets] = await Promise.all([
    AuditLogModel.aggregate([
      { $match: { createdAt: { $gte: start, $lte: end } } },
      {
        $group: {
          _id: bucketExpr("createdAt"),
          total: { $sum: 1 },
          failures: { $sum: { $cond: [{ $eq: ["$result", "failure"] }, 1, 0] } },
        },
      },
    ]).catch((err) => {
      errors.trend_audit = err instanceof Error ? err.message : String(err);
      return [];
    }),
    SecurityEvent.aggregate([
      { $match: { createdAt: { $gte: start, $lte: end } } },
      { $group: { _id: bucketExpr("createdAt"), total: { $sum: 1 } } },
    ]).catch((err) => {
      errors.trend_security = err instanceof Error ? err.message : String(err);
      return [];
    }),
    ClientTelemetryEventModel.aggregate([
      { $match: { receivedAt: { $gte: start, $lte: end }, level: "error" } },
      { $group: { _id: bucketExpr("receivedAt"), total: { $sum: 1 } } },
    ]).catch((err) => {
      errors.trend_telemetry = err instanceof Error ? err.message : String(err);
      return [];
    }),
  ]);

  for (const row of auditBuckets as Array<{ _id: number; total: number; failures: number }>) {
    const idx = Math.floor(row._id);
    if (idx >= 0 && idx < buckets.length) {
      buckets[idx].auditTotal += row.total;
      buckets[idx].auditFailures += row.failures;
    }
  }
  for (const row of securityBuckets as Array<{ _id: number; total: number }>) {
    const idx = Math.floor(row._id);
    if (idx >= 0 && idx < buckets.length) {
      buckets[idx].securityTotal += row.total;
    }
  }
  for (const row of telemetryBuckets as Array<{ _id: number; total: number }>) {
    const idx = Math.floor(row._id);
    if (idx >= 0 && idx < buckets.length) {
      buckets[idx].telemetryErrors += row.total;
    }
  }

  return buckets;
}

export async function getAuditHubOverview(options: {
  windowHours?: number;
  includeForensic?: boolean;
}) {
  const windowHours = clampWindowHours(options.windowHours, 24);
  const includeForensic = Boolean(options.includeForensic);
  const now = new Date();
  const currentStart = new Date(now.getTime() - windowHours * 3600_000);
  const prevStart = new Date(currentStart.getTime() - windowHours * 3600_000);
  const prevEnd = new Date(currentStart.getTime() - 1);
  const errors: Record<string, string> = {};

  const fallback: AuditFallbackStatus = await getAuditFallbackStatus().catch(() => ({
    exists: false,
    filePath: "data/audit-fallback.jsonl",
    sizeBytes: 0,
    pendingLines: 0,
    oldestFallbackAt: null,
  }));

  if (!mongoReady()) {
    return {
      dbReady: false,
      windowHours,
      currentRange: { start: currentStart.toISOString(), end: now.toISOString() },
      previousRange: { start: prevStart.toISOString(), end: prevEnd.toISOString() },
      current: null,
      previous: null,
      deltas: [],
      trend: [],
      activeLegalHolds: 0,
      forensicChain: null,
      fallback,
      retentionRegistry: LOG_RETENTION_REGISTRY,
      snapshotProviders: listLegalHoldSnapshotProviders(),
      sourceErrors: { mongo: "database unavailable" },
    };
  }

  const bucketCount = windowHours <= 48 ? 12 : windowHours <= 168 ? 14 : 15;
  const [current, previous, trend, activeLegalHolds, forensicChain] = await Promise.all([
    collectWindowMetrics(currentStart, now, includeForensic, errors),
    collectWindowMetrics(prevStart, prevEnd, includeForensic, errors),
    collectTrendSeries(currentStart, now, bucketCount, errors),
    safeCount(errors, "legal_holds", () => LegalHoldModel.countDocuments({ releasedAt: null })),
    includeForensic
      ? verifyForensicAuditChain({ limit: 2000 }).catch((err) => {
          errors.forensic_chain = err instanceof Error ? err.message : String(err);
          return null;
        })
      : Promise.resolve(null),
  ]);

  return {
    dbReady: true,
    windowHours,
    currentRange: { start: currentStart.toISOString(), end: now.toISOString() },
    previousRange: { start: prevStart.toISOString(), end: prevEnd.toISOString() },
    current,
    previous,
    deltas: buildComparisonDeltas(current, previous),
    trend,
    activeLegalHolds,
    forensicChain,
    fallback,
    retentionRegistry: LOG_RETENTION_REGISTRY,
    snapshotProviders: listLegalHoldSnapshotProviders(),
    sourceErrors: errors,
  };
}

export async function compareAuditWindows(params: {
  aStart?: string;
  aEnd?: string;
  bStart?: string;
  bEnd?: string;
  includeForensic?: boolean;
}) {
  const now = new Date();
  const aEnd = parseDate(params.aEnd, "end") ?? now;
  const aStart = parseDate(params.aStart, "start") ?? new Date(aEnd.getTime() - 24 * 3600_000);
  const spanMs = Math.max(60_000, aEnd.getTime() - aStart.getTime());
  const bEnd = parseDate(params.bEnd, "end") ?? new Date(aStart.getTime() - 1);
  const bStart = parseDate(params.bStart, "start") ?? new Date(bEnd.getTime() - spanMs);
  const includeForensic = Boolean(params.includeForensic);
  const errors: Record<string, string> = {};

  if (!mongoReady()) {
    return {
      dbReady: false,
      rangeA: { start: aStart.toISOString(), end: aEnd.toISOString() },
      rangeB: { start: bStart.toISOString(), end: bEnd.toISOString() },
      metricsA: null,
      metricsB: null,
      deltas: [],
      moduleDiff: [],
      sourceErrors: { mongo: "database unavailable" },
    };
  }

  const [metricsA, metricsB] = await Promise.all([
    collectWindowMetrics(aStart, aEnd, includeForensic, errors),
    collectWindowMetrics(bStart, bEnd, includeForensic, errors),
  ]);

  const moduleKeys = new Set([
    ...metricsA.byModule.map((m) => m.key),
    ...metricsB.byModule.map((m) => m.key),
  ]);
  const mapA = new Map(metricsA.byModule.map((m) => [m.key, m.count]));
  const mapB = new Map(metricsB.byModule.map((m) => [m.key, m.count]));
  const moduleDiff = Array.from(moduleKeys)
    .map((key) => {
      const a = mapA.get(key) ?? 0;
      const b = mapB.get(key) ?? 0;
      return {
        module: key,
        countA: a,
        countB: b,
        delta: a - b,
        deltaPercent: b === 0 ? (a === 0 ? 0 : null) : Math.round(((a - b) / b) * 1000) / 10,
      };
    })
    .sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));

  return {
    dbReady: true,
    rangeA: { start: aStart.toISOString(), end: aEnd.toISOString() },
    rangeB: { start: bStart.toISOString(), end: bEnd.toISOString() },
    metricsA,
    metricsB,
    deltas: buildComparisonDeltas(metricsA, metricsB),
    moduleDiff,
    sourceErrors: errors,
  };
}

export async function drilldownByRequestId(
  rawRequestId: string,
  options: { limit?: number } = {},
) {
  const requestId = String(rawRequestId || "").trim().slice(0, 128);
  const limit = clampLimit(options.limit, 100);
  const sourceErrors: Record<string, string> = {};

  if (!requestId || !/^[A-Za-z0-9._~:-]+$/.test(requestId)) {
    return { requestId, events: [], sourceCounts: {}, sourceErrors: { requestId: "invalid requestId" } };
  }
  if (!mongoReady()) {
    return { requestId, events: [], sourceCounts: {}, sourceErrors: { mongo: "database unavailable" } };
  }

  const shcModel = getTraceModel();
  const [auditRows, ecoAuditRows, ecoOpsRows, telemetryRows, ecoTelRows, shcRows, ipqsRows] = await Promise.all([
    safeList(sourceErrors, "audit_logs", () =>
      AuditLogModel.find({ requestId: { $eq: requestId } }).sort({ createdAt: 1 }).limit(limit).lean(),
    ),
    safeList(sourceErrors, "ecoenchants_audit_logs", () =>
      EcoEnchantsAuditLogModel.find({ requestId: { $eq: requestId } }).sort({ createdAt: 1 }).limit(limit).lean(),
    ),
    safeList(sourceErrors, "ecoenchants_ops_audit_logs", () =>
      EcoEnchantsOpsAuditLogModel.find({ requestId: { $eq: requestId } }).sort({ createdAt: 1 }).limit(limit).lean(),
    ),
    safeList(sourceErrors, "client_telemetry_events", () =>
      ClientTelemetryEventModel.find({ traceId: { $eq: requestId } }).sort({ receivedAt: 1 }).limit(limit).lean(),
    ),
    safeList(sourceErrors, "ecoenchants_telemetry_events", () =>
      EcoEnchantsTelemetryEventModel.find({ requestId: { $eq: requestId } }).sort({ receivedAt: 1 }).limit(limit).lean(),
    ),
    safeList(sourceErrors, "shc_traces", () =>
      shcModel.find({ $or: [{ requestTraceId: requestId }, { traceId: requestId }] }).sort({ time: 1 }).limit(limit).lean(),
    ),
    safeList(sourceErrors, "ipqs_lookup_logs", () =>
      IpqsLookupLogModel.find({ requestId: { $eq: requestId } }).sort({ createdAt: 1 }).limit(limit).lean(),
    ),
  ]);

  const events: HubTimelineEvent[] = [
    ...auditRows.map((row: any) => ({
      source: "audit_logs",
      category: "audit" as const,
      id: String(row._id ?? ""),
      title: String(row.action ?? ""),
      level: row.result === "failure" ? "error" : "info",
      actor: String(row.username ?? row.userId ?? "unknown"),
      ip: row.ip ? String(row.ip) : undefined,
      requestId: row.requestId ? String(row.requestId) : undefined,
      createdAt: toIso(row.createdAt),
      detail: {
        module: row.module,
        method: row.method,
        path: row.path,
        statusCode: row.detail?.statusCode,
        durationMs: row.detail?.durationMs,
        errorMessage: row.errorMessage,
      },
    })),
    ...ecoAuditRows.map((row: any) => ({
      source: "ecoenchants_audit_logs",
      category: "audit" as const,
      id: String(row.auditId ?? row._id ?? ""),
      title: String(row.action ?? ""),
      level: row.result === "failure" ? "error" : "info",
      actor: String(row.actorId ?? "unknown"),
      ip: row.ip ? String(row.ip) : undefined,
      requestId,
      createdAt: toIso(row.createdAt),
      detail: { actorType: row.actorType, targetType: row.targetType, targetId: row.targetId },
    })),
    ...ecoOpsRows.map((row: any) => ({
      source: "ecoenchants_ops_audit_logs",
      category: "audit" as const,
      id: String(row.auditId ?? row._id ?? ""),
      title: String(row.action ?? ""),
      level: row.decision === "denied" || row.result === "failure" ? "warn" : "info",
      actor: String(row.actorId ?? "unknown"),
      requestId,
      createdAt: toIso(row.createdAt),
      detail: { decision: row.decision, seq: row.seq, instanceId: row.instanceId, jobId: row.jobId },
    })),
    ...telemetryRows.map((row: any) => ({
      source: "client_telemetry_events",
      category: "telemetry" as const,
      id: String(row.eventId ?? row._id ?? ""),
      title: `[${String(row.kind ?? "console")}] ${String(row.message ?? "").slice(0, 120)}`,
      level: row.level ? String(row.level) : "info",
      requestId: row.traceId ? String(row.traceId) : undefined,
      createdAt: toIso(row.receivedAt),
      detail: { path: row.path, source: row.source, count: row.count, outcome: row.outcome },
    })),
    ...ecoTelRows.map((row: any) => ({
      source: "ecoenchants_telemetry_events",
      category: "telemetry" as const,
      id: String(row.telemetryEventId ?? row._id ?? ""),
      title: String(row.category ?? "telemetry"),
      level: "info",
      requestId,
      createdAt: toIso(row.receivedAt),
      detail: { productId: row.productId, activationId: row.activationId },
    })),
    ...shcRows.map((row: any) => ({
      source: "shc_traces",
      category: "verification" as const,
      id: String(row.traceId ?? row._id ?? ""),
      title: `人机验证 ${row.success ? "通过" : "失败"}${row.reason ? `: ${row.reason}` : ""}`,
      level: row.success ? "info" : "warn",
      ip: row.ip ? String(row.ip) : undefined,
      requestId: row.requestTraceId ? String(row.requestTraceId) : undefined,
      createdAt: toIso(row.time),
      detail: { score: row.score, riskLevel: row.riskLevel, riskScore: row.riskScore, errorCode: row.errorCode },
    })),
    ...ipqsRows.map((row: any) => ({
      source: "ipqs_lookup_logs",
      category: "integration" as const,
      id: String(row._id ?? ""),
      title: `IP 风险查询: ${String(row.decision ?? "unknown")}`,
      level: row.success ? "info" : "warn",
      ip: row.ipAddress ? String(row.ipAddress) : undefined,
      requestId,
      createdAt: toIso(row.createdAt),
      detail: { fraudScore: row.fraudScore, reason: row.reason, vpn: row.vpn, proxy: row.proxy },
    })),
  ].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));

  const sourceCounts = {
    audit_logs: auditRows.length,
    ecoenchants_audit_logs: ecoAuditRows.length,
    ecoenchants_ops_audit_logs: ecoOpsRows.length,
    client_telemetry_events: telemetryRows.length,
    ecoenchants_telemetry_events: ecoTelRows.length,
    shc_traces: shcRows.length,
    ipqs_lookup_logs: ipqsRows.length,
  };

  return { requestId, events, sourceCounts, sourceErrors };
}

export async function buildSubjectTimeline(params: {
  scope: LegalHoldScope;
  value: string;
  startDate?: string;
  endDate?: string;
  includeForensic?: boolean;
  limit?: number;
}) {
  const scope: LegalHoldScope =
    params.scope === "ip" || params.scope === "fingerprint" ? params.scope : "user";
  const value = String(params.value || "").trim().slice(0, 256);
  const limit = clampLimit(params.limit, 100);
  const includeForensic = Boolean(params.includeForensic);
  const sourceErrors: Record<string, string> = {};

  if (!value) {
    return { scope, value, events: [], activeHolds: [], sourceCounts: {}, sourceErrors: { value: "required" } };
  }
  if (!mongoReady()) {
    return { scope, value, events: [], activeHolds: [], sourceCounts: {}, sourceErrors: { mongo: "database unavailable" } };
  }

  const start = parseDate(params.startDate, "start");
  const end = parseDate(params.endDate, "end");
  const dateRange = start || end ? { ...(start ? { $gte: start } : {}), ...(end ? { $lte: end } : {}) } : undefined;
  const shcModel = getTraceModel();

  const secFilter: Record<string, unknown> = {
    [scope === "user" ? "userId" : scope === "ip" ? "ipAddress" : "deviceFingerprint"]: { $eq: value },
    ...(dateRange ? { createdAt: dateRange } : {}),
  };
  const auditFilter: Record<string, unknown> | null =
    scope === "fingerprint"
      ? null
      : {
          [scope === "user" ? "userId" : "ip"]: { $eq: value },
          ...(dateRange ? { createdAt: dateRange } : {}),
        };
  const shcFilter: Record<string, unknown> | null =
    scope === "user"
      ? null
      : {
          [scope === "ip" ? "ip" : "fingerprint"]: { $eq: value },
          ...(dateRange ? { time: dateRange } : {}),
        };
  const tamperFilter: Record<string, unknown> | null =
    scope === "ip" ? { ip: { $eq: value }, ...(dateRange ? { timestamp: dateRange } : {}) } : null;

  const [secRows, auditRows, forensicRows, tamperRows, shcRows, holdRows] = await Promise.all([
    safeList(sourceErrors, "securityevents", () => SecurityEvent.find(secFilter).sort({ createdAt: -1 }).limit(limit).lean()),
    auditFilter
      ? safeList(sourceErrors, "audit_logs", () => AuditLogModel.find(auditFilter).sort({ createdAt: -1 }).limit(limit).lean())
      : Promise.resolve([]),
    includeForensic
      ? safeList(sourceErrors, "forensic_audit_logs", () =>
          ForensicAuditLogModel.find({
            scope: { $eq: scope },
            subjectValue: { $eq: value },
            ...(dateRange ? { createdAt: dateRange } : {}),
          })
            .sort({ createdAt: -1 })
            .limit(limit)
            .lean(),
        )
      : Promise.resolve([]),
    tamperFilter
      ? safeList(sourceErrors, "tamper_events", () => TamperEventModel.find(tamperFilter).sort({ timestamp: -1 }).limit(limit).lean())
      : Promise.resolve([]),
    shcFilter
      ? safeList(sourceErrors, "shc_traces", () => shcModel.find(shcFilter).sort({ time: -1 }).limit(limit).lean())
      : Promise.resolve([]),
    safeList(sourceErrors, "legal_holds", () =>
      LegalHoldModel.find({ scope: { $eq: scope }, value: { $eq: value } }).sort({ issuedAt: -1 }).limit(20).lean(),
    ),
  ]);

  const events: HubTimelineEvent[] = [
    ...secRows.map((row: any) => ({
      source: "securityevents",
      category: "security" as const,
      id: String(row._id ?? ""),
      title: String(row.eventType ?? ""),
      level: typeof row.riskScore === "number" && row.riskScore >= 60 ? "error" : "warn",
      actor: row.userId ? String(row.userId) : undefined,
      ip: row.ipAddress ? String(row.ipAddress) : undefined,
      createdAt: toIso(row.createdAt),
      detail: row.eventData
        ? (sanitizeAuditPayload(row.eventData, { maxStringLength: 240, maxDepth: 3 }) as Record<string, unknown>)
        : { riskScore: row.riskScore },
    })),
    ...auditRows.map((row: any) => ({
      source: "audit_logs",
      category: "audit" as const,
      id: String(row._id ?? ""),
      title: String(row.action ?? ""),
      level: row.result === "failure" ? "error" : "info",
      actor: String(row.username ?? row.userId ?? "unknown"),
      ip: row.ip ? String(row.ip) : undefined,
      requestId: row.requestId ? String(row.requestId) : undefined,
      createdAt: toIso(row.createdAt),
      detail: { module: row.module, statusCode: row.detail?.statusCode, durationMs: row.detail?.durationMs },
    })),
    ...forensicRows.map((row: any) => ({
      source: "forensic_audit_logs",
      category: "forensic" as const,
      id: String(row.eventId ?? row._id ?? ""),
      title: String(row.action ?? ""),
      level: "warn",
      actor: String(row.actorUsername ?? row.actorId ?? "unknown"),
      ip: row.ip ? String(row.ip) : undefined,
      createdAt: toIso(row.createdAt),
      detail: { caseRef: row.caseRef, reason: row.reason, seq: row.seq },
    })),
    ...tamperRows.map((row: any) => ({
      source: "tamper_events",
      category: "security" as const,
      id: String(row.eventId ?? row._id ?? ""),
      title: `篡改上报: ${String(row.eventType ?? row.tamperType ?? "unknown")}`,
      level: row.severity === "critical" || row.severity === "high" ? "error" : "warn",
      ip: row.ip ? String(row.ip) : undefined,
      createdAt: toIso(row.timestamp),
      detail: { url: row.url, severity: row.severity, detectionMethod: row.detectionMethod },
    })),
    ...shcRows.map((row: any) => ({
      source: "shc_traces",
      category: "verification" as const,
      id: String(row.traceId ?? row._id ?? ""),
      title: `人机验证 ${row.success ? "通过" : "失败"}${row.reason ? `: ${row.reason}` : ""}`,
      level: row.success ? "info" : "warn",
      ip: row.ip ? String(row.ip) : undefined,
      requestId: row.requestTraceId ? String(row.requestTraceId) : undefined,
      createdAt: toIso(row.time),
      detail: { score: row.score, riskLevel: row.riskLevel },
    })),
    ...holdRows.map((row: any) => ({
      source: "legal_holds",
      category: "hold" as const,
      id: String(row._id ?? ""),
      title: `法律保留 ${row.releasedAt ? "已解除" : "生效中"}（${row.caseRef}）`,
      level: row.releasedAt ? "info" : "warn",
      actor: String(row.issuedBy ?? ""),
      createdAt: toIso(row.releasedAt ?? row.issuedAt),
      detail: { caseRef: row.caseRef, reason: row.reason, releasedAt: row.releasedAt },
    })),
  ]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, limit);

  return {
    scope,
    value,
    events,
    activeHolds: holdRows
      .filter((row: any) => !row.releasedAt)
      .map((row: any) => ({
        id: String(row._id ?? ""),
        caseRef: String(row.caseRef ?? ""),
        reason: String(row.reason ?? ""),
        issuedBy: String(row.issuedBy ?? ""),
        issuedAt: toIso(row.issuedAt),
      })),
    sourceCounts: {
      securityevents: secRows.length,
      audit_logs: auditRows.length,
      forensic_audit_logs: forensicRows.length,
      tamper_events: tamperRows.length,
      shc_traces: shcRows.length,
      legal_holds: holdRows.length,
    },
    sourceErrors,
  };
}

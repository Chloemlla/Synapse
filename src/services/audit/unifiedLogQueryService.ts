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
import { AdminActionAudit } from "../../models/lumen/AdminActionAudit";
import { CrashReport } from "../../models/lumen/CrashReport";
import { LifecycleEvent } from "../../models/lumen/LifecycleEvent";
import { TelemetryUpload } from "../../models/lumen/TelemetryUpload";
import { SecurityEvent } from "../../models/securityEventModel";
import { TamperEventModel } from "../../models/tamperEventModel";
import { sanitizeAuditPayload } from "../../utils/auditRedaction";
import { escapeRegexLiteral } from "../../utils/regexEscape";
import { mongoose } from "../infra/mongoService";
import { WebhookEventModel } from "../integrations/webhookEventService";

/**
 * 统一跨子系统只读查询聚合层（Phase 3）。
 *
 * 在不改动各子系统物理集合与保留期边界的前提下，把散落的：
 * - 审计：`audit_logs`、`forensic_audit_logs`（仅 superadmin）、`ecoenchants_audit_logs`、`ecoenchants_ops_audit_logs`、`admin_actions`
 * - 安全与风控：`securityevents`、`tamper_events`、`ecoenchants_risk_events`
 * - Webhook：`webhook_events`、`ecoenchants_webhook_events`
 * - 遥测与崩溃：`client_telemetry_events`、`crash_reports`、`lifecycle_events`、`telemetry_uploads`、`ecoenchants_telemetry_events`
 * 归并到统一时间线视图，单源故障隔离（返回 `sourceErrors` 而不拖垮整页）。
 */

const MAX_UNIFIED_LIMIT = 200;
const DEFAULT_UNIFIED_LIMIT = 50;

export type UnifiedAuditSource =
  | "audit_logs"
  | "forensic_audit_logs"
  | "ecoenchants_audit_logs"
  | "ecoenchants_ops_audit_logs"
  | "lumen_admin_actions";

export interface UnifiedAuditEvent {
  source: UnifiedAuditSource;
  id: string;
  action: string;
  actorId: string;
  actorName: string;
  actorType: string;
  targetId?: string;
  result?: string;
  ip?: string;
  requestId?: string;
  createdAt: string;
  seq?: number;
  entryHash?: string;
  summary?: Record<string, unknown>;
}

export interface UnifiedSecurityEvent {
  source: "securityevents" | "tamper_events" | "ecoenchants_risk_events";
  id: string;
  eventType: string;
  severity?: string;
  riskScore?: number;
  userId?: string;
  ip?: string;
  fingerprint?: string;
  message?: string;
  createdAt: string;
  detail?: Record<string, unknown>;
}

export interface UnifiedWebhookEvent {
  source: "webhook_events" | "ecoenchants_webhook_events";
  id: string;
  provider: string;
  eventId?: string;
  type: string;
  status?: string;
  signatureVerified?: boolean;
  deliveryCount?: number;
  subject?: string;
  receivedAt: string;
}

export interface UnifiedTelemetryEvent {
  source:
    | "client_telemetry_events"
    | "lumen_crash_reports"
    | "lumen_lifecycle_events"
    | "lumen_telemetry_uploads"
    | "ecoenchants_telemetry_events";
  id: string;
  kind: string;
  level?: string;
  actorOrDevice?: string;
  message?: string;
  path?: string;
  traceId?: string;
  count?: number;
  createdAt: string;
}

export interface UnifiedQueryResponse<T> {
  items: T[];
  sourcesQueried: string[];
  sourceErrors: Record<string, string>;
  limit: number;
}

function clampLimit(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return DEFAULT_UNIFIED_LIMIT;
  return Math.min(MAX_UNIFIED_LIMIT, Math.max(1, Math.floor(num)));
}

function parseDate(value: unknown, boundary: "start" | "end"): Date | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const suffix = boundary === "start" ? "T00:00:00.000Z" : "T23:59:59.999Z";
    const date = new Date(`${trimmed}${suffix}`);
    return Number.isNaN(date.getTime()) ? undefined : date;
  }
  const date = new Date(trimmed);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function buildDateRange(startDate?: string, endDate?: string): Record<string, Date> | undefined {
  const start = parseDate(startDate, "start");
  const end = parseDate(endDate, "end");
  if (!start && !end) return undefined;
  const range: Record<string, Date> = {};
  if (start) range.$gte = start;
  if (end) range.$lte = end;
  return range;
}

function buildEpochRange(startDate?: string, endDate?: string): Record<string, number> | undefined {
  const dateRange = buildDateRange(startDate, endDate);
  if (!dateRange) return undefined;
  const range: Record<string, number> = {};
  if (dateRange.$gte) range.$gte = dateRange.$gte.getTime();
  if (dateRange.$lte) range.$lte = dateRange.$lte.getTime();
  return range;
}

function toIsoString(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number" && Number.isFinite(value)) return new Date(value).toISOString();
  if (typeof value === "string") {
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return new Date(0).toISOString();
}

function safeContainsRegex(value: unknown): RegExp | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim().slice(0, 100);
  return trimmed ? new RegExp(escapeRegexLiteral(trimmed), "i") : undefined;
}

function safeExactText(value: unknown, maxLen = 128): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim().slice(0, maxLen);
  return trimmed || undefined;
}

function mongoReady(): boolean {
  return mongoose.connection.readyState === 1;
}

async function runSource<T>(
  source: string,
  errors: Record<string, string>,
  fn: () => Promise<T[]>,
): Promise<T[]> {
  try {
    return await fn();
  } catch (error) {
    errors[source] = error instanceof Error ? error.message : String(error);
    return [];
  }
}

export async function queryUnifiedAuditLogs(params: {
  sources?: readonly string[];
  includeForensic?: boolean;
  action?: string;
  actorId?: string;
  requestId?: string;
  startDate?: string;
  endDate?: string;
  limit?: number;
}): Promise<UnifiedQueryResponse<UnifiedAuditEvent>> {
  const limit = clampLimit(params.limit);
  const allAllowed: UnifiedAuditSource[] = [
    "audit_logs",
    ...(params.includeForensic ? (["forensic_audit_logs"] as const) : []),
    "ecoenchants_audit_logs",
    "ecoenchants_ops_audit_logs",
    "lumen_admin_actions",
  ];
  const requested = params.sources?.length
    ? allAllowed.filter((s) => params.sources!.includes(s))
    : allAllowed;
  const sourceErrors: Record<string, string> = {};

  if (!mongoReady()) {
    return { items: [], sourcesQueried: requested, sourceErrors: { mongo: "database unavailable" }, limit };
  }

  const actionRe = safeContainsRegex(params.action);
  const actorId = safeExactText(params.actorId);
  const requestId = safeExactText(params.requestId);
  const dateRange = buildDateRange(params.startDate, params.endDate);
  const epochRange = buildEpochRange(params.startDate, params.endDate);

  const tasks: Array<Promise<UnifiedAuditEvent[]>> = [];

  if (requested.includes("audit_logs")) {
    tasks.push(
      runSource("audit_logs", sourceErrors, async () => {
        const filter: Record<string, unknown> = {};
        if (actionRe) filter.action = actionRe;
        if (actorId) filter.userId = { $eq: actorId };
        if (requestId) filter.requestId = { $eq: requestId };
        if (dateRange) filter.createdAt = dateRange;
        const rows = await AuditLogModel.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
        return rows.map((row: any) => ({
          source: "audit_logs" as const,
          id: String(row._id ?? ""),
          action: String(row.action ?? ""),
          actorId: String(row.userId ?? "unknown"),
          actorName: String(row.username ?? "unknown"),
          actorType: String(row.role ?? "unknown"),
          targetId: row.targetId ? String(row.targetId) : undefined,
          result: row.result ? String(row.result) : undefined,
          ip: row.ip ? String(row.ip) : undefined,
          requestId: row.requestId ? String(row.requestId) : undefined,
          createdAt: toIsoString(row.createdAt),
          summary: {
            module: row.module,
            method: row.method,
            path: row.path,
            statusCode: row.detail?.statusCode,
            durationMs: row.detail?.durationMs,
          },
        }));
      }),
    );
  }

  if (requested.includes("forensic_audit_logs")) {
    tasks.push(
      runSource("forensic_audit_logs", sourceErrors, async () => {
        const filter: Record<string, unknown> = {};
        if (actionRe) filter.action = actionRe;
        if (actorId) filter.actorId = { $eq: actorId };
        if (dateRange) filter.createdAt = dateRange;
        const rows = await ForensicAuditLogModel.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
        return rows.map((row: any) => ({
          source: "forensic_audit_logs" as const,
          id: String(row.eventId ?? row._id ?? ""),
          action: String(row.action ?? ""),
          actorId: String(row.actorId ?? "unknown"),
          actorName: String(row.actorUsername ?? "unknown"),
          actorType: String(row.actorRole ?? "unknown"),
          targetId: row.subjectValue ? String(row.subjectValue) : undefined,
          result: "success",
          ip: row.ip ? String(row.ip) : undefined,
          createdAt: toIsoString(row.createdAt),
          seq: typeof row.seq === "number" ? row.seq : undefined,
          entryHash: typeof row.entryHash === "string" ? row.entryHash : undefined,
          summary: { caseRef: row.caseRef, scope: row.scope, reason: row.reason },
        }));
      }),
    );
  }

  if (requested.includes("ecoenchants_audit_logs")) {
    tasks.push(
      runSource("ecoenchants_audit_logs", sourceErrors, async () => {
        const filter: Record<string, unknown> = {};
        if (actionRe) filter.action = actionRe;
        if (actorId) filter.actorId = { $eq: actorId };
        if (requestId) filter.requestId = { $eq: requestId };
        if (dateRange) filter.createdAt = dateRange;
        const rows = await EcoEnchantsAuditLogModel.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
        return rows.map((row: any) => ({
          source: "ecoenchants_audit_logs" as const,
          id: String(row.auditId ?? row._id ?? ""),
          action: String(row.action ?? ""),
          actorId: String(row.actorId ?? "unknown"),
          actorName: String(row.actorId ?? "unknown"),
          actorType: String(row.actorType ?? "unknown"),
          targetId: row.targetId ? String(row.targetId) : undefined,
          result: row.result ? String(row.result) : undefined,
          ip: row.ip ? String(row.ip) : undefined,
          requestId: row.requestId ? String(row.requestId) : undefined,
          createdAt: toIsoString(row.createdAt),
          summary: { targetType: row.targetType },
        }));
      }),
    );
  }

  if (requested.includes("ecoenchants_ops_audit_logs")) {
    tasks.push(
      runSource("ecoenchants_ops_audit_logs", sourceErrors, async () => {
        const filter: Record<string, unknown> = {};
        if (actionRe) filter.action = actionRe;
        if (actorId) filter.actorId = { $eq: actorId };
        if (requestId) filter.requestId = { $eq: requestId };
        if (dateRange) filter.createdAt = dateRange;
        const rows = await EcoEnchantsOpsAuditLogModel.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
        return rows.map((row: any) => ({
          source: "ecoenchants_ops_audit_logs" as const,
          id: String(row.auditId ?? row._id ?? ""),
          action: String(row.action ?? ""),
          actorId: String(row.actorId ?? "unknown"),
          actorName: String(row.actorId ?? "unknown"),
          actorType: String(row.actorType ?? "unknown"),
          targetId: row.instanceId ? String(row.instanceId) : row.jobId ? String(row.jobId) : undefined,
          result: row.result ? String(row.result) : row.decision ? String(row.decision) : undefined,
          requestId: row.requestId ? String(row.requestId) : undefined,
          createdAt: toIsoString(row.createdAt),
          seq: typeof row.seq === "number" ? row.seq : undefined,
          entryHash: typeof row.entryHash === "string" ? row.entryHash : undefined,
          summary: { decision: row.decision, instanceId: row.instanceId, jobId: row.jobId },
        }));
      }),
    );
  }

  if (requested.includes("lumen_admin_actions") && !requestId) {
    tasks.push(
      runSource("lumen_admin_actions", sourceErrors, async () => {
        const filter: Record<string, unknown> = {};
        if (actionRe) filter.action = actionRe;
        if (actorId) filter.operator = { $eq: actorId };
        if (epochRange) filter.recordedAt = epochRange;
        const rows = await AdminActionAudit.find(filter).sort({ recordedAt: -1 }).limit(limit).lean();
        return rows.map((row: any) => ({
          source: "lumen_admin_actions" as const,
          id: String(row._id ?? ""),
          action: String(row.action ?? ""),
          actorId: String(row.operator ?? "unknown"),
          actorName: String(row.operator ?? "unknown"),
          actorType: "lumen-admin",
          result: "success",
          createdAt: toIsoString(row.recordedAt),
          summary: row.payload
            ? (sanitizeAuditPayload(row.payload, { maxStringLength: 300, maxDepth: 3 }) as Record<string, unknown>)
            : undefined,
        }));
      }),
    );
  }

  const results = await Promise.all(tasks);
  const items = results
    .flat()
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, limit);

  return { items, sourcesQueried: requested, sourceErrors, limit };
}

export async function queryUnifiedSecurityEvents(params: {
  userId?: string;
  ip?: string;
  fingerprint?: string;
  eventType?: string;
  startDate?: string;
  endDate?: string;
  limit?: number;
}): Promise<UnifiedQueryResponse<UnifiedSecurityEvent>> {
  const limit = clampLimit(params.limit);
  const sourcesQueried = ["securityevents", "tamper_events", "ecoenchants_risk_events"];
  const sourceErrors: Record<string, string> = {};

  if (!mongoReady()) {
    return { items: [], sourcesQueried, sourceErrors: { mongo: "database unavailable" }, limit };
  }

  const userId = safeExactText(params.userId);
  const ip = safeExactText(params.ip, 80);
  const fingerprint = safeExactText(params.fingerprint, 256);
  const eventTypeRe = safeContainsRegex(params.eventType);
  const dateRange = buildDateRange(params.startDate, params.endDate);

  const [secRows, tamperRows, ecoRows] = await Promise.all([
    runSource("securityevents", sourceErrors, async () => {
      const filter: Record<string, unknown> = {};
      if (userId) filter.userId = { $eq: userId };
      if (ip) filter.ipAddress = { $eq: ip };
      if (fingerprint) filter.deviceFingerprint = { $eq: fingerprint };
      if (eventTypeRe) filter.eventType = eventTypeRe;
      if (dateRange) filter.createdAt = dateRange;
      const rows = await SecurityEvent.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
      return rows.map((row: any) => ({
        source: "securityevents" as const,
        id: String(row._id ?? ""),
        eventType: String(row.eventType ?? ""),
        riskScore: typeof row.riskScore === "number" ? row.riskScore : undefined,
        userId: row.userId ? String(row.userId) : undefined,
        ip: row.ipAddress ? String(row.ipAddress) : undefined,
        fingerprint: row.deviceFingerprint ? String(row.deviceFingerprint) : undefined,
        createdAt: toIsoString(row.createdAt),
        detail: row.eventData
          ? (sanitizeAuditPayload(row.eventData, { maxStringLength: 300, maxDepth: 3 }) as Record<string, unknown>)
          : undefined,
      }));
    }),
    userId || fingerprint
      ? Promise.resolve<UnifiedSecurityEvent[]>([])
      : runSource("tamper_events", sourceErrors, async () => {
          const filter: Record<string, unknown> = {};
          if (ip) filter.ip = { $eq: ip };
          if (eventTypeRe) filter.eventType = eventTypeRe;
          if (dateRange) filter.timestamp = dateRange;
          const rows = await TamperEventModel.find(filter).sort({ timestamp: -1 }).limit(limit).lean();
          const fallbackTamperType = "tamper";
          return rows.map((row: any) => ({
            source: "tamper_events" as const,
            id: String(row.eventId ?? row._id ?? ""),
            eventType: String(row.eventType ?? row.tamperType ?? fallbackTamperType),
            severity: row.severity ? String(row.severity) : undefined,
            ip: row.ip ? String(row.ip) : undefined,
            message: row.url ? String(row.url) : undefined,
            createdAt: toIsoString(row.timestamp),
            detail: { tamperType: row.tamperType, detectionMethod: row.detectionMethod },
          }));
        }),
    userId || ip || fingerprint
      ? Promise.resolve<UnifiedSecurityEvent[]>([])
      : runSource("ecoenchants_risk_events", sourceErrors, async () => {
          const filter: Record<string, unknown> = {};
          if (eventTypeRe) filter.type = eventTypeRe;
          if (dateRange) filter.createdAt = dateRange;
          const rows = await EcoEnchantsRiskEventModel.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
          return rows.map((row: any) => ({
            source: "ecoenchants_risk_events" as const,
            id: String(row.riskEventId ?? row._id ?? ""),
            eventType: String(row.type ?? ""),
            severity: row.severity ? String(row.severity) : undefined,
            message: row.message ? String(row.message) : undefined,
            createdAt: toIsoString(row.createdAt),
            detail: { productId: row.productId, licenseId: row.licenseId, status: row.status },
          }));
        }),
  ]);

  const items = [...secRows, ...tamperRows, ...ecoRows]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, limit);

  return { items, sourcesQueried, sourceErrors, limit };
}

export async function queryUnifiedWebhookEvents(params: {
  provider?: string;
  type?: string;
  status?: string;
  startDate?: string;
  endDate?: string;
  limit?: number;
}): Promise<UnifiedQueryResponse<UnifiedWebhookEvent>> {
  const limit = clampLimit(params.limit);
  const sourcesQueried = ["webhook_events", "ecoenchants_webhook_events"];
  const sourceErrors: Record<string, string> = {};

  if (!mongoReady()) {
    return { items: [], sourcesQueried, sourceErrors: { mongo: "database unavailable" }, limit };
  }

  const provider = safeExactText(params.provider, 64);
  const typeRe = safeContainsRegex(params.type);
  const status = safeExactText(params.status, 64);
  const dateRange = buildDateRange(params.startDate, params.endDate);

  const [mainRows, ecoRows] = await Promise.all([
    runSource("webhook_events", sourceErrors, async () => {
      const filter: Record<string, unknown> = {};
      if (provider) filter.provider = { $eq: provider };
      if (typeRe) filter.type = typeRe;
      if (status) filter.status = { $eq: status };
      if (dateRange) filter.receivedAt = dateRange;
      const rows = await WebhookEventModel.find(filter).sort({ receivedAt: -1 }).limit(limit).lean();
      return rows.map((row: any) => ({
        source: "webhook_events" as const,
        id: String(row._id ?? ""),
        provider: String(row.provider ?? "unknown"),
        eventId: row.eventId ? String(row.eventId) : undefined,
        type: String(row.type ?? ""),
        status: row.status ? String(row.status) : undefined,
        deliveryCount: typeof row.deliveryCount === "number" ? row.deliveryCount : undefined,
        subject: row.subject ? String(row.subject) : undefined,
        receivedAt: toIsoString(row.receivedAt),
      }));
    }),
    runSource("ecoenchants_webhook_events", sourceErrors, async () => {
      const filter: Record<string, unknown> = {};
      if (provider) filter.provider = { $eq: provider };
      if (typeRe) filter.type = typeRe;
      if (status) filter.status = { $eq: status };
      if (dateRange) filter.receivedAt = dateRange;
      const rows = await EcoEnchantsWebhookEventModel.find(filter).sort({ receivedAt: -1 }).limit(limit).lean();
      return rows.map((row: any) => ({
        source: "ecoenchants_webhook_events" as const,
        id: String(row.webhookEventId ?? row._id ?? ""),
        provider: String(row.provider ?? "unknown"),
        eventId: row.eventId ? String(row.eventId) : undefined,
        type: String(row.type ?? ""),
        status: row.status ? String(row.status) : undefined,
        signatureVerified: typeof row.signatureVerified === "boolean" ? row.signatureVerified : undefined,
        receivedAt: toIsoString(row.receivedAt),
      }));
    }),
  ]);

  const items = [...mainRows, ...ecoRows]
    .sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt))
    .slice(0, limit);

  return { items, sourcesQueried, sourceErrors, limit };
}

export async function queryUnifiedTelemetryEvents(params: {
  traceId?: string;
  startDate?: string;
  endDate?: string;
  limit?: number;
}): Promise<UnifiedQueryResponse<UnifiedTelemetryEvent>> {
  const limit = clampLimit(params.limit);
  const sourcesQueried = [
    "client_telemetry_events",
    "lumen_crash_reports",
    "lumen_lifecycle_events",
    "lumen_telemetry_uploads",
    "ecoenchants_telemetry_events",
  ];
  const sourceErrors: Record<string, string> = {};

  if (!mongoReady()) {
    return { items: [], sourcesQueried, sourceErrors: { mongo: "database unavailable" }, limit };
  }

  const traceId = safeExactText(params.traceId);
  const dateRange = buildDateRange(params.startDate, params.endDate);
  const epochRange = buildEpochRange(params.startDate, params.endDate);

  const [clientRows, crashRows, lifecycleRows, lumenUploadRows, ecoRows] = await Promise.all([
    runSource("client_telemetry_events", sourceErrors, async () => {
      const filter: Record<string, unknown> = {};
      if (traceId) filter.traceId = { $eq: traceId };
      if (dateRange) filter.receivedAt = dateRange;
      const rows = await ClientTelemetryEventModel.find(filter).sort({ receivedAt: -1 }).limit(limit).lean();
      return rows.map((row: any) => ({
        source: "client_telemetry_events" as const,
        id: String(row.eventId ?? row._id ?? ""),
        kind: String(row.kind ?? "console"),
        level: row.level ? String(row.level) : undefined,
        message: row.message ? String(row.message).slice(0, 240) : undefined,
        path: row.path ? String(row.path) : undefined,
        traceId: row.traceId ? String(row.traceId) : undefined,
        count: typeof row.count === "number" ? row.count : undefined,
        createdAt: toIsoString(row.receivedAt),
      }));
    }),
    traceId
      ? Promise.resolve<UnifiedTelemetryEvent[]>([])
      : runSource("lumen_crash_reports", sourceErrors, async () => {
          const filter: Record<string, unknown> = {};
          if (epochRange) filter.receivedAt = epochRange;
          const rows = await CrashReport.find(filter).sort({ receivedAt: -1 }).limit(limit).lean();
          return rows.map((row: any) => ({
            source: "lumen_crash_reports" as const,
            id: String(row.reportId ?? row._id ?? ""),
            kind: "crash",
            level: "error",
            actorOrDevice: row.deviceInstallationId ? String(row.deviceInstallationId) : undefined,
            message: row.exceptionType ? `${row.exceptionType}: ${String(row.rootCause ?? "").slice(0, 180)}` : undefined,
            createdAt: toIsoString(row.receivedAt),
          }));
        }),
    traceId
      ? Promise.resolve<UnifiedTelemetryEvent[]>([])
      : runSource("lumen_lifecycle_events", sourceErrors, async () => {
          const filter: Record<string, unknown> = {};
          if (epochRange) filter.receivedAt = epochRange;
          const rows = await LifecycleEvent.find(filter).sort({ receivedAt: -1 }).limit(limit).lean();
          return rows.map((row: any) => ({
            source: "lumen_lifecycle_events" as const,
            id: String(row._id ?? ""),
            kind: String(row.eventType ?? "lifecycle"),
            level: "info",
            actorOrDevice: row.deviceInstallationId ? String(row.deviceInstallationId) : undefined,
            message: row.reason ? String(row.reason).slice(0, 200) : undefined,
            createdAt: toIsoString(row.receivedAt),
          }));
        }),
    traceId
      ? Promise.resolve<UnifiedTelemetryEvent[]>([])
      : runSource("lumen_telemetry_uploads", sourceErrors, async () => {
          const filter: Record<string, unknown> = {};
          if (epochRange) filter.receivedAt = epochRange;
          const rows = await TelemetryUpload.find(filter).sort({ receivedAt: -1 }).limit(limit).lean();
          return rows.map((row: any) => ({
            source: "lumen_telemetry_uploads" as const,
            id: String(row._id ?? ""),
            kind: "telemetry-upload",
            level: "info",
            actorOrDevice: row.deviceInstallationId ? String(row.deviceInstallationId) : undefined,
            createdAt: toIsoString(row.receivedAt),
          }));
        }),
    runSource("ecoenchants_telemetry_events", sourceErrors, async () => {
      const filter: Record<string, unknown> = {};
      if (traceId) filter.requestId = { $eq: traceId };
      if (dateRange) filter.receivedAt = dateRange;
      const rows = await EcoEnchantsTelemetryEventModel.find(filter).sort({ receivedAt: -1 }).limit(limit).lean();
      return rows.map((row: any) => ({
        source: "ecoenchants_telemetry_events" as const,
        id: String(row.telemetryEventId ?? row._id ?? ""),
        kind: String(row.category ?? "telemetry"),
        level: "info",
        actorOrDevice: row.installationIdHash ? String(row.installationIdHash) : undefined,
        traceId: row.requestId ? String(row.requestId) : undefined,
        createdAt: toIsoString(row.receivedAt),
      }));
    }),
  ]);

  const items = [...clientRows, ...crashRows, ...lifecycleRows, ...lumenUploadRows, ...ecoRows]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, limit);

  return { items, sourcesQueried, sourceErrors, limit };
}

/**
 * 后端日志 / 审计 / 遥测 / 追踪集合的保留策略单一登记表（零运行时依赖）。
 *
 * 说明：
 * - 普通业务审计 `audit_logs` 保持 60 天（与隐私政策和 `AUDIT_LOG_RETENTION_DAYS` 同源）；
 * - 取证审计 `forensic_audit_logs` 与 `forensic_export_requests` 刻意不设 TTL（永久保留）；
 * - 更改任何已有集合的物理 TTL 时，MongoDB 不会自动更新旧索引，必须配套幂等迁移脚本；
 * - 受 `legal_holds` 保护的关键集合见 `src/services/legal/legalHoldCleanupService.ts`。
 */
export const LOG_RETENTION_DAYS = {
  /** 普通操作审计（audit_logs，与 src/models/auditLogModel.ts 的 AUDIT_LOG_RETENTION_DAYS 对齐）。 */
  auditLogs: 60,
  /** 外部调用 / 集成日志（统一 90 天）。 */
  ipqsLookupLogs: 90,
  webhookEvents: 90,
  lifeApiLogs: 90,
  githubBillingLogs: 90,
  shcTraces: 90,
  translationLogs: 90,
  ttsGenerationHistory: 90,
  /** 客户端遥测与防篡改事件（30 天）。 */
  clientTelemetry: 30,
  tamperEvents: 30,
  antaQueryHistory: 30,
  /** 账期配额与注册尝试台账（180 天）。 */
  quotaEvents: 180,
  registrationAttempts: 180,
} as const;

export type LogRetentionKey = keyof typeof LOG_RETENTION_DAYS;

export interface LogRetentionPolicyEntry {
  collection: string;
  retentionDays: number | null;
  mechanism: "ttl" | "app-cleanup" | "permanent" | "none";
  note?: string;
}

export const LOG_RETENTION_REGISTRY: readonly LogRetentionPolicyEntry[] = [
  { collection: "audit_logs", retentionDays: LOG_RETENTION_DAYS.auditLogs, mechanism: "ttl", note: "与隐私政策正文一致（60 天）" },
  { collection: "forensic_audit_logs", retentionDays: null, mechanism: "permanent", note: "取证证据链，刻意不设 TTL" },
  { collection: "forensic_export_requests", retentionDays: null, mechanism: "permanent", note: "双人确认导出台账，刻意不设 TTL" },
  { collection: "legal_holds", retentionDays: null, mechanism: "permanent", note: "法律保留主表，永久保留" },
  { collection: "ipqs_lookup_logs", retentionDays: LOG_RETENTION_DAYS.ipqsLookupLogs, mechanism: "ttl", note: "仅写诊断日志，原始响应写入前脱敏" },
  { collection: "webhook_events", retentionDays: LOG_RETENTION_DAYS.webhookEvents, mechanism: "ttl", note: "与 ecoenchants_webhook_events 90 天对齐" },
  { collection: "life_api_logs", retentionDays: LOG_RETENTION_DAYS.lifeApiLogs, mechanism: "ttl", note: "外部 API 调用日志，90 天自动回收" },
  { collection: "github_billing_logs", retentionDays: LOG_RETENTION_DAYS.githubBillingLogs, mechanism: "ttl" },
  { collection: "shc_traces", retentionDays: LOG_RETENTION_DAYS.shcTraces, mechanism: "ttl", note: "独立于普通审计的 90 天安全诊断窗口" },
  { collection: "translation_logs", retentionDays: LOG_RETENTION_DAYS.translationLogs, mechanism: "ttl" },
  { collection: "tts_generation_history", retentionDays: LOG_RETENTION_DAYS.ttsGenerationHistory, mechanism: "ttl" },
  { collection: "client_telemetry_events", retentionDays: LOG_RETENTION_DAYS.clientTelemetry, mechanism: "ttl" },
  { collection: "tamper_events", retentionDays: LOG_RETENTION_DAYS.tamperEvents, mechanism: "ttl" },
  { collection: "anta_query_history", retentionDays: LOG_RETENTION_DAYS.antaQueryHistory, mechanism: "ttl" },
  { collection: "quota_events", retentionDays: LOG_RETENTION_DAYS.quotaEvents, mechanism: "ttl" },
  { collection: "registration_attempts", retentionDays: LOG_RETENTION_DAYS.registrationAttempts, mechanism: "ttl" },
  { collection: "securityevents", retentionDays: null, mechanism: "none", note: "风控与调查信号集合，待后续接入 hold 感知清理策略" },
  { collection: "proxycheck_lookup_logs", retentionDays: null, mechanism: "none", note: "保留期尚未最终裁决" },
];

import { api, getApiBaseUrl } from './api';

export interface AuditHubWindowMetrics {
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

export interface AuditHubMetricDelta {
  key: string;
  label: string;
  group: 'audit' | 'security' | 'telemetry' | 'integration';
  current: number;
  previous: number;
  delta: number;
  deltaPercent: number | null;
}

export interface AuditHubTrendBucket {
  bucketStart: string;
  label: string;
  auditTotal: number;
  auditFailures: number;
  securityTotal: number;
  telemetryErrors: number;
}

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

export interface ForensicChainStatus {
  ok: boolean;
  checked: number;
  skippedLegacy: number;
  brokenAtSeq: number | null;
  reason: string | null;
  headSeq: number | null;
  headHash: string | null;
}

export interface RetentionRegistryEntry {
  collection: string;
  retentionDays: number | null;
  mechanism: 'ttl' | 'app-cleanup' | 'permanent' | 'none';
  note?: string;
}

export interface SnapshotProviderInfo {
  id: string;
  label: string;
  scopes: string[];
}

export interface AuditHubOverviewResponse {
  success: boolean;
  dbReady: boolean;
  windowHours: number;
  currentRange: { start: string; end: string };
  previousRange: { start: string; end: string };
  current: AuditHubWindowMetrics | null;
  previous: AuditHubWindowMetrics | null;
  deltas: AuditHubMetricDelta[];
  trend: AuditHubTrendBucket[];
  activeLegalHolds: number;
  forensicChain: ForensicChainStatus | null;
  fallback: AuditFallbackStatus;
  retentionRegistry: RetentionRegistryEntry[];
  snapshotProviders: SnapshotProviderInfo[];
  sourceErrors: Record<string, string>;
}

export interface AuditHubCompareResponse {
  success: boolean;
  dbReady: boolean;
  rangeA: { start: string; end: string };
  rangeB: { start: string; end: string };
  metricsA: AuditHubWindowMetrics | null;
  metricsB: AuditHubWindowMetrics | null;
  deltas: AuditHubMetricDelta[];
  moduleDiff: Array<{
    module: string;
    countA: number;
    countB: number;
    delta: number;
    deltaPercent: number | null;
  }>;
  sourceErrors: Record<string, string>;
}

export interface HubTimelineEvent {
  source: string;
  category: 'audit' | 'forensic' | 'security' | 'telemetry' | 'verification' | 'hold' | 'integration';
  id: string;
  title: string;
  level?: string;
  actor?: string;
  ip?: string;
  requestId?: string;
  createdAt: string;
  detail?: Record<string, unknown>;
}

export interface UnifiedAuditEvent {
  source: string;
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
  source: string;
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
  source: string;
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
  source: string;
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

export interface UnifiedListResponse<T> {
  success: boolean;
  items: T[];
  sourcesQueried: string[];
  sourceErrors: Record<string, string>;
  limit: number;
}

export interface DrilldownResponse {
  success: boolean;
  requestId: string;
  events: HubTimelineEvent[];
  sourceCounts: Record<string, number>;
  sourceErrors: Record<string, string>;
}

export interface SubjectTimelineResponse {
  success: boolean;
  scope: 'user' | 'ip' | 'fingerprint';
  value: string;
  events: HubTimelineEvent[];
  activeHolds: Array<{
    id: string;
    caseRef: string;
    reason: string;
    issuedBy: string;
    issuedAt: string;
  }>;
  sourceCounts: Record<string, number>;
  sourceErrors: Record<string, string>;
}

const HUB_BASE = () => `${getApiBaseUrl()}/api/admin/audit-logs/hub`;

function toQuery(params: Record<string, string | number | undefined>): string {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') {
      qs.set(key, String(value));
    }
  }
  const str = qs.toString();
  return str ? `?${str}` : '';
}

export const auditHubApi = {
  getOverview: async (windowHours = 24): Promise<AuditHubOverviewResponse> => {
    const res = await api.get(`${HUB_BASE()}/overview${toQuery({ windowHours })}`);
    return res.data;
  },

  compareWindows: async (params: {
    aStart?: string;
    aEnd?: string;
    bStart?: string;
    bEnd?: string;
  }): Promise<AuditHubCompareResponse> => {
    const res = await api.get(`${HUB_BASE()}/compare${toQuery(params)}`);
    return res.data;
  },

  drilldown: async (requestId: string, limit = 100): Promise<DrilldownResponse> => {
    const res = await api.get(
      `${HUB_BASE()}/drilldown/${encodeURIComponent(requestId.trim())}${toQuery({ limit })}`,
    );
    return res.data;
  },

  getSubjectTimeline: async (params: {
    scope: 'user' | 'ip' | 'fingerprint';
    value: string;
    startDate?: string;
    endDate?: string;
    limit?: number;
  }): Promise<SubjectTimelineResponse> => {
    const res = await api.get(`${HUB_BASE()}/subject-timeline${toQuery(params)}`);
    return res.data;
  },

  getUnifiedAudit: async (params: {
    sources?: string;
    action?: string;
    actorId?: string;
    requestId?: string;
    startDate?: string;
    endDate?: string;
    limit?: number;
  }): Promise<UnifiedListResponse<UnifiedAuditEvent>> => {
    const res = await api.get(`${HUB_BASE()}/unified${toQuery(params)}`);
    return res.data;
  },

  getUnifiedSecurity: async (params: {
    userId?: string;
    ip?: string;
    fingerprint?: string;
    eventType?: string;
    startDate?: string;
    endDate?: string;
    limit?: number;
  }): Promise<UnifiedListResponse<UnifiedSecurityEvent>> => {
    const res = await api.get(`${HUB_BASE()}/unified/security-timeline${toQuery(params)}`);
    return res.data;
  },

  getUnifiedWebhooks: async (params: {
    provider?: string;
    type?: string;
    status?: string;
    startDate?: string;
    endDate?: string;
    limit?: number;
  }): Promise<UnifiedListResponse<UnifiedWebhookEvent>> => {
    const res = await api.get(`${HUB_BASE()}/unified/webhooks${toQuery(params)}`);
    return res.data;
  },

  getUnifiedTelemetry: async (params: {
    traceId?: string;
    startDate?: string;
    endDate?: string;
    limit?: number;
  }): Promise<UnifiedListResponse<UnifiedTelemetryEvent>> => {
    const res = await api.get(`${HUB_BASE()}/unified/telemetry${toQuery(params)}`);
    return res.data;
  },

  getFallbackStatus: async (): Promise<{ success: boolean; fallback: AuditFallbackStatus }> => {
    const res = await api.get(`${HUB_BASE()}/fallback`);
    return res.data;
  },

  replayFallback: async (
    maxEntries = 500,
  ): Promise<{ success: boolean; result: AuditFallbackReplayResult }> => {
    const res = await api.post(`${HUB_BASE()}/fallback/replay`, { maxEntries });
    return res.data;
  },
};

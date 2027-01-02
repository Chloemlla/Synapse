import React, { useCallback, useEffect, useState } from 'react';
import { FaLink, FaSearch, FaSync } from 'react-icons/fa';
import {
  auditHubApi,
  type UnifiedAuditEvent,
  type UnifiedSecurityEvent,
  type UnifiedTelemetryEvent,
  type UnifiedWebhookEvent,
} from '@/api/auditHub';
import {
  StudioEmptyState,
  StudioErrorNote,
  StudioErrorState,
  StudioLoadingState,
} from '@/components/studioFeedback';
import {
  InfoBadge,
  InfoPanel,
  studioFieldClassName,
  studioPillClassName,
  studioPrimaryButtonClassName,
  studioSecondaryButtonClassName,
} from '@/components/studioTheme';

type UnifiedStream = 'audit' | 'security' | 'webhooks' | 'telemetry';

export const AuditHubUnifiedTab: React.FC<{
  onDrilldown: (requestId: string) => void;
  onInspectSubject: (scope: 'user' | 'ip' | 'fingerprint', value: string) => void;
}> = ({ onDrilldown, onInspectSubject }) => {
  const [stream, setStream] = useState<UnifiedStream>('audit');
  const [queryText, setQueryText] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sourceErrors, setSourceErrors] = useState<Record<string, string>>({});

  const [auditItems, setAuditItems] = useState<UnifiedAuditEvent[]>([]);
  const [securityItems, setSecurityItems] = useState<UnifiedSecurityEvent[]>([]);
  const [webhookItems, setWebhookItems] = useState<UnifiedWebhookEvent[]>([]);
  const [telemetryItems, setTelemetryItems] = useState<UnifiedTelemetryEvent[]>([]);

  const loadStream = useCallback(async (target: UnifiedStream) => {
    setLoading(true);
    setError(null);
    const trimmed = queryText.trim() || undefined;
    try {
      if (target === 'audit') {
        const res = await auditHubApi.getUnifiedAudit({
          action: trimmed,
          startDate: startDate || undefined,
          endDate: endDate || undefined,
          limit: 80,
        });
        setAuditItems(res.items);
        setSourceErrors(res.sourceErrors ?? {});
      } else if (target === 'security') {
        const res = await auditHubApi.getUnifiedSecurity({
          eventType: trimmed,
          startDate: startDate || undefined,
          endDate: endDate || undefined,
          limit: 80,
        });
        setSecurityItems(res.items);
        setSourceErrors(res.sourceErrors ?? {});
      } else if (target === 'webhooks') {
        const res = await auditHubApi.getUnifiedWebhooks({
          type: trimmed,
          startDate: startDate || undefined,
          endDate: endDate || undefined,
          limit: 80,
        });
        setWebhookItems(res.items);
        setSourceErrors(res.sourceErrors ?? {});
      } else {
        const res = await auditHubApi.getUnifiedTelemetry({
          traceId: trimmed,
          startDate: startDate || undefined,
          endDate: endDate || undefined,
          limit: 80,
        });
        setTelemetryItems(res.items);
        setSourceErrors(res.sourceErrors ?? {});
      }
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || '统一检索失败');
    } finally {
      setLoading(false);
    }
  }, [endDate, queryText, startDate]);

  useEffect(() => {
    void loadStream(stream);
  }, [stream, loadStream]);

  const errorEntries = Object.entries(sourceErrors);
  const currentCount =
    stream === 'audit'
      ? auditItems.length
      : stream === 'security'
        ? securityItems.length
        : stream === 'webhooks'
          ? webhookItems.length
          : telemetryItems.length;

  return (
    <div className="space-y-5">
      <InfoPanel>
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setStream('audit')} className={studioPillClassName(stream === 'audit')}>
              统一审计
            </button>
            <button type="button" onClick={() => setStream('security')} className={studioPillClassName(stream === 'security')}>
              安全时间线
            </button>
            <button type="button" onClick={() => setStream('webhooks')} className={studioPillClassName(stream === 'webhooks')}>
              Webhook
            </button>
            <button type="button" onClick={() => setStream('telemetry')} className={studioPillClassName(stream === 'telemetry')}>
              遥测与崩溃
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
            <input
              type="text"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder={
                stream === 'audit'
                  ? '按 action 过滤（如 user.delete）'
                  : stream === 'security'
                    ? '按事件类型过滤'
                    : stream === 'webhooks'
                      ? '按 Webhook type 过滤'
                      : '按 traceId 精确过滤'
              }
              className={`${studioFieldClassName} py-2.5 md:col-span-2`}
            />
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className={`${studioFieldClassName} py-2.5`}
              aria-label="起始日期"
            />
            <div className="flex gap-2">
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className={`${studioFieldClassName} min-w-0 flex-1 py-2.5`}
                aria-label="结束日期"
              />
              <button
                type="button"
                disabled={loading}
                onClick={() => void loadStream(stream)}
                className={studioPrimaryButtonClassName}
              >
                {loading ? <FaSync className="shrink-0 animate-spin" aria-hidden /> : <FaSearch className="shrink-0" aria-hidden />}
              </button>
            </div>
          </div>
        </div>
      </InfoPanel>

      {errorEntries.length > 0 && (
        <StudioErrorNote>
          部分数据源查询失败：
          {errorEntries.map(([source, msg]) => ` ${source}（${msg}）`).join('；')}
        </StudioErrorNote>
      )}

      {loading && <StudioLoadingState text="正在跨集合归并查询..." />}
      {!loading && error && <StudioErrorState message={error} onRetry={() => void loadStream(stream)} />}
      {!loading && !error && currentCount === 0 && (
        <StudioEmptyState
          message="当前筛选条件下没有命中记录。"
          action={
            <button
              type="button"
              onClick={() => { setQueryText(''); setStartDate(''); setEndDate(''); }}
              className={studioSecondaryButtonClassName}
            >
              清空筛选
            </button>
          }
        />
      )}

      {!loading && !error && currentCount > 0 && (
        <InfoPanel>
          <div className="space-y-3">
            {stream === 'audit' &&
              auditItems.map((item) => (
                <div
                  key={`${item.source}:${item.id}`}
                  className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-slate-50/80 p-4 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <InfoBadge tone="slate">{item.source}</InfoBadge>
                      <InfoBadge tone={item.result === 'failure' ? 'rose' : 'emerald'}>
                        {item.result || 'recorded'}
                      </InfoBadge>
                      {typeof item.seq === 'number' && <InfoBadge tone="sky">#{item.seq}</InfoBadge>}
                    </div>
                    <p className="break-all text-sm font-semibold text-slate-900">{item.action}</p>
                    <p className="break-all text-xs text-slate-500">
                      操作者: {item.actorName} ({item.actorType})
                      {item.ip ? ` · IP: ${item.ip}` : ''}
                      {item.requestId ? ` · 请求ID: ${item.requestId}` : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
                    <span className="text-xs text-slate-400">
                      {new Date(item.createdAt).toLocaleString()}
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {item.requestId && (
                        <button
                          type="button"
                          onClick={() => onDrilldown(item.requestId!)}
                          className={studioSecondaryButtonClassName}
                        >
                          <FaLink className="shrink-0 text-xs" aria-hidden />
                          <span>下钻</span>
                        </button>
                      )}
                      {item.ip && (
                        <button
                          type="button"
                          onClick={() => onInspectSubject('ip', item.ip!)}
                          className={studioSecondaryButtonClassName}
                        >
                          <span>查 IP</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}

            {stream === 'security' &&
              securityItems.map((item) => (
                <div
                  key={`${item.source}:${item.id}`}
                  className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-slate-50/80 p-4 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <InfoBadge tone="amber">{item.source}</InfoBadge>
                      {item.severity && (
                        <InfoBadge tone={item.severity === 'critical' || item.severity === 'high' ? 'rose' : 'amber'}>
                          {item.severity}
                        </InfoBadge>
                      )}
                      {typeof item.riskScore === 'number' && (
                        <InfoBadge tone={item.riskScore >= 60 ? 'rose' : 'slate'}>
                          风险分 {item.riskScore}
                        </InfoBadge>
                      )}
                    </div>
                    <p className="break-all text-sm font-semibold text-slate-900">{item.eventType}</p>
                    <p className="break-all text-xs text-slate-500">
                      {item.userId ? `用户: ${item.userId} · ` : ''}
                      {item.ip ? `IP: ${item.ip} · ` : ''}
                      {item.message || ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
                    <span className="text-xs text-slate-400">
                      {new Date(item.createdAt).toLocaleString()}
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {item.userId && (
                        <button
                          type="button"
                          onClick={() => onInspectSubject('user', item.userId!)}
                          className={studioSecondaryButtonClassName}
                        >
                          <span>查用户</span>
                        </button>
                      )}
                      {item.ip && (
                        <button
                          type="button"
                          onClick={() => onInspectSubject('ip', item.ip!)}
                          className={studioSecondaryButtonClassName}
                        >
                          <span>查 IP</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}

            {stream === 'webhooks' &&
              webhookItems.map((item) => (
                <div
                  key={`${item.source}:${item.id}`}
                  className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-slate-50/80 p-4 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <InfoBadge tone="slate">{item.source}</InfoBadge>
                      <InfoBadge tone="sky">{item.provider}</InfoBadge>
                      {item.status && <InfoBadge tone="emerald">{item.status}</InfoBadge>}
                      {typeof item.signatureVerified === 'boolean' && (
                        <InfoBadge tone={item.signatureVerified ? 'emerald' : 'rose'}>
                          {item.signatureVerified ? '签名已校验' : '签名未通过'}
                        </InfoBadge>
                      )}
                    </div>
                    <p className="break-all text-sm font-semibold text-slate-900">{item.type}</p>
                    <p className="break-all text-xs text-slate-500">
                      {item.eventId ? `事件ID: ${item.eventId}` : ''}
                      {item.subject ? ` · ${item.subject}` : ''}
                      {typeof item.deliveryCount === 'number' ? ` · 投递 ${item.deliveryCount} 次` : ''}
                    </p>
                  </div>
                  <span className="shrink-0 text-xs text-slate-400">
                    {new Date(item.receivedAt).toLocaleString()}
                  </span>
                </div>
              ))}

            {stream === 'telemetry' &&
              telemetryItems.map((item) => (
                <div
                  key={`${item.source}:${item.id}`}
                  className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-slate-50/80 p-4 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <InfoBadge tone="teal">{item.source}</InfoBadge>
                      <InfoBadge tone={item.level === 'error' ? 'rose' : 'slate'}>{item.kind}</InfoBadge>
                      {typeof item.count === 'number' && item.count > 1 && (
                        <InfoBadge tone="amber">×{item.count}</InfoBadge>
                      )}
                    </div>
                    <p className="break-all text-sm font-medium text-slate-900">
                      {item.message || item.path || item.actorOrDevice || '遥测记录'}
                    </p>
                    <p className="break-all text-xs text-slate-500">
                      {item.path ? `路径: ${item.path} · ` : ''}
                      {item.traceId ? `traceId: ${item.traceId}` : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
                    <span className="text-xs text-slate-400">
                      {new Date(item.createdAt).toLocaleString()}
                    </span>
                    {item.traceId && (
                      <button
                        type="button"
                        onClick={() => onDrilldown(item.traceId!)}
                        className={studioSecondaryButtonClassName}
                      >
                        <FaLink className="shrink-0 text-xs" aria-hidden />
                        <span>下钻</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
          </div>
        </InfoPanel>
      )}
    </div>
  );
};

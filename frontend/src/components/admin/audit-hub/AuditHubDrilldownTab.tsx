import React, { useCallback, useEffect, useState } from 'react';
import { FaLink, FaSearch, FaSync, FaUserShield } from 'react-icons/fa';
import {
  auditHubApi,
  type DrilldownResponse,
  type HubTimelineEvent,
  type SubjectTimelineResponse,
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
  studioEyebrowClassName,
  studioFieldClassName,
  studioPillClassName,
  studioPrimaryButtonClassName,
  studioSubPanelClassName,
} from '@/components/studioTheme';

function categoryTone(category: HubTimelineEvent['category']): 'sky' | 'amber' | 'rose' | 'teal' | 'emerald' | 'slate' {
  switch (category) {
    case 'audit':
      return 'sky';
    case 'forensic':
    case 'hold':
      return 'amber';
    case 'security':
      return 'rose';
    case 'telemetry':
      return 'teal';
    case 'verification':
      return 'emerald';
    default:
      return 'slate';
  }
}

export const AuditHubDrilldownTab: React.FC<{
  initialRequestId?: string;
  initialSubject?: { scope: 'user' | 'ip' | 'fingerprint'; value: string } | null;
}> = ({ initialRequestId, initialSubject }) => {
  const [mode, setMode] = useState<'request' | 'subject'>(initialSubject ? 'subject' : 'request');
  const [requestId, setRequestId] = useState(initialRequestId ?? '');
  const [scope, setScope] = useState<'user' | 'ip' | 'fingerprint'>(initialSubject?.scope ?? 'user');
  const [subjectValue, setSubjectValue] = useState(initialSubject?.value ?? '');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [drilldownData, setDrilldownData] = useState<DrilldownResponse | null>(null);
  const [subjectData, setSubjectData] = useState<SubjectTimelineResponse | null>(null);

  const runDrilldown = useCallback(async (targetId: string) => {
    const cleaned = targetId.trim();
    if (!cleaned) return;
    setLoading(true);
    setError(null);
    try {
      const res = await auditHubApi.drilldown(cleaned);
      setDrilldownData(res);
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || '链路下钻查询失败');
    } finally {
      setLoading(false);
    }
  }, []);

  const runSubject = useCallback(async (targetScope: 'user' | 'ip' | 'fingerprint', targetValue: string) => {
    const cleaned = targetValue.trim();
    if (!cleaned) return;
    setLoading(true);
    setError(null);
    try {
      const res = await auditHubApi.getSubjectTimeline({ scope: targetScope, value: cleaned, limit: 120 });
      setSubjectData(res);
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || '主体时间线查询失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialRequestId) {
      setMode('request');
      setRequestId(initialRequestId);
      void runDrilldown(initialRequestId);
    }
  }, [initialRequestId, runDrilldown]);

  useEffect(() => {
    if (initialSubject) {
      setMode('subject');
      setScope(initialSubject.scope);
      setSubjectValue(initialSubject.value);
      void runSubject(initialSubject.scope, initialSubject.value);
    }
  }, [initialSubject, runSubject]);

  const activeEvents = mode === 'request' ? drilldownData?.events ?? [] : subjectData?.events ?? [];
  const activeCounts = mode === 'request' ? drilldownData?.sourceCounts ?? {} : subjectData?.sourceCounts ?? {};
  const activeErrors = mode === 'request' ? drilldownData?.sourceErrors ?? {} : subjectData?.sourceErrors ?? {};

  return (
    <div className="space-y-5">
      <InfoPanel>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setMode('request')} className={studioPillClassName(mode === 'request')}>
            <FaLink className="mr-1.5 inline" aria-hidden />
            requestId 跨系统下钻
          </button>
          <button type="button" onClick={() => setMode('subject')} className={studioPillClassName(mode === 'subject')}>
            <FaUserShield className="mr-1.5 inline" aria-hidden />
            主体时间线（用户 / IP / 指纹）
          </button>
        </div>

        {mode === 'request' ? (
          <div className="mt-4 flex flex-col gap-3 sm:flex-row">
            <input
              type="text"
              value={requestId}
              onChange={(e) => setRequestId(e.target.value)}
              placeholder="输入服务端 requestId 或前端上报的 traceId"
              className={`${studioFieldClassName} min-w-0 flex-1 py-2.5`}
            />
            <button
              type="button"
              disabled={loading || !requestId.trim()}
              onClick={() => void runDrilldown(requestId)}
              className={studioPrimaryButtonClassName}
            >
              {loading ? <FaSync className="shrink-0 animate-spin" aria-hidden /> : <FaSearch className="shrink-0" aria-hidden />}
              <span>开始下钻</span>
            </button>
          </div>
        ) : (
          <div className="mt-4 flex flex-col gap-3 sm:flex-row">
            <select
              value={scope}
              onChange={(e) => setScope(e.target.value as 'user' | 'ip' | 'fingerprint')}
              className={`${studioFieldClassName} sm:w-44 py-2.5`}
              aria-label="主体维度"
            >
              <option value="user">用户 ID</option>
              <option value="ip">IP 地址</option>
              <option value="fingerprint">设备指纹</option>
            </select>
            <input
              type="text"
              value={subjectValue}
              onChange={(e) => setSubjectValue(e.target.value)}
              placeholder="输入要调查的用户 ID / IP / 设备指纹"
              className={`${studioFieldClassName} min-w-0 flex-1 py-2.5`}
            />
            <button
              type="button"
              disabled={loading || !subjectValue.trim()}
              onClick={() => void runSubject(scope, subjectValue)}
              className={studioPrimaryButtonClassName}
            >
              {loading ? <FaSync className="shrink-0 animate-spin" aria-hidden /> : <FaSearch className="shrink-0" aria-hidden />}
              <span>查询时间线</span>
            </button>
          </div>
        )}
      </InfoPanel>

      {Object.keys(activeErrors).length > 0 && (
        <StudioErrorNote>
          部分数据源查询提示：
          {Object.entries(activeErrors)
            .map(([source, msg]) => ` ${source}（${msg}）`)
            .join('；')}
        </StudioErrorNote>
      )}

      {mode === 'subject' && subjectData && subjectData.activeHolds.length > 0 && (
        <InfoPanel>
          <p className={studioEyebrowClassName}>Active Legal Holds</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {subjectData.activeHolds.map((hold) => (
              <InfoBadge key={hold.id} tone="amber">
                案件 {hold.caseRef} · {hold.reason}（{hold.issuedBy}）
              </InfoBadge>
            ))}
          </div>
        </InfoPanel>
      )}

      {loading && <StudioLoadingState text="正在跨子系统串联时间线..." />}
      {!loading && error && (
        <StudioErrorState
          message={error}
          onRetry={() => (mode === 'request' ? void runDrilldown(requestId) : void runSubject(scope, subjectValue))}
        />
      )}

      {!loading && !error && (mode === 'request' ? drilldownData : subjectData) && (
        <>
          <div className="flex flex-wrap gap-2">
            {Object.entries(activeCounts).map(([source, count]) => (
              <InfoBadge key={source} tone={count > 0 ? 'sky' : 'slate'}>
                {source}: {count}
              </InfoBadge>
            ))}
          </div>

          {activeEvents.length === 0 ? (
            <StudioEmptyState message="未在关联数据源中命中记录，请核对编号或扩大排查范围。" />
          ) : (
            <InfoPanel>
              <div className="space-y-3">
                {activeEvents.map((event) => (
                  <div
                    key={`${event.source}:${event.id}:${event.createdAt}`}
                    className={studioSubPanelClassName}
                  >
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <InfoBadge tone={categoryTone(event.category)}>{event.category}</InfoBadge>
                          <InfoBadge tone="slate">{event.source}</InfoBadge>
                          {event.level === 'error' && <InfoBadge tone="rose">error</InfoBadge>}
                          {event.level === 'warn' && <InfoBadge tone="amber">warn</InfoBadge>}
                        </div>
                        <p className="break-all text-sm font-semibold text-slate-900">{event.title}</p>
                        <p className="break-all text-xs text-slate-500">
                          {event.actor ? `主体: ${event.actor} · ` : ''}
                          {event.ip ? `IP: ${event.ip} · ` : ''}
                          {event.requestId ? `requestId: ${event.requestId}` : ''}
                        </p>
                      </div>
                      <span className="shrink-0 text-xs text-slate-400">
                        {new Date(event.createdAt).toLocaleString()}
                      </span>
                    </div>
                    {event.detail && Object.keys(event.detail).length > 0 && (
                      <pre className="mt-3 max-h-40 overflow-auto rounded-2xl bg-slate-900/95 p-3 text-xs leading-5 text-slate-100">
                        {JSON.stringify(event.detail, null, 2)}
                      </pre>
                    )}
                  </div>
                ))}
              </div>
            </InfoPanel>
          )}
        </>
      )}
    </div>
  );
};

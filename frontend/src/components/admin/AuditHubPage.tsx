import React, { useCallback, useEffect, useState } from 'react';
import {
  FaChartBar,
  FaExchangeAlt,
  FaLink,
  FaListUl,
} from 'react-icons/fa';
import {
  auditHubApi,
  type AuditFallbackReplayResult,
  type AuditHubOverviewResponse,
} from '@/api/auditHub';
import { useAuth } from '@/hooks/useAuth';
import { StudioErrorState, StudioLoadingState } from '@/components/studioFeedback';
import {
  InfoBadge,
  InfoQueryHero,
  InfoQueryShell,
  studioPillClassName,
} from '@/components/studioTheme';
import { AuditHubCompareTab } from './audit-hub/AuditHubCompareTab';
import { AuditHubDrilldownTab } from './audit-hub/AuditHubDrilldownTab';
import { AuditHubOverviewTab } from './audit-hub/AuditHubOverviewTab';
import { AuditHubUnifiedTab } from './audit-hub/AuditHubUnifiedTab';

type HubTab = 'overview' | 'compare' | 'unified' | 'drilldown';

const AuditHubPage: React.FC = () => {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'superadmin';

  const [tab, setTab] = useState<HubTab>('overview');
  const [windowHours, setWindowHours] = useState(24);
  const [overview, setOverview] = useState<AuditHubOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [replaying, setReplaying] = useState(false);
  const [replayMessage, setReplayMessage] = useState<string | null>(null);
  const [replayError, setReplayError] = useState<string | null>(null);
  const [replayResult, setReplayResult] = useState<AuditFallbackReplayResult | null>(null);

  const [drilldownRequestId, setDrilldownRequestId] = useState<string | undefined>(undefined);
  const [inspectSubject, setInspectSubject] = useState<{
    scope: 'user' | 'ip' | 'fingerprint';
    value: string;
  } | null>(null);

  const loadOverview = useCallback(async (hours: number, isBackground = false) => {
    if (isBackground) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const data = await auditHubApi.getOverview(hours);
      setOverview(data);
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || '读取审计与遥测聚合大屏失败');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview(windowHours);
  }, [windowHours, loadOverview]);

  const handleReplayFallback = async () => {
    setReplaying(true);
    setReplayMessage(null);
    setReplayError(null);
    try {
      const res = await auditHubApi.replayFallback(500);
      setReplayResult(res.result);
      setReplayMessage(
        `重放完成：成功 ${res.result.replayed} 条，剩余 ${res.result.remaining} 条，格式异常 ${res.result.malformed} 条。`,
      );
      await loadOverview(windowHours, true);
    } catch (err: any) {
      setReplayError(err?.response?.data?.error || err?.message || '兜底文件重放失败');
    } finally {
      setReplaying(false);
    }
  };

  const openDrilldown = (reqId: string) => {
    setInspectSubject(null);
    setDrilldownRequestId(reqId);
    setTab('drilldown');
  };

  const openSubject = (scope: 'user' | 'ip' | 'fingerprint', value: string) => {
    setDrilldownRequestId(undefined);
    setInspectSubject({ scope, value });
    setTab('drilldown');
  };

  return (
    <InfoQueryShell maxWidthClassName="max-w-7xl">
      <div className="space-y-6">
        <InfoQueryHero
          eyebrow="Observability & Audit Hub"
          title="审计与遥测聚合大屏"
          description="一站式汇聚全站操作审计、取证哈希链、安全风控、防篡改、客户端遥测、Lumen 崩溃与 Webhook 事件，支持周期对比、统一检索、requestId 跨系统下钻与主体时间线调查。"
          icon={FaChartBar}
          tone="sky"
          meta={
            <>
              <InfoBadge tone="sky">全站聚合</InfoBadge>
              <InfoBadge tone={isSuperAdmin ? 'amber' : 'slate'}>
                {isSuperAdmin ? '超管视图（含取证链与重放）' : '管理员视图'}
              </InfoBadge>
            </>
          }
          actions={
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setTab('overview')} className={studioPillClassName(tab === 'overview')}>
                <FaChartBar className="mr-1.5 inline" aria-hidden />
                总览大屏
              </button>
              <button type="button" onClick={() => setTab('compare')} className={studioPillClassName(tab === 'compare')}>
                <FaExchangeAlt className="mr-1.5 inline" aria-hidden />
                对比查看
              </button>
              <button type="button" onClick={() => setTab('unified')} className={studioPillClassName(tab === 'unified')}>
                <FaListUl className="mr-1.5 inline" aria-hidden />
                统一检索
              </button>
              <button type="button" onClick={() => setTab('drilldown')} className={studioPillClassName(tab === 'drilldown')}>
                <FaLink className="mr-1.5 inline" aria-hidden />
                下钻与时间线
              </button>
            </div>
          }
        />

        {tab === 'overview' && (
          <>
            {loading && <StudioLoadingState text="正在聚合审计、安全与遥测指标..." />}
            {!loading && error && (
              <StudioErrorState message={error} onRetry={() => void loadOverview(windowHours)} />
            )}
            {!loading && !error && overview && (
              <AuditHubOverviewTab
                data={overview}
                windowHours={windowHours}
                onWindowChange={setWindowHours}
                onRefresh={() => void loadOverview(windowHours, true)}
                refreshing={refreshing}
                isSuperAdmin={isSuperAdmin}
                replaying={replaying}
                replayMessage={replayMessage}
                replayError={replayError}
                replayResult={replayResult}
                onReplayFallback={() => void handleReplayFallback()}
              />
            )}
          </>
        )}

        {tab === 'compare' && <AuditHubCompareTab />}

        {tab === 'unified' && (
          <AuditHubUnifiedTab
            onDrilldown={openDrilldown}
            onInspectSubject={openSubject}
          />
        )}

        {tab === 'drilldown' && (
          <AuditHubDrilldownTab
            initialRequestId={drilldownRequestId}
            initialSubject={inspectSubject}
          />
        )}
      </div>
    </InfoQueryShell>
  );
};

export default AuditHubPage;

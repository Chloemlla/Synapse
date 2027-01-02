import React from 'react';
import {
  FaBug,
  FaCheckCircle,
  FaDatabase,
  FaExclamationTriangle,
  FaGavel,
  FaHeartbeat,
  FaLayerGroup,
  FaPlay,
  FaShieldAlt,
  FaSync,
} from 'react-icons/fa';
import type {
  AuditFallbackReplayResult,
  AuditHubMetricDelta,
  AuditHubOverviewResponse,
} from '@/api/auditHub';
import {
  StudioEmptyState,
  StudioErrorNote,
  StudioSuccessNote,
} from '@/components/studioFeedback';
import {
  InfoBadge,
  InfoMetricCard,
  InfoPanel,
  studioDarkPanelClassName,
  studioEyebrowClassName,
  studioPillClassName,
  studioSecondaryButtonClassName,
  studioSubPanelClassName,
} from '@/components/studioTheme';

const WINDOW_OPTIONS = [
  { hours: 24, label: '近 24 小时' },
  { hours: 168, label: '近 7 天' },
  { hours: 720, label: '近 30 天' },
];

const TELEMETRY_KIND_LABELS: Record<string, string> = {
  console: '控制台',
  'window-error': '页面异常',
  'unhandled-rejection': '未处理 Promise',
  resource: '资源加载',
  'security-policy': '安全策略',
  network: '接口失败',
  verification: '人机验证',
  performance: '性能',
  navigation: '路由切换',
  lifecycle: '生命周期',
  manual: '手动上报',
};

function formatDeltaBadge(delta?: AuditHubMetricDelta): string | undefined {
  if (!delta) return undefined;
  const sign = delta.delta > 0 ? '+' : '';
  const pct =
    delta.deltaPercent === null
      ? '新增'
      : `${delta.delta > 0 ? '+' : ''}${delta.deltaPercent}%`;
  return `较上周期 ${sign}${delta.delta}（${pct}）`;
}

function barPercent(value: number, max: number): string {
  if (max <= 0 || value <= 0) return '0%';
  return `${Math.max(4, Math.min(100, Math.round((value / max) * 100)))}%`;
}

export const AuditHubOverviewTab: React.FC<{
  data: AuditHubOverviewResponse;
  windowHours: number;
  onWindowChange: (hours: number) => void;
  onRefresh: () => void;
  refreshing: boolean;
  isSuperAdmin: boolean;
  replaying: boolean;
  replayMessage: string | null;
  replayError: string | null;
  onReplayFallback: () => void;
  replayResult?: AuditFallbackReplayResult | null;
}> = ({
  data,
  windowHours,
  onWindowChange,
  onRefresh,
  refreshing,
  isSuperAdmin,
  replaying,
  replayMessage,
  replayError,
  onReplayFallback,
}) => {
  const current = data.current;
  const deltaByKey = new Map(data.deltas.map((item) => [item.key, item]));
  const errorEntries = Object.entries(data.sourceErrors ?? {});

  const maxTrend = Math.max(
    1,
    ...data.trend.map((b) => Math.max(b.auditTotal, b.securityTotal + b.telemetryErrors)),
  );
  const maxModule = Math.max(1, ...(current?.byModule.map((m) => m.count) ?? [0]));
  const maxTelKind = Math.max(1, ...(current?.byTelemetryKind.map((k) => k.count) ?? [0]));

  return (
    <div className="space-y-6">
      {/* 窗口切换与刷新条 */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {WINDOW_OPTIONS.map((opt) => (
            <button
              key={opt.hours}
              type="button"
              onClick={() => onWindowChange(opt.hours)}
              className={studioPillClassName(windowHours === opt.hours)}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          className={studioSecondaryButtonClassName}
        >
          <FaSync className={refreshing ? 'shrink-0 animate-spin' : 'shrink-0'} aria-hidden />
          <span>{refreshing ? '刷新中...' : '刷新大屏'}</span>
        </button>
      </div>

      {errorEntries.length > 0 && (
        <StudioErrorNote>
          部分数据源读取异常（不影响其余数据展示）：
          {errorEntries.map(([source, msg]) => ` ${source}（${msg}）`).join('；')}
        </StudioErrorNote>
      )}

      {!data.dbReady || !current ? (
        <StudioEmptyState message="当前数据库未连接，暂时无法读取聚合统计指标。" />
      ) : (
        <>
          {/* 核心 KPI 大屏矩阵 */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <InfoMetricCard
              label="操作审计总请求"
              value={current.auditTotal.toLocaleString()}
              detail={`成功率 ${current.auditSuccessRate}% · 均耗 ${current.auditAvgDurationMs}ms · 峰值 ${current.auditMaxDurationMs}ms`}
              icon={FaLayerGroup}
              tone="sky"
            />
            <InfoMetricCard
              label="审计失败 / 异常"
              value={current.auditFailures.toLocaleString()}
              detail={formatDeltaBadge(deltaByKey.get('auditFailures'))}
              icon={FaExclamationTriangle}
              tone={current.auditFailures > 0 ? 'rose' : 'emerald'}
            />
            <InfoMetricCard
              label="安全风控 & 篡改"
              value={(
                current.securityEventsTotal +
                current.tamperEventsTotal +
                current.ecoenchantsRiskTotal
              ).toLocaleString()}
              detail={`风控 ${current.securityEventsTotal} · 篡改 ${current.tamperEventsTotal} · Eco ${current.ecoenchantsRiskTotal}`}
              icon={FaShieldAlt}
              tone="amber"
            />
            <InfoMetricCard
              label="客户端遥测 & 崩溃"
              value={(current.clientTelemetryTotal + current.lumenCrashTotal).toLocaleString()}
              detail={`前端错误 ${current.clientTelemetryErrors} · Lumen 崩溃 ${current.lumenCrashTotal}`}
              icon={FaBug}
              tone={current.clientTelemetryErrors + current.lumenCrashTotal > 0 ? 'rose' : 'teal'}
            />
            <InfoMetricCard
              label="EcoEnchants 审计 / 链"
              value={(current.ecoenchantsAuditTotal + current.ecoenchantsOpsTotal).toLocaleString()}
              detail={`常规 ${current.ecoenchantsAuditTotal} · 哈希链运维 ${current.ecoenchantsOpsTotal}`}
              icon={FaDatabase}
              tone="slate"
            />
            <InfoMetricCard
              label="Lumen 动作 / 遥测"
              value={(
                current.lumenAdminActionsTotal +
                current.lumenLifecycleTotal +
                current.lumenTelemetryUploadsTotal
              ).toLocaleString()}
              detail={`管理 ${current.lumenAdminActionsTotal} · 生命周期 ${current.lumenLifecycleTotal} · 上传 ${current.lumenTelemetryUploadsTotal}`}
              icon={FaHeartbeat}
              tone="teal"
            />
            <InfoMetricCard
              label="Webhook & 验证链路"
              value={(
                current.webhookTotal +
                current.ecoenchantsWebhookTotal +
                current.shcTracesTotal
              ).toLocaleString()}
              detail={`Webhook ${current.webhookTotal + current.ecoenchantsWebhookTotal} · 验证失败 ${current.shcTracesFailed}/${current.shcTracesTotal}`}
              icon={FaCheckCircle}
              tone="sky"
            />
            <InfoMetricCard
              label="生效中法律保留"
              value={data.activeLegalHolds.toLocaleString()}
              detail={
                current.forensicTotal !== null
                  ? `周期内取证审计 ${current.forensicTotal} 条`
                  : '取证审计计数仅超管可见'
              }
              icon={FaGavel}
              tone="amber"
            />
          </div>

          {/* 趋势大屏面板 */}
          <div className={studioDarkPanelClassName}>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-slate-400">
                  Unified Trend Stream
                </p>
                <h2 className="mt-1 text-lg font-semibold text-white">审计 / 安全 / 客户端报错分桶趋势</h2>
              </div>
              <div className="flex flex-wrap gap-3 text-xs text-slate-300">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-sky-400" aria-hidden />
                  审计请求
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-rose-400" aria-hidden />
                  审计失败
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-amber-400" aria-hidden />
                  安全事件
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" aria-hidden />
                  遥测错误
                </span>
              </div>
            </div>

            {data.trend.length === 0 ? (
              <p className="mt-6 text-sm text-slate-400">当前时间窗内暂无分桶趋势数据。</p>
            ) : (
              <div className="mt-6 grid grid-cols-[repeat(auto-fit,minmax(52px,1fr))] gap-2">
                {data.trend.map((bucket) => (
                  <div
                    key={bucket.bucketStart}
                    className="flex min-w-0 flex-col items-center gap-2 rounded-2xl bg-slate-800/70 p-2"
                    title={`${bucket.label} | 审计 ${bucket.auditTotal} | 失败 ${bucket.auditFailures} | 安全 ${bucket.securityTotal} | 遥测错误 ${bucket.telemetryErrors}`}
                  >
                    <div className="flex h-24 w-full items-end justify-center gap-1">
                      <div
                        className="w-1.5 rounded-t bg-sky-400"
                        style={{ height: barPercent(bucket.auditTotal, maxTrend) }}
                      />
                      <div
                        className="w-1.5 rounded-t bg-rose-400"
                        style={{ height: barPercent(bucket.auditFailures, maxTrend) }}
                      />
                      <div
                        className="w-1.5 rounded-t bg-amber-400"
                        style={{ height: barPercent(bucket.securityTotal, maxTrend) }}
                      />
                      <div
                        className="w-1.5 rounded-t bg-emerald-400"
                        style={{ height: barPercent(bucket.telemetryErrors, maxTrend) }}
                      />
                    </div>
                    <span className="w-full truncate text-center text-[10px] text-slate-400">
                      {bucket.label}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 分布拆解 */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <InfoPanel>
              <p className={studioEyebrowClassName}>Module Distribution</p>
              <h3 className="mt-1 text-base font-semibold text-slate-900">操作审计 Top 模块</h3>
              <div className="mt-4 space-y-3">
                {current.byModule.length === 0 ? (
                  <p className="text-sm text-slate-500">该时间窗内无模块分布数据。</p>
                ) : (
                  current.byModule.map((item) => (
                    <div key={item.key} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="min-w-0 flex-1 truncate font-medium text-slate-700">
                          {item.key}
                        </span>
                        <span className="shrink-0 font-semibold text-slate-900">
                          {item.count.toLocaleString()}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-sky-500"
                          style={{ width: barPercent(item.count, maxModule) }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </InfoPanel>

            <InfoPanel>
              <p className={studioEyebrowClassName}>Client Telemetry Kinds</p>
              <h3 className="mt-1 text-base font-semibold text-slate-900">客户端遥测分类分布</h3>
              <div className="mt-4 space-y-3">
                {current.byTelemetryKind.length === 0 ? (
                  <p className="text-sm text-slate-500">该时间窗内无客户端遥测事件。</p>
                ) : (
                  current.byTelemetryKind.map((item) => (
                    <div key={item.key} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="min-w-0 flex-1 truncate font-medium text-slate-700">
                          {TELEMETRY_KIND_LABELS[item.key] || item.key}
                        </span>
                        <span className="shrink-0 font-semibold text-slate-900">
                          {item.count.toLocaleString()}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-teal-500"
                          style={{ width: barPercent(item.count, maxTelKind) }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </InfoPanel>
          </div>

          {/* 兜底队列与取证哈希链健康 */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <InfoPanel>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className={studioEyebrowClassName}>Fallback Queue</p>
                  <h3 className="mt-1 text-base font-semibold text-slate-900">审计兜底文件状态</h3>
                  <p className="mt-1 break-all text-xs text-slate-500">{data.fallback.filePath}</p>
                </div>
                <InfoBadge tone={data.fallback.pendingLines > 0 ? 'amber' : 'emerald'}>
                  {data.fallback.pendingLines > 0
                    ? `待重放 ${data.fallback.pendingLines} 条`
                    : '队列为空'}
                </InfoBadge>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
                <div className={studioSubPanelClassName}>
                  <span className="text-slate-500">文件大小</span>
                  <div className="mt-1 font-semibold text-slate-900">
                    {data.fallback.sizeBytes.toLocaleString()} B
                  </div>
                </div>
                <div className={studioSubPanelClassName}>
                  <span className="text-slate-500">最早滞留时间</span>
                  <div className="mt-1 break-words font-semibold text-slate-900">
                    {data.fallback.oldestFallbackAt
                      ? new Date(data.fallback.oldestFallbackAt).toLocaleString()
                      : '无'}
                  </div>
                </div>
              </div>
              {replayMessage && <StudioSuccessNote className="mt-3">{replayMessage}</StudioSuccessNote>}
              {replayError && <StudioErrorNote className="mt-3">{replayError}</StudioErrorNote>}
              {isSuperAdmin && (
                <div className="mt-4 flex justify-end">
                  <button
                    type="button"
                    disabled={replaying || data.fallback.pendingLines === 0}
                    onClick={onReplayFallback}
                    className={studioSecondaryButtonClassName}
                  >
                    <FaPlay className="shrink-0 text-xs" aria-hidden />
                    <span>{replaying ? '重放中...' : '立即重放兜底队列'}</span>
                  </button>
                </div>
              )}
            </InfoPanel>

            <InfoPanel>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className={studioEyebrowClassName}>Integrity & Plugins</p>
                  <h3 className="mt-1 text-base font-semibold text-slate-900">取证哈希链与保全插件</h3>
                </div>
                {data.forensicChain ? (
                  <InfoBadge tone={data.forensicChain.ok ? 'emerald' : 'rose'}>
                    {data.forensicChain.ok ? '哈希链完好' : '检测到异常'}
                  </InfoBadge>
                ) : (
                  <InfoBadge tone="slate">{isSuperAdmin ? '未返回' : '仅超管校验'}</InfoBadge>
                )}
              </div>
              {data.forensicChain && (
                <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
                  <div className={studioSubPanelClassName}>
                    <span className="text-slate-500">已校验 / 跳过存量</span>
                    <div className="mt-1 font-semibold text-slate-900">
                      {data.forensicChain.checked} / {data.forensicChain.skippedLegacy}
                    </div>
                  </div>
                  <div className={studioSubPanelClassName}>
                    <span className="text-slate-500">当前链头 Seq</span>
                    <div className="mt-1 font-semibold text-slate-900">
                      {data.forensicChain.headSeq ?? '无'}
                    </div>
                  </div>
                </div>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                {data.snapshotProviders.map((provider) => (
                  <InfoBadge key={provider.id} tone="sky">
                    插件: {provider.label}
                  </InfoBadge>
                ))}
                <InfoBadge tone="slate">
                  保留策略登记表: {data.retentionRegistry.length} 个集合
                </InfoBadge>
              </div>
            </InfoPanel>
          </div>
        </>
      )}
    </div>
  );
};

import React, { useCallback, useEffect, useState } from 'react';
import { FaExchangeAlt, FaSync } from 'react-icons/fa';
import { auditHubApi, type AuditHubCompareResponse } from '@/api/auditHub';
import {
  StudioEmptyState,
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
} from '@/components/studioTheme';

function formatIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function getPresetRanges(preset: 'today' | '7d' | '30d') {
  const now = new Date();
  if (preset === 'today') {
    const yesterday = new Date(now.getTime() - 24 * 3600_000);
    return {
      aStart: formatIsoDate(now),
      aEnd: formatIsoDate(now),
      bStart: formatIsoDate(yesterday),
      bEnd: formatIsoDate(yesterday),
    };
  }
  const days = preset === '7d' ? 7 : 30;
  const aEnd = now;
  const aStart = new Date(now.getTime() - (days - 1) * 24 * 3600_000);
  const bEnd = new Date(aStart.getTime() - 24 * 3600_000);
  const bStart = new Date(bEnd.getTime() - (days - 1) * 24 * 3600_000);
  return {
    aStart: formatIsoDate(aStart),
    aEnd: formatIsoDate(aEnd),
    bStart: formatIsoDate(bStart),
    bEnd: formatIsoDate(bEnd),
  };
}

function deltaTone(delta: number, group: string): 'emerald' | 'rose' | 'slate' | 'amber' {
  if (delta === 0) return 'slate';
  if (group === 'security') return delta > 0 ? 'rose' : 'emerald';
  return delta > 0 ? 'amber' : 'emerald';
}

export const AuditHubCompareTab: React.FC = () => {
  const initial = getPresetRanges('7d');
  const [preset, setPreset] = useState<'today' | '7d' | '30d' | 'custom'>('7d');
  const [aStart, setAStart] = useState(initial.aStart);
  const [aEnd, setAEnd] = useState(initial.aEnd);
  const [bStart, setBStart] = useState(initial.bStart);
  const [bEnd, setBEnd] = useState(initial.bEnd);
  const [data, setData] = useState<AuditHubCompareResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runCompare = useCallback(async (params: { aStart: string; aEnd: string; bStart: string; bEnd: string }) => {
    setLoading(true);
    setError(null);
    try {
      const res = await auditHubApi.compareWindows(params);
      setData(res);
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || '时间窗对比查询失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void runCompare({ aStart, aEnd, bStart, bEnd });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyPreset = (next: 'today' | '7d' | '30d') => {
    const r = getPresetRanges(next);
    setPreset(next);
    setAStart(r.aStart);
    setAEnd(r.aEnd);
    setBStart(r.bStart);
    setBEnd(r.bEnd);
    void runCompare(r);
  };

  return (
    <div className="space-y-6">
      <InfoPanel>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 flex-1 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => applyPreset('today')} className={studioPillClassName(preset === 'today')}>
                今日 vs 昨日
              </button>
              <button type="button" onClick={() => applyPreset('7d')} className={studioPillClassName(preset === '7d')}>
                近 7 天 vs 前 7 天
              </button>
              <button type="button" onClick={() => applyPreset('30d')} className={studioPillClassName(preset === '30d')}>
                近 30 天 vs 前 30 天
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="block text-xs text-slate-500">
                周期 A 起始（当前）
                <input
                  type="date"
                  value={aStart}
                  onChange={(e) => { setPreset('custom'); setAStart(e.target.value); }}
                  className={`${studioFieldClassName} mt-1 py-2`}
                />
              </label>
              <label className="block text-xs text-slate-500">
                周期 A 结束
                <input
                  type="date"
                  value={aEnd}
                  onChange={(e) => { setPreset('custom'); setAEnd(e.target.value); }}
                  className={`${studioFieldClassName} mt-1 py-2`}
                />
              </label>
              <label className="block text-xs text-slate-500">
                周期 B 起始（基线）
                <input
                  type="date"
                  value={bStart}
                  onChange={(e) => { setPreset('custom'); setBStart(e.target.value); }}
                  className={`${studioFieldClassName} mt-1 py-2`}
                />
              </label>
              <label className="block text-xs text-slate-500">
                周期 B 结束
                <input
                  type="date"
                  value={bEnd}
                  onChange={(e) => { setPreset('custom'); setBEnd(e.target.value); }}
                  className={`${studioFieldClassName} mt-1 py-2`}
                />
              </label>
            </div>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void runCompare({ aStart, aEnd, bStart, bEnd })}
            className={studioPrimaryButtonClassName}
          >
            {loading ? <FaSync className="shrink-0 animate-spin" aria-hidden /> : <FaExchangeAlt className="shrink-0" aria-hidden />}
            <span>执行对比</span>
          </button>
        </div>
      </InfoPanel>

      {loading && <StudioLoadingState text="正在并行聚合两个时间窗的数据..." />}
      {!loading && error && (
        <StudioErrorState message={error} onRetry={() => void runCompare({ aStart, aEnd, bStart, bEnd })} />
      )}
      {!loading && !error && data && !data.dbReady && (
        <StudioEmptyState message="数据库暂不可用，无法执行时间窗对比。" />
      )}

      {!loading && !error && data && data.dbReady && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
          <InfoPanel className="xl:col-span-2">
            <p className={studioEyebrowClassName}>Period A vs Period B</p>
            <h3 className="mt-1 text-base font-semibold text-slate-900">全量指标对比明细</h3>
            <div className="mt-4 overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                <thead>
                  <tr className="text-xs uppercase tracking-wider text-slate-500">
                    <th className="py-2 pr-4 font-semibold">指标</th>
                    <th className="px-3 py-2 text-right font-semibold">周期 A</th>
                    <th className="px-3 py-2 text-right font-semibold">周期 B</th>
                    <th className="pl-3 py-2 text-right font-semibold">差值 / 幅度</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.deltas.map((row) => (
                    <tr key={row.key}>
                      <td className="py-2.5 pr-4">
                        <div className="font-medium text-slate-900">{row.label}</div>
                        <div className="text-[11px] uppercase text-slate-400">{row.group}</div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold text-slate-900">
                        {row.current.toLocaleString()}
                      </td>
                      <td className="px-3 py-2.5 text-right text-slate-500">
                        {row.previous.toLocaleString()}
                      </td>
                      <td className="pl-3 py-2.5 text-right">
                        <InfoBadge tone={deltaTone(row.delta, row.group)}>
                          {row.delta > 0 ? `+${row.delta}` : row.delta}
                          {row.deltaPercent === null ? ' (新增)' : ` (${row.delta > 0 ? '+' : ''}${row.deltaPercent}%)`}
                        </InfoBadge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </InfoPanel>

          <InfoPanel>
            <p className={studioEyebrowClassName}>Module Delta</p>
            <h3 className="mt-1 text-base font-semibold text-slate-900">变化最大审计模块</h3>
            <div className="mt-4 space-y-2.5">
              {data.moduleDiff.length === 0 ? (
                <p className="text-sm text-slate-500">两个周期均无模块调用记录。</p>
              ) : (
                data.moduleDiff.slice(0, 12).map((item) => (
                  <div
                    key={item.module}
                    className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-slate-50/80 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold text-slate-800">{item.module}</div>
                      <div className="text-slate-500">
                        A: {item.countA} · B: {item.countB}
                      </div>
                    </div>
                    <InfoBadge tone={item.delta === 0 ? 'slate' : item.delta > 0 ? 'amber' : 'emerald'}>
                      {item.delta > 0 ? `+${item.delta}` : item.delta}
                    </InfoBadge>
                  </div>
                ))
              )}
            </div>
          </InfoPanel>
        </div>
      )}
    </div>
  );
};

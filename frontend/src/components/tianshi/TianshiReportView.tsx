import React, { useCallback, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  FaCheckCircle,
  FaChevronDown,
  FaCompass,
  FaDownload,
  FaLightbulb,
  FaRedo,
  FaTimesCircle,
} from 'react-icons/fa';
import { cn } from '../../utils/cn';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { InfoBadge, studioPrimaryButtonClassName, studioSecondaryButtonClassName } from '../studioTheme';
import { StudioErrorNote } from '../studioFeedback';
import type { TianshiAlmanac, TianshiReport } from '../../api/tianshi';
import { TianshiRadar } from './TianshiRadar';
import { ShareCard } from './ShareCard';
import {
  TianshiRule,
  tianshiChipActiveClassName,
  tianshiChipClassName,
  tianshiChipIdleClassName,
  tianshiGhostButtonClassName,
  tianshiInsetClassName,
  tianshiPaperClassName,
  tianshiSerifFont,
  tianshiSunkClassName,
} from './theme';

export interface TianshiReportViewProps {
  report: TianshiReport;
  almanac: TianshiAlmanac | null;
  mastery: Record<string, { confirmed: number; suspected: number }> | null;
  onRemedy: (cardId: string, misconceptionId?: string) => void;
  onRestart: () => void;
  /** 变式复测：按命中的误概念重新组卷。 */
  onRetest?: () => void;
  retestBusy?: boolean;
  /** 当前报告是不是复测卷的结果。 */
  isRetest?: boolean;
  /** 复测卷里因为无变式可用而沿用的原题（报告里要显式标注，不能冒充新题）。 */
  repeatItemIds?: string[];
}

function Stat({ label, value, detail, tone }: { label: string; value: string; detail: string; tone: 'ink' | 'rose' | 'amber' }) {
  const toneClass =
    tone === 'rose'
      ? 'border-rose-200 bg-rose-50/70 text-rose-800'
      : tone === 'amber'
        ? 'border-amber-200 bg-amber-50/70 text-amber-800'
        : 'border-slate-200 bg-slate-50/70 text-slate-800';
  return (
    <div className={cn('flex flex-col justify-between gap-2.5 rounded-2xl border px-4 py-3.5', toneClass)}>
      <p className="text-xs font-semibold tracking-[0.16em] opacity-80">{label}</p>
      <p className="text-3xl font-semibold leading-none" style={{ fontFamily: tianshiSerifFont }}>
        {value}
      </p>
      <p className="text-xs opacity-80">{detail}</p>
    </div>
  );
}

export function TianshiReportView({
  report,
  almanac,
  mastery,
  onRemedy,
  onRestart,
  onRetest,
  retestBusy = false,
  isRetest = false,
  repeatItemIds = [],
}: TianshiReportViewProps) {
  const reduced = useReducedMotion();
  const repeatSet = useMemo(() => new Set(repeatItemIds), [repeatItemIds]);
  const shareRef = useRef<HTMLDivElement | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [showShare, setShowShare] = useState(false);
  const [onlyWrong, setOnlyWrong] = useState(false);
  const [findingFilter, setFindingFilter] = useState<'all' | 'confirmed' | 'suspected'>('all');

  const confirmed = useMemo(() => report.misconceptions.filter((item) => item.status === 'confirmed'), [report.misconceptions]);
  const suspected = useMemo(() => report.misconceptions.filter((item) => item.status === 'suspected'), [report.misconceptions]);
  const accuracyPercent = Math.round(report.accuracy * 100);

  const visibleMisconceptions = useMemo(() => {
    if (findingFilter === 'all') return report.misconceptions;
    return report.misconceptions.filter((item) => item.status === findingFilter);
  }, [findingFilter, report.misconceptions]);

  const shareUrl = useMemo(() => {
    if (typeof window === 'undefined') return '/tianshi';
    return `${window.location.origin}/tianshi`;
  }, []);

  const visibleResults = onlyWrong ? report.results.filter((result) => !result.correct) : report.results;

  const exportPng = useCallback(async () => {
    if (!shareRef.current) return;
    setExporting(true);
    setExportError(null);
    try {
      // 重依赖动态引入：首屏闭包里不出现 html2canvas。
      const { default: html2canvas } = await import('html2canvas');
      const canvas = await html2canvas(shareRef.current, { scale: 2, backgroundColor: '#ffffff', useCORS: true });
      const link = document.createElement('a');
      link.download = `tianshi-${report.correct}-${report.total}.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();
    } catch {
      setExportError('分享卡导出失败，可以截图保存本页。');
    } finally {
      setExporting(false);
    }
  }, [report.correct, report.total]);

  return (
    <div className="space-y-7">
      {isRetest && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs leading-5 text-amber-800">
          这是变式复测的结果。对照上一份报告，看命中的误解是否减少；沿用原题的题目标了「原题重复」。
        </div>
      )}

      <div className="grid gap-3.5 sm:grid-cols-3">
        <Stat label="正确率" value={`${accuracyPercent}%`} detail={`${report.correct} / ${report.total} 题`} tone="ink" />
        <Stat label="确认误解" value={String(confirmed.length)} detail="两个题面都命中" tone="rose" />
        <Stat label="疑似误解" value={String(suspected.length)} detail="只命中一次" tone="amber" />
      </div>

      <TianshiRule />

      <div className="grid gap-4 lg:grid-cols-2">
        <div className={cn(tianshiPaperClassName, 'p-4')}>
          <p className="mb-2.5 text-xs font-semibold tracking-[0.16em] text-slate-500">五域掌握度</p>
          <TianshiRadar data={report.byDomain} />
        </div>

        <div className={cn(tianshiPaperClassName, 'space-y-3 p-4')}>
          <p className="text-xs font-semibold tracking-[0.16em] text-slate-500">分域明细</p>
          {report.byDomain.map((domain) => {
            const ratio = domain.total ? domain.correct / domain.total : 0;
            const percent = Math.round(ratio * 100);
            const barColor =
              percent >= 80 ? 'bg-emerald-600' : percent >= 50 ? 'bg-amber-500' : 'bg-rose-600';
            return (
              <div key={domain.domain} className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[13px] text-slate-600">
                  <span className="min-w-0 truncate">{domain.label}</span>
                  <span className="shrink-0 tabular-nums">
                    <span className="font-semibold text-slate-800">{percent}%</span>
                    <span className="ml-2 text-xs text-slate-400">
                      {domain.correct} / {domain.total}
                    </span>
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                  <motion.div
                    className={cn('h-full rounded-full', barColor)}
                    initial={reduced ? false : { width: 0 }}
                    animate={{ width: `${ratio * 100}%` }}
                    transition={{ duration: reduced ? 0 : 0.45, ease: 'easeOut' }}
                  />
                </div>
              </div>
            );
          })}
          {report.remedyCardIds.length > 0 && (
            <button
              type="button"
              className={cn(studioPrimaryButtonClassName, 'mt-2 w-full justify-center')}
              onClick={() => onRemedy(report.remedyCardIds[0])}
            >
              <FaLightbulb className="h-3.5 w-3.5" />
              先补影响面最大的那一条
            </button>
          )}
        </div>
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-xs font-semibold tracking-[0.16em] text-slate-500">误概念画像</p>
          <p className="text-xs text-slate-400">按影响面排序；先补确认项，再看疑似项</p>
        </div>

        {report.misconceptions.length > 0 && (
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="筛选误概念">
            {(
              [
                { id: 'all', label: `全部 (${report.misconceptions.length})` },
                { id: 'confirmed', label: `仅确认 (${confirmed.length})` },
                { id: 'suspected', label: `仅疑似 (${suspected.length})` },
              ] as const
            ).map((item) => {
              const selected = findingFilter === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setFindingFilter(item.id)}
                  className={cn(
                    tianshiChipClassName,
                    'min-h-8 px-3 py-1 text-xs tabular-nums',
                    selected ? tianshiChipActiveClassName : tianshiChipIdleClassName,
                  )}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        )}

        {report.misconceptions.length === 0 && (
          <div className={cn(tianshiSunkClassName, 'p-4 text-sm leading-6 text-slate-600')}>
            这一轮没有命中已登记的误概念。可以再做一遍，或者看下面的逐题回顾。
          </div>
        )}

        {report.misconceptions.length > 0 && visibleMisconceptions.length === 0 && (
          <div className={cn(tianshiSunkClassName, 'p-4 text-sm leading-6 text-slate-500')}>
            当前筛选下没有误解条目。
          </div>
        )}

        {visibleMisconceptions.map((finding, findingIndex) => (
          <motion.div
            key={finding.id}
            initial={reduced ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={reduced ? { duration: 0 } : { delay: Math.min(findingIndex * 0.03, 0.24) }}
            className={cn(
              tianshiPaperClassName,
              'border-l-4 p-4 sm:p-5',
              finding.status === 'confirmed' ? 'border-l-rose-600' : 'border-l-amber-500',
            )}
          >
            <div className="flex flex-wrap items-center gap-2.5">
              <span
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-2xl border border-slate-300 text-[11px] font-semibold text-slate-500"
                style={{ fontFamily: tianshiSerifFont }}
                aria-hidden
              >
                {findingIndex + 1}
              </span>
              <InfoBadge tone={finding.status === 'confirmed' ? 'rose' : 'amber'}>
                {finding.status === 'confirmed' ? '确认' : '疑似'}
              </InfoBadge>
              <span className="text-[11px] tracking-[0.12em] text-slate-400">{finding.id}</span>
              {mastery?.[finding.id] && (
                <span className="text-xs text-slate-400 tabular-nums">
                  累计：确认 {mastery[finding.id].confirmed} 次 / 疑似 {mastery[finding.id].suspected} 次
                </span>
              )}
            </div>
            <p className="mt-2.5 break-words text-[15px] font-semibold text-slate-900" style={{ fontFamily: tianshiSerifFont }}>
              {finding.label}
            </p>
            <p className="mt-1.5 break-words text-[13px] leading-7 text-slate-600">{finding.correction}</p>
            <button
              type="button"
              className={cn(studioSecondaryButtonClassName, 'mt-3')}
              onClick={() => onRemedy(finding.knowledgeCardId, finding.id)}
            >
              <FaLightbulb className="h-3 w-3" />
              去补这一条
            </button>
          </motion.div>
        ))}
      </div>

      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold tracking-[0.16em] text-slate-500">逐题回顾</p>
          <button
            type="button"
            className={tianshiGhostButtonClassName}
            onClick={() => setOnlyWrong((value) => !value)}
            aria-pressed={onlyWrong}
          >
            {onlyWrong ? '看全部题' : `只看错题（${report.results.filter((item) => !item.correct).length}）`}
          </button>
        </div>

        {visibleResults.length === 0 && (
          <div className={cn(tianshiSunkClassName, 'p-4 text-sm text-slate-600')}>没有错题，这一轮全对。</div>
        )}

        {visibleResults.map((result) => (
          <details key={result.itemId} className={cn(tianshiSunkClassName, 'group p-4')}>
            <summary className="flex cursor-pointer list-none items-start justify-between gap-2 text-sm font-medium text-slate-800">
              <span className="flex min-w-0 flex-1 items-start gap-2">
                {result.correct ? (
                  <FaCheckCircle className="mt-1 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                ) : (
                  <FaTimesCircle className="mt-1 h-3.5 w-3.5 shrink-0 text-rose-600" />
                )}
                <span className="min-w-0 break-words">
                  {result.stem}
                  {repeatSet.has(result.itemId) && (
                    <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                      原题重复
                    </span>
                  )}
                </span>
              </span>
              <FaChevronDown
                className="mt-1 h-3 w-3 shrink-0 text-slate-400 transition-transform duration-200 group-open:rotate-180"
                aria-hidden
              />
            </summary>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {!result.correct && (
                <span className="inline-flex items-center rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700">
                  你的选择 {result.chosenOptionId ?? '未答'}
                </span>
              )}
              <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                正确答案 {result.answerOptionId}
              </span>
            </div>
            <p className="mt-2.5 break-words text-[13px] leading-7 text-slate-600">{result.explain}</p>
            <p className="mt-2 break-words text-xs text-slate-400">出处：{result.sources.join('；')}</p>
            {!result.correct && (
              <button
                type="button"
                className={cn(studioSecondaryButtonClassName, 'mt-3')}
                onClick={() => onRemedy(result.knowledgeCardId, result.misconceptionId)}
              >
                看这一条的知识卡
              </button>
            )}
          </details>
        ))}
      </div>

      <div className="flex flex-wrap gap-3">
        {onRetest && !isRetest && (
          <button
            type="button"
            className={studioPrimaryButtonClassName}
            onClick={onRetest}
            disabled={retestBusy || report.misconceptions.length === 0}
          >
            <FaCompass className="h-3.5 w-3.5" />
            {retestBusy ? '正在组卷…' : '针对这些误解做 10 题复测'}
          </button>
        )}
        <button
          type="button"
          className={isRetest ? studioPrimaryButtonClassName : studioSecondaryButtonClassName}
          onClick={onRestart}
        >
          <FaRedo className="h-3.5 w-3.5" />
          {isRetest ? '完成复测，重新开始' : '再测一次'}
        </button>
        <button type="button" className={studioSecondaryButtonClassName} onClick={() => setShowShare((value) => !value)}>
          <FaCompass className="h-3.5 w-3.5" />
          {showShare ? '收起分享卡' : '生成分享卡'}
        </button>
      </div>

      {showShare && (
        <div className={cn(tianshiPaperClassName, 'p-5')}>
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-slate-900" style={{ fontFamily: tianshiSerifFont }}>
                分享卡
              </p>
              <p className="mt-1 text-xs leading-5 text-slate-500">只包含正确率、误概念名称与当天日期，不含任何身份信息。</p>
            </div>
            <button
              type="button"
              className={tianshiGhostButtonClassName}
              onClick={() => void exportPng()}
              disabled={exporting}
            >
              <FaDownload className="h-3 w-3" />
              {exporting ? '导出中…' : '保存 PNG'}
            </button>
          </div>
          {exportError && <StudioErrorNote className="mb-3">{exportError}</StudioErrorNote>}
          <div className="flex justify-center overflow-x-auto py-2">
            <ShareCard
              ref={shareRef}
              accuracyPercent={accuracyPercent}
              confirmedCount={confirmed.length}
              topMisconceptions={report.misconceptions.slice(0, 3).map((item) => ({
                id: item.id,
                label: item.label,
                status: item.status,
              }))}
              lunarLine={almanac ? almanac.lunar.displayName : '农历日期按北京时间计算'}
              dateLine={almanac ? `${almanac.dateString} · ${almanac.solarTerm.current.term.name}` : ''}
              shareUrl={shareUrl}
            />
          </div>
        </div>
      )}

      <div className={cn(tianshiInsetClassName, 'text-xs leading-6 text-slate-500')}>
        「确认」= 同一误解被两个不同题面都命中；「疑似」= 只命中一次。报告不按分数给人下结论，
        只指出下一步该补哪一条。
      </div>
    </div>
  );
}

export default TianshiReportView;

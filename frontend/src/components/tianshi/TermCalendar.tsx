import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FaChevronLeft, FaChevronRight, FaDownload, FaSeedling } from 'react-icons/fa';
import { cn } from '../../utils/cn';
import { getBackendErrorMessage } from '../../utils/backendError';
import { tianshiApi, type TianshiYearCalendar } from '../../api/tianshi';
import { StudioErrorNote, StudioLoadingState, StudioSuccessNote } from '../studioFeedback';
import { diffDays } from './scrub';
import {
  tianshiChipActiveClassName,
  tianshiChipClassName,
  tianshiChipIdleClassName,
  tianshiGhostButtonClassName,
  tianshiInsetClassName,
  tianshiSerifFont,
  tianshiSunkClassName,
} from './theme';

const MIN_YEAR = 1900;
const MAX_YEAR = 2100;

type SeasonFilter = 'all' | 'spring' | 'summer' | 'autumn' | 'winter';
type SyzygyFilter = 'all' | 'new' | 'full';

const SEASON_META: Record<Exclude<SeasonFilter, 'all'>, { label: string; dotClass: string }> = {
  spring: { label: '春', dotClass: 'bg-emerald-500' },
  summer: { label: '夏', dotClass: 'bg-rose-500' },
  autumn: { label: '秋', dotClass: 'bg-amber-500' },
  winter: { label: '冬', dotClass: 'bg-sky-500' },
};

const SEASON_FILTERS: Array<{ id: SeasonFilter; label: string; dotClass?: string }> = [
  { id: 'all', label: '全年' },
  { id: 'spring', label: SEASON_META.spring.label, dotClass: SEASON_META.spring.dotClass },
  { id: 'summer', label: SEASON_META.summer.label, dotClass: SEASON_META.summer.dotClass },
  { id: 'autumn', label: SEASON_META.autumn.label, dotClass: SEASON_META.autumn.dotClass },
  { id: 'winter', label: SEASON_META.winter.label, dotClass: SEASON_META.winter.dotClass },
];

const SYZYGY_FILTERS: Array<{ id: SyzygyFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'new', label: '朔' },
  { id: 'full', label: '望' },
];

function seasonOfAngle(angle: number): Exclude<SeasonFilter, 'all'> {
  const normalized = ((angle % 360) + 360) % 360;
  // 春：立春(315°) ～ 谷雨(30°)
  if (normalized >= 315 || normalized <= 30) return 'spring';
  // 夏：立夏(45°) ～ 大暑(120°)
  if (normalized >= 45 && normalized <= 120) return 'summer';
  // 秋：立秋(135°) ～ 霜降(210°)
  if (normalized >= 135 && normalized <= 210) return 'autumn';
  // 冬：立冬(225°) ～ 大寒(300°)
  return 'winter';
}

interface SyzygyEntry {
  kind: 'new' | 'full';
  dateString: string;
  timeString: string;
  label: string;
}

export interface TermCalendarProps {
  /** 当前正在看的日期：决定初始年份与「今天」高亮。 */
  activeDate: string;
  /** 点某一天节气时回到天象面板。 */
  onJumpDate?: (dateString: string) => void;
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  // 立即 revoke 会让部分浏览器在下载开始前就拿到失效 URL，留一拍。
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/**
 * 二十四节气年表 + 朔望表 + 日历订阅。
 *
 * 年表数据来自后端内核，前端只做分栏与高亮；订阅源与年表读的是同一个出口，
 * 因此「网页上写 12 月 21 日冬至」与「日历里提醒的冬至」不会分叉。
 */
export function TermCalendar({ activeDate, onJumpDate }: TermCalendarProps) {
  const [year, setYear] = useState(() => Number(activeDate.slice(0, 4)) || new Date().getFullYear());
  const [calendar, setCalendar] = useState<TianshiYearCalendar | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloadDone, setDownloadDone] = useState(false);
  const [seasonFilter, setSeasonFilter] = useState<SeasonFilter>('all');
  const [syzygyFilter, setSyzygyFilter] = useState<SyzygyFilter>('all');

  const load = useCallback(async (targetYear: number) => {
    setLoading(true);
    setError(null);
    try {
      const result = await tianshiApi.getYearCalendar(targetYear);
      setCalendar(result);
    } catch (err) {
      setError(getBackendErrorMessage(err, '年历读取失败，请稍后再试'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(year);
  }, [load, year]);

  const nextTerm = useMemo(() => {
    if (!calendar) return null;
    return calendar.terms.find((term) => term.dateString >= activeDate) || null;
  }, [calendar, activeDate]);

  const filteredTerms = useMemo(() => {
    if (!calendar) return [];
    if (seasonFilter === 'all') return calendar.terms;
    return calendar.terms.filter((term) => seasonOfAngle(term.angle) === seasonFilter);
  }, [calendar, seasonFilter]);

  const syzygyList = useMemo<SyzygyEntry[]>(() => {
    if (!calendar) return [];
    const merged: SyzygyEntry[] = [
      ...calendar.newMoons.map((moment) => ({
        kind: 'new' as const,
        dateString: moment.dateString,
        timeString: moment.timeString,
        label: `朔 · ${moment.lunarMonthName}初一`,
      })),
      ...calendar.fullMoons.map((moment) => ({
        kind: 'full' as const,
        dateString: moment.dateString,
        timeString: moment.timeString,
        label: '望 · 满月',
      })),
    ];
    merged.sort(
      (left, right) =>
        left.dateString.localeCompare(right.dateString) || left.timeString.localeCompare(right.timeString),
    );
    return merged;
  }, [calendar]);

  const visibleSyzygy = useMemo(() => {
    if (syzygyFilter === 'all') return syzygyList;
    return syzygyList.filter((item) => item.kind === syzygyFilter);
  }, [syzygyFilter, syzygyList]);

  const subscribe = useCallback(async () => {
    setDownloading(true);
    setDownloadError(null);
    setDownloadDone(false);
    try {
      const blob = await tianshiApi.getCalendarFeed(year);
      downloadBlob(blob, `tianshi-${year}.ics`);
      setDownloadDone(true);
    } catch (err) {
      setDownloadError(getBackendErrorMessage(err, '订阅文件生成失败，请稍后再试'));
    } finally {
      setDownloading(false);
    }
  }, [year]);

  const stepYear = (delta: number) => {
    setYear((previous) => Math.min(MAX_YEAR, Math.max(MIN_YEAR, previous + delta)));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            className={tianshiGhostButtonClassName}
            onClick={() => stepYear(-1)}
            disabled={year <= MIN_YEAR}
            aria-label="上一年"
          >
            <FaChevronLeft className="h-3 w-3" />
          </button>
          <span
            className="min-w-[5.5rem] text-center text-lg font-semibold text-slate-900 tabular-nums"
            style={{ fontFamily: tianshiSerifFont }}
          >
            {year}
          </span>
          <button
            type="button"
            className={tianshiGhostButtonClassName}
            onClick={() => stepYear(1)}
            disabled={year >= MAX_YEAR}
            aria-label="下一年"
          >
            <FaChevronRight className="h-3 w-3" />
          </button>
          <button
            type="button"
            className={cn(tianshiChipClassName, tianshiChipIdleClassName, 'ml-1')}
            onClick={() => setYear(Number(activeDate.slice(0, 4)) || new Date().getFullYear())}
          >
            回到所观之年
          </button>
        </div>
        <button
          type="button"
          className={cn(tianshiGhostButtonClassName, 'w-full px-4 py-2.5 text-sm sm:w-auto')}
          onClick={() => void subscribe()}
          disabled={downloading}
        >
          <FaDownload className="h-3 w-3" />
          {downloading ? '正在生成…' : '订阅节气与朔望日历'}
        </button>
      </div>

      {downloadError && <StudioErrorNote>{downloadError}</StudioErrorNote>}
      {downloadDone && (
        <StudioSuccessNote>
          已下载 tianshi-{year}.ics。导入手机或电脑日历后，节气交节与每次朔望会自动出现。
        </StudioSuccessNote>
      )}

      {error && <StudioErrorNote>{error}</StudioErrorNote>}
      {loading && !calendar && <StudioLoadingState text="正在计算这一年的节气…" minHeightClassName="min-h-[180px]" />}

      {calendar && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,260px)]">
          <div>
            <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs leading-5 text-slate-500">
              <FaSeedling className="h-3 w-3 shrink-0 text-emerald-600" aria-hidden />
              <span>二十四节气 · 定气</span>
              <span className="text-slate-300">|</span>
              <span>偶数黄经为中气，闰月规则只认中气</span>
              {nextTerm && (
                <>
                  <span className="text-slate-300">|</span>
                  <span className="text-slate-600 tabular-nums">
                    所观之日之后第一个节气：{nextTerm.name} {nextTerm.dateString}
                  </span>
                </>
              )}
            </div>

            <div className="mb-3.5 flex flex-wrap items-center gap-2" role="group" aria-label="按季节筛选节气">
              {SEASON_FILTERS.map((item) => {
                const selected = seasonFilter === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setSeasonFilter(item.id)}
                    className={cn(
                      tianshiChipClassName,
                      'min-h-8 px-3 py-1 text-xs',
                      selected ? tianshiChipActiveClassName : tianshiChipIdleClassName,
                    )}
                  >
                    {item.dotClass && <span className={cn('h-2 w-2 shrink-0 rounded-full', item.dotClass)} aria-hidden />}
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {filteredTerms.map((term) => {
                const season = seasonOfAngle(term.angle);
                const seasonMeta = SEASON_META[season];
                const isNext = nextTerm?.name === term.name && nextTerm.dateString === term.dateString;
                const isPast = term.dateString < activeDate;
                const daysAway = isNext ? diffDays(activeDate, term.dateString) : 0;
                return (
                  <button
                    key={`${term.name}-${term.angle}`}
                    type="button"
                    onClick={() => onJumpDate?.(term.dateString)}
                    className={cn(
                      tianshiInsetClassName,
                      'flex min-h-[4.5rem] flex-col items-start gap-1 text-left transition hover:border-slate-400',
                      isNext && 'border-slate-900 ring-1 ring-slate-900',
                      isPast && !isNext && 'opacity-70',
                    )}
                  >
                    <span className="flex w-full items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span
                          className={cn('h-2 w-2 shrink-0 rounded-full', seasonMeta.dotClass)}
                          title={seasonMeta.label}
                          aria-hidden
                        />
                        <span className="truncate text-[15px] font-semibold text-slate-900" style={{ fontFamily: tianshiSerifFont }}>
                          {term.name}
                        </span>
                      </span>
                      <span className="shrink-0 text-[11px] font-semibold tracking-[0.12em] text-slate-400">
                        {term.isMajor ? '中气' : '节气'}
                      </span>
                    </span>
                    <span className="flex w-full flex-wrap items-center justify-between gap-1.5">
                      <span className="text-[13px] text-slate-600 tabular-nums">
                        {term.dateString.slice(5)} {term.timeString}
                      </span>
                      {isNext && (
                        <span className="inline-flex shrink-0 items-center rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700 tabular-nums">
                          {daysAway === 0 ? '就是今天' : `还有 ${daysAway} 天`}
                        </span>
                      )}
                    </span>
                    <span className="text-[11px] text-slate-400 tabular-nums">
                      {seasonMeta.label} · 黄经 {term.angle}°
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold tracking-[0.18em] text-slate-500">朔望</p>
              <div className="flex items-center gap-1" role="group" aria-label="筛选朔望">
                {SYZYGY_FILTERS.map((item) => {
                  const selected = syzygyFilter === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setSyzygyFilter(item.id)}
                      className={cn(
                        'inline-flex min-h-7 items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition',
                        selected
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-200 bg-white text-slate-500 hover:border-slate-400 hover:text-slate-900',
                      )}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className={cn(tianshiSunkClassName, 'max-h-[420px] space-y-1 overflow-y-auto p-2')}>
              {visibleSyzygy.map((moment) => (
                <button
                  key={`${moment.kind}-${moment.dateString}-${moment.timeString}`}
                  type="button"
                  onClick={() => onJumpDate?.(moment.dateString)}
                  className="flex w-full items-center justify-between gap-2 rounded-2xl px-2.5 py-1.5 text-left text-[13px] transition hover:bg-white hover:text-slate-900"
                >
                  <span className="inline-flex min-w-0 items-center gap-2 text-slate-700">
                    {moment.kind === 'new' ? (
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full border-[1.5px] border-slate-500 bg-white"
                        aria-hidden
                      />
                    ) : (
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full border border-amber-400 bg-amber-300"
                        aria-hidden
                      />
                    )}
                    <span className="truncate">{moment.label}</span>
                  </span>
                  <span className="shrink-0 text-xs text-slate-400 tabular-nums">{moment.dateString.slice(5)}</span>
                </button>
              ))}
              {visibleSyzygy.length === 0 && <p className="px-2 py-3 text-xs text-slate-400">当前筛选下没有朔望记录。</p>}
            </div>
            <p className="text-xs leading-5 text-slate-400 tabular-nums">
              全年 {calendar.newMoons.length} 次朔、{calendar.fullMoons.length} 次望。
              朔决定初一，望不等于农历十五——两者差一两天很常见。点击任意一行可跳转到当天。
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

export default TermCalendar;

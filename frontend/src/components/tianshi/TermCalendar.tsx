import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FaChevronLeft, FaChevronRight, FaDownload, FaSeedling } from 'react-icons/fa';
import { cn } from '../../utils/cn';
import { getBackendErrorMessage } from '../../utils/backendError';
import { tianshiApi, type TianshiYearCalendar } from '../../api/tianshi';
import { StudioErrorNote, StudioLoadingState, StudioSuccessNote } from '../studioFeedback';
import {
  tianshiChipClassName,
  tianshiChipIdleClassName,
  tianshiGhostButtonClassName,
  tianshiInsetClassName,
  tianshiSerifFont,
  tianshiSunkClassName,
} from './theme';

const MIN_YEAR = 1900;
const MAX_YEAR = 2100;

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
          <span className="min-w-[5.5rem] text-center text-lg font-semibold text-slate-900" style={{ fontFamily: tianshiSerifFont }}>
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
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,240px)]">
          <div>
            <div className="mb-3.5 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs leading-5 text-slate-500">
              <FaSeedling className="h-3 w-3 text-emerald-600" />
              <span>二十四节气 · 定气</span>
              <span className="text-slate-300">|</span>
              <span>偶数黄经为中气，闰月规则只认中气</span>
              {nextTerm && (
                <>
                  <span className="text-slate-300">|</span>
                  <span className="text-slate-600">
                    所观之日之后第一个节气：{nextTerm.name} {nextTerm.dateString}
                  </span>
                </>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {calendar.terms.map((term) => {
                const isNext = nextTerm?.name === term.name && nextTerm.dateString === term.dateString;
                const isPast = term.dateString < activeDate;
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
                      <span className="text-[15px] font-semibold text-slate-900" style={{ fontFamily: tianshiSerifFont }}>
                        {term.name}
                      </span>
                      <span className="text-[11px] font-semibold tracking-[0.12em] text-slate-400">
                        {term.isMajor ? '中气' : '节气'}
                      </span>
                    </span>
                    <span className="text-[13px] text-slate-600">
                      {term.dateString.slice(5)} {term.timeString}
                    </span>
                    <span className="text-[11px] text-slate-400">黄经 {term.angle}°</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold tracking-[0.18em] text-slate-500">朔望</p>
            <div className={cn(tianshiSunkClassName, 'max-h-[420px] space-y-1 overflow-y-auto p-3')}>
              {calendar.newMoons.map((moment) => (
                <div key={`new-${moment.dateString}`} className="flex items-center justify-between gap-2 py-1 text-[13px]">
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-slate-700">
                    <span className="h-2 w-2 shrink-0 rounded-full border border-slate-400" />
                    <span className="truncate">
                      朔 · {moment.lunarMonthName}初一
                    </span>
                  </span>
                  <span className="shrink-0 text-slate-400">{moment.dateString.slice(5)}</span>
                </div>
              ))}
              {calendar.newMoons.length === 0 && <p className="px-1 py-2 text-xs text-slate-400">这一年没有朔。</p>}
            </div>
            <p className="text-xs leading-5 text-slate-400">
              全年 {calendar.newMoons.length} 次朔、{calendar.fullMoons.length} 次望。
              朔决定初一，望不等于农历十五——两者差一两天很常见。
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

export default TermCalendar;

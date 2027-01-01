import React, { useMemo } from 'react';
import { FaArrowRight, FaCalendarAlt, FaCompass, FaMoon } from 'react-icons/fa';
import { cn } from '../../utils/cn';
import type { TianshiAlmanac } from '../../api/tianshi';
import { MoonDisc } from './MoonDisc';
import {
  tianshiGhostButtonClassName,
  tianshiLabelClassName,
  tianshiNumeralClassName,
  tianshiPaperClassName,
  tianshiSerifFont,
} from './theme';

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

function weekdayOf(dateString: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateString);
  if (!match) return '';
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return `星期${WEEKDAYS[date.getUTCDay()]}`;
}

function daysBetween(from: string, to: string): number | null {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86_400_000);
}

export interface TodayPanelProps {
  almanac: TianshiAlmanac;
  /** 正在看的日期就是今天时，标题回到「今日」。 */
  isToday: boolean;
  onOpenStage?: () => void;
  className?: string;
  /** 新手引导聚光目标标记。 */
  tourTarget?: string;
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-3">
      <dt className={tianshiLabelClassName}>{label}</dt>
      <dd
        className="min-w-0 break-words text-right text-sm font-medium leading-6 text-slate-800"
        style={{ fontFamily: tianshiSerifFont }}
      >
        {value}
      </dd>
    </div>
  );
}

function formatMonthDay(dateString: string): string {
  return dateString.length >= 10 ? dateString.slice(5) : dateString;
}

/**
 * 今日天象：把黄历接口的那一份结构铺成一张「历签」。
 *
 * 数据全部来自服务端内核，这里只做排版与公历日期的差值；不做任何前端天文推算，
 * 免得页面上出现第二套「今天月相应该是什么」的答案。
 */
export function TodayPanel({ almanac, isToday, onOpenStage, className, tourTarget }: TodayPanelProps) {
  const { current, next, daysSinceCurrent } = almanac.solarTerm;
  const untilNext = useMemo(() => daysBetween(almanac.dateString, next.dateString), [almanac.dateString, next.dateString]);
  const termProgress = useMemo(() => {
    if (untilNext === null) return null;
    const elapsed = Math.max(0, Math.floor(daysSinceCurrent));
    const totalSpan = Math.max(1, elapsed + Math.max(0, untilNext));
    return Math.min(100, Math.max(0, Math.round((elapsed / totalSpan) * 100)));
  }, [daysSinceCurrent, untilNext]);
  const illumination = Math.round(almanac.moon.illumination * 100);

  return (
    <section data-tianshi-tour={tourTarget} className={cn(tianshiPaperClassName, 'px-5 py-6 sm:px-5 sm:py-5', className)}>
      <span className="pointer-events-none absolute inset-x-6 top-0 h-px bg-rose-700/25" aria-hidden />

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className={tianshiLabelClassName}>{isToday ? '今日' : '所观之日'}</p>
          <p
            className={cn('mt-2 break-words text-xl font-semibold leading-7 tracking-tight text-slate-900', tianshiNumeralClassName)}
            style={{ fontFamily: tianshiSerifFont }}
          >
            {almanac.dateString}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">{weekdayOf(almanac.dateString)}</p>
        </div>
        <div className="flex shrink-0 flex-col items-center gap-1">
          <MoonDisc phaseAngle={almanac.moon.phaseAngle} size={64} showCraters={false} label={almanac.moon.phaseName} />
          <span className="text-[10px] font-medium text-slate-700">{almanac.moon.phaseName}</span>
          <span className={cn('text-[10px] text-slate-400', tianshiNumeralClassName)}>亮 {illumination}%</span>
        </div>
      </div>

      <dl className="mt-4 divide-y divide-slate-100 border-t border-slate-100">
        <Row label="农历" value={almanac.lunar.displayName} />
        <Row label="岁次" value={`${almanac.lunar.yearGanzhi}年 · 属${almanac.lunar.zodiac}`} />
        <div className="py-3">
          <div className="flex items-baseline justify-between gap-3">
            <dt className={cn('shrink-0', tianshiLabelClassName)}>节气</dt>
            <dd
              className="min-w-0 break-words text-right text-sm font-medium leading-6 text-slate-800"
              style={{ fontFamily: tianshiSerifFont }}
            >
              {current.term.name}
              <span className="ml-1 text-[10px] font-normal text-slate-400">
                {current.term.isMajor ? '中气' : '节气'}
              </span>
            </dd>
          </div>
          <p className={cn('mt-1.5 text-xs leading-5 text-slate-500', tianshiNumeralClassName)}>
            已过 {Math.floor(daysSinceCurrent)} 天 · 下一个 {next.term.name} {formatMonthDay(next.dateString)}
            {untilNext !== null && `（${untilNext} 天后）`}
          </p>
          {termProgress !== null && (
            <div
              className="mt-2 h-1 w-full overflow-hidden rounded-full bg-slate-100"
              role="progressbar"
              aria-label={`${current.term.name}至${next.term.name}进度`}
              aria-valuenow={termProgress}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className="h-full rounded-full bg-rose-700/80 transition-[width] duration-300"
                style={{ width: `${termProgress}%` }}
              />
            </div>
          )}
        </div>
      </dl>

      <div className="grid grid-cols-2 divide-x divide-slate-200/80 rounded-2xl border border-slate-200/75 bg-slate-50/70">
        <div className="min-w-0 px-3 py-2.5 text-center">
          <p className="text-[10px] font-semibold tracking-[0.18em] text-slate-500">下次朔</p>
          <p
            className={cn('mt-0.5 truncate text-xs font-semibold text-slate-800', tianshiNumeralClassName)}
            style={{ fontFamily: tianshiSerifFont }}
          >
            {formatMonthDay(almanac.moon.nextNewMoon.dateString)}
          </p>
        </div>
        <div className="min-w-0 px-3 py-2.5 text-center">
          <p className="text-[10px] font-semibold tracking-[0.18em] text-slate-500">下次望</p>
          <p
            className={cn('mt-0.5 truncate text-xs font-semibold text-slate-800', tianshiNumeralClassName)}
            style={{ fontFamily: tianshiSerifFont }}
          >
            {formatMonthDay(almanac.moon.nextFullMoon.dateString)}
          </p>
        </div>
      </div>

      {onOpenStage && (
        <button
          type="button"
          className={cn(
            tianshiGhostButtonClassName,
            'mt-4 w-full border-slate-200/90 hover:border-rose-700/35 hover:text-rose-800',
          )}
          onClick={onOpenStage}
        >
          <FaCompass className="h-3 w-3 shrink-0 text-rose-700/75" aria-hidden />
          <span>看这一天的六域动画</span>
          <FaArrowRight className="h-3 w-3 shrink-0" aria-hidden />
        </button>
      )}

      <div className="mt-3.5 space-y-1.5 border-t border-slate-100 pt-3">
        <p className="flex items-start gap-1.5 text-[11px] leading-5 text-slate-500">
          <FaCalendarAlt className="mt-0.5 h-2.5 w-2.5 shrink-0 text-slate-400" aria-hidden />
          <span className="min-w-0">按北京时间计算；观测时刻为当日 20:00。</span>
        </p>
        <p className="flex items-start gap-1.5 text-[11px] leading-5 text-slate-500">
          <FaMoon className="mt-0.5 h-2.5 w-2.5 shrink-0 text-slate-400" aria-hidden />
          <span className="min-w-0">月相为日月黄经差，不是地球影子的形状。</span>
        </p>
      </div>
    </section>
  );
}

export default TodayPanel;

import React, { useCallback } from 'react';
import { motion } from 'framer-motion';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { MoonDisc } from './MoonDisc';
import { ScrubHint, clampDateString, scrubSurfaceClassName, useDragSurface } from './scrub';

/**
 * 历法之基：农历月盘面。
 *
 * 把「阴阳合历」讲清楚需要三件事同时可见：
 * 1. 月按朔望：29/30 天的月，每天一格的相位；
 * 2. 年按回归年：公历一年 365 天，农历平年只有 354/355 天；
 * 3. 闰月补差：出现闰月的那一年多出一个整月。
 *
 * 所以这里除了当月条带，还画出「农历年 vs 公历年」的长度对比。
 */
export interface LunarCalendarPanelProps {
  lunarMonth: {
    monthName: string;
    isLeapMonth: boolean;
    days: Array<{ dateString: string; day: number; phaseAngle: number; illumination: number; isToday: boolean }>;
    todayIndex: number;
  };
  lunarYearLabel: string;
  yearGanzhi: string;
  zodiac: string;
  isLeapYear: boolean;
  dateString?: string;
  onScrubDate?: (dateString: string) => void;
  onScrubEnd?: () => void;
}

export function LunarCalendarPanel({
  lunarMonth,
  lunarYearLabel,
  yearGanzhi,
  zodiac,
  isLeapYear,
  dateString,
  onScrubDate,
  onScrubEnd,
}: LunarCalendarPanelProps) {
  const reduced = useReducedMotion();
  const days = lunarMonth.days;

  const pickByIndex = useCallback(
    (index: number) => {
      if (!onScrubDate || !days.length) return;
      const clamped = Math.min(days.length - 1, Math.max(0, index));
      const day = days[clamped];
      if (day) onScrubDate(clampDateString(day.dateString));
    },
    [days, onScrubDate],
  );

  // 直接依据指针命中的 [data-day-index] 元素解析日期格，避免写死列数导致 7 列/10 列视口错位。
  const pickFromClientPoint = useCallback(
    (clientX: number, clientY: number, container: HTMLDivElement) => {
      if (!onScrubDate || !days.length) return;
      if (typeof document !== 'undefined' && typeof document.elementFromPoint === 'function') {
        const hit = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-day-index]');
        if (hit && container.contains(hit)) {
          const parsed = Number(hit.dataset.dayIndex);
          if (Number.isFinite(parsed)) {
            pickByIndex(parsed);
            return;
          }
        }
      }
      // 指针落在网格间隙或测试环境不支持 elementFromPoint 时，按实际按钮中心距兜底。
      const buttons = container.querySelectorAll<HTMLElement>('[data-day-index]');
      let bestIndex = -1;
      let bestDist = Infinity;
      buttons.forEach((button) => {
        const rect = button.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const dist = (clientX - cx) ** 2 + (clientY - cy) ** 2;
        if (dist < bestDist) {
          bestDist = dist;
          bestIndex = Number(button.dataset.dayIndex);
        }
      });
      if (bestIndex >= 0 && Number.isFinite(bestIndex)) {
        pickByIndex(bestIndex);
      }
    },
    [days.length, onScrubDate, pickByIndex],
  );

  const scrub = useDragSurface({
    onPoint: ({ clientX, clientY, element }) => pickFromClientPoint(clientX, clientY, element),
    onEnd: () => onScrubEnd?.(),
    onStep: (delta) => {
      if (!dateString || !onScrubDate) return;
      const index = days.findIndex((day) => day.dateString === dateString);
      pickByIndex((index >= 0 ? index : 0) + delta);
      onScrubEnd?.();
    },
  });
  const monthLength = days.length;
  const lunarYearDays = isLeapYear ? 384 : 354;
  const ratio = Math.min(1, lunarYearDays / 365);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <span className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-[13px] font-semibold text-slate-700 tabular-nums">
          {lunarMonth.isLeapMonth ? '闰' : ''}
          {lunarMonth.monthName} · {monthLength} 天
        </span>
        <span className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-[13px] text-slate-600">
          {lunarYearLabel}（{yearGanzhi}年 · 属{zodiac}）
        </span>
        <span
          className={
            isLeapYear
              ? 'rounded-full border border-sky-200 bg-sky-50 px-3 py-1.5 text-[13px] font-semibold text-sky-700'
              : 'rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-[13px] text-slate-600'
          }
        >
          {isLeapYear ? '闰年 · 13 个月' : '平年 · 12 个月'}
        </span>
      </div>

      {/* 农历月网格：初一在左上，按月相排列；可点击或拖动选日 */}
      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 text-[13px] font-semibold uppercase tracking-[0.16em] text-slate-500">初一 → 月末</p>
          <ScrubHint className="shrink-0" label="拖动或点击网格 = 选日期" active={scrub.dragging} />
        </div>
        <div
          ref={scrub.ref}
          {...scrub.handlers}
          role="slider"
          tabIndex={0}
          aria-label="拖动农历网格选择日期"
          aria-valuemin={1}
          aria-valuemax={days.length}
          aria-valuenow={Math.max(1, days.findIndex((day) => day.dateString === dateString) + 1)}
          className={`grid grid-cols-7 gap-2 rounded-2xl border p-1.5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-sky-400 sm:grid-cols-10 ${scrub.dragging ? 'border-rose-300 bg-rose-50/20' : 'border-transparent'} ${scrubSurfaceClassName}`}
        >
          {days.map((day, dayIndex) => {
            const isCurrent = day.dateString === dateString;
            const isShuo = day.day === 1;
            const isWangRef = day.day === 15;
            const dayLabel = isShuo ? '初一' : isWangRef ? '十五' : String(day.day);
            const cellClass = isCurrent
              ? 'border-slate-900 bg-slate-900 text-white'
              : isShuo
                ? 'border-rose-300 bg-rose-50/50 text-rose-800 ring-1 ring-rose-200/80 hover:border-rose-400'
                : isWangRef
                  ? 'border-sky-200 bg-sky-50/50 text-sky-800 hover:border-sky-300'
                  : 'border-slate-200 bg-white text-slate-500 hover:border-slate-300';
            return (
              <motion.button
                key={day.dateString}
                type="button"
                data-day-index={dayIndex}
                onClick={() => {
                  if (!onScrubDate) return;
                  pickByIndex(dayIndex);
                  onScrubEnd?.();
                }}
                initial={reduced ? false : { opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={reduced ? { duration: 0 } : { delay: Math.min(day.day * 0.01, 0.35) }}
                title={`${day.dateString} · 农历${dayLabel} · 照亮 ${Math.round(day.illumination * 100)}%`}
                aria-label={`${day.dateString} 农历${dayLabel}`}
                aria-pressed={isCurrent}
                className={`relative flex cursor-pointer flex-col items-center gap-1 rounded-2xl border py-2 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-sky-400 ${cellClass}`}
              >
                <MoonDisc phaseAngle={day.phaseAngle} size={22} halo={false} showCraters={false} />
                <span className={`text-[11px] tabular-nums ${isCurrent ? 'font-semibold text-white' : isShuo ? 'font-semibold text-rose-800' : isWangRef ? 'font-semibold text-sky-800' : 'text-slate-500'}`}>
                  {dayLabel}
                </span>
                {(isShuo || isWangRef) && (
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] font-semibold leading-none ${
                      isCurrent
                        ? 'bg-white/20 text-white'
                        : isShuo
                          ? 'bg-rose-100 text-rose-800'
                          : 'bg-sky-100 text-sky-800'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        isCurrent ? 'bg-white' : isShuo ? 'bg-rose-600' : 'bg-amber-500'
                      }`}
                      aria-hidden
                    />
                    {isShuo ? '朔' : '望'}
                  </span>
                )}
              </motion.button>
            );
          })}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-rose-600" aria-hidden />
            初一（朔）
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden />
            十五（望参考）
          </span>
          <span>月长 29 天（小月）或 30 天（大月）—— 朔望月平均 29.53 天，必须取整。</span>
        </div>
      </div>

      {/* 年长对比 */}
      <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4">
        <p className="mb-3 text-[13px] font-semibold uppercase tracking-[0.16em] text-slate-500">农历年 vs 公历年</p>
        <YearBar label="公历平年" days={365} ratio={1} tone="slate" reduced={reduced} />
        <div className="mt-2" />
        <YearBar
          label={isLeapYear ? '农历闰年' : '农历平年'}
          days={lunarYearDays}
          ratio={ratio}
          tone={isLeapYear ? 'sky' : 'muted'}
          reduced={reduced}
        />
        <p className="mt-3 text-xs leading-6 text-slate-500">
          {isLeapYear
            ? '这一年多出一个闰月，全年 13 个月，用来把「月亮的年」追回「太阳的年」。'
            : '平年 12 个月、354/355 天，比回归年短约 11 天——差额累积到一定程度就要加闰月。'}
        </p>
      </div>
    </div>
  );
}

function YearBar({
  label,
  days,
  ratio,
  tone,
  reduced,
}: {
  label: string;
  days: number;
  ratio: number;
  tone: 'slate' | 'sky' | 'muted';
  reduced: boolean;
}) {
  const fill = tone === 'sky' ? 'bg-sky-500' : tone === 'slate' ? 'bg-slate-700' : 'bg-slate-400';
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between text-xs text-slate-600 tabular-nums">
        <span className="min-w-0">{label}</span>
        <span className="shrink-0">{days} 天</span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
        <motion.div
          className={`h-full rounded-full ${fill}`}
          initial={reduced ? false : { width: 0 }}
          animate={{ width: `${Math.max(4, ratio * 100)}%` }}
          transition={reduced ? { duration: 0 } : { duration: 0.8, ease: 'easeOut' }}
        />
      </div>
    </div>
  );
}

export default LunarCalendarPanel;

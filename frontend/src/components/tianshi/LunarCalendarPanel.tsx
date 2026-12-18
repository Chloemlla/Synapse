import React, { useCallback } from 'react';
import { motion } from 'framer-motion';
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
  const days = lunarMonth.days;
  const columns = 10;
  const rows = Math.max(1, Math.ceil(days.length / columns));

  const pickFromPoint = useCallback(
    (ratioX: number, ratioY: number) => {
      if (!onScrubDate) return;
      const column = Math.min(columns - 1, Math.floor(ratioX * columns));
      const row = Math.min(rows - 1, Math.floor(ratioY * rows));
      const day = days[Math.min(days.length - 1, row * columns + column)];
      if (day) onScrubDate(clampDateString(day.dateString));
    },
    [days, onScrubDate],
  );

  const scrub = useDragSurface({
    onPoint: ({ x, y }) => pickFromPoint(x, y),
    onEnd: () => onScrubEnd?.(),
    onStep: (delta) => {
      if (!dateString || !onScrubDate) return;
      const index = days.findIndex((day) => day.dateString === dateString);
      const next = days[Math.min(days.length - 1, Math.max(0, (index >= 0 ? index : 0) + delta))];
      if (next) onScrubDate(clampDateString(next.dateString));
      onScrubEnd?.();
    },
  });
  const monthLength = days.length;
  const lunarYearDays = isLeapYear ? 384 : 354;
  const ratio = Math.min(1, lunarYearDays / 365);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <span className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-[13px] font-semibold text-slate-700">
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

      {/* 农历月网格：初一在左上，按月相排列；可拖动选日 */}
      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[13px] font-semibold uppercase tracking-[0.16em] text-slate-500">初一 → 月末</p>
          <ScrubHint label="拖动网格 = 选日期" />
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
          className={`grid grid-cols-7 gap-2 rounded-2xl p-1.5 outline-none focus-visible:ring-2 focus-visible:ring-sky-400 sm:grid-cols-10 ${scrubSurfaceClassName}`}
        >
          {days.map((day) => {
            const isCurrent = day.dateString === dateString;
            return (
            <motion.div
              key={day.dateString}
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ delay: Math.min(day.day * 0.01, 0.35) }}
              title={`${day.dateString} · 农历${day.day}日 · 照亮 ${Math.round(day.illumination * 100)}%`}
              className={
                isCurrent
                  ? 'flex flex-col items-center gap-1 rounded-2xl border border-slate-900 bg-slate-900 py-2'
                  : 'flex flex-col items-center gap-1 rounded-2xl border border-slate-200 bg-white py-2'
              }
            >
              <MoonDisc phaseAngle={day.phaseAngle} size={22} halo={false} showCraters={false} />
              <span className={isCurrent ? 'text-[11px] font-semibold text-white' : 'text-[11px] text-slate-500'}>
                {day.day}
              </span>
            </motion.div>
            );
          })}
        </div>
        <p className="mt-3 text-xs leading-5 text-slate-400">
          月长只能是 29 天（小月）或 30 天（大月）—— 因为一个朔望月平均 29.53 天，必须取整。
        </p>
      </div>

      {/* 年长对比 */}
      <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4">
        <p className="mb-3 text-[13px] font-semibold uppercase tracking-[0.16em] text-slate-500">农历年 vs 公历年</p>
        <YearBar label="公历平年" days={365} ratio={1} tone="slate" />
        <div className="mt-2" />
        <YearBar
          label={isLeapYear ? '农历闰年' : '农历平年'}
          days={lunarYearDays}
          ratio={ratio}
          tone={isLeapYear ? 'sky' : 'muted'}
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

function YearBar({ label, days, ratio, tone }: { label: string; days: number; ratio: number; tone: 'slate' | 'sky' | 'muted' }) {
  const fill = tone === 'sky' ? 'bg-sky-500' : tone === 'slate' ? 'bg-slate-700' : 'bg-slate-400';
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between text-xs text-slate-600">
        <span>{label}</span>
        <span>{days} 天</span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
        <motion.div
          className={`h-full rounded-full ${fill}`}
          initial={{ width: 0 }}
          animate={{ width: `${Math.max(4, ratio * 100)}%` }}
          transition={{ duration: 0.8, ease: 'easeOut' }}
        />
      </div>
    </div>
  );
}

export default LunarCalendarPanel;

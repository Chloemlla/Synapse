import React from 'react';
import { motion } from 'framer-motion';
import { MoonDisc } from './MoonDisc';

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
}

export function LunarCalendarPanel({
  lunarMonth,
  lunarYearLabel,
  yearGanzhi,
  zodiac,
  isLeapYear,
}: LunarCalendarPanelProps) {
  const days = lunarMonth.days;
  const monthLength = days.length;
  const lunarYearDays = isLeapYear ? 384 : 354;
  const ratio = Math.min(1, lunarYearDays / 365);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <span className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700">
          {lunarMonth.isLeapMonth ? '闰' : ''}
          {lunarMonth.monthName} · {monthLength} 天
        </span>
        <span className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs text-slate-600">
          {lunarYearLabel}（{yearGanzhi}年 · 属{zodiac}）
        </span>
        <span
          className={
            isLeapYear
              ? 'rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-xs font-semibold text-sky-700'
              : 'rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs text-slate-600'
          }
        >
          {isLeapYear ? '闰年 · 13 个月' : '平年 · 12 个月'}
        </span>
      </div>

      {/* 农历月网格：初一在左上，按月相排列 */}
      <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">初一 → 月末</p>
        <div className="grid grid-cols-10 gap-1.5">
          {days.map((day) => (
            <motion.div
              key={day.dateString}
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ delay: Math.min(day.day * 0.01, 0.35) }}
              title={`${day.dateString} · 农历${day.day}日 · 照亮 ${Math.round(day.illumination * 100)}%`}
              className={
                day.isToday
                  ? 'flex flex-col items-center gap-0.5 rounded-2xl border border-slate-900 bg-slate-900 py-1.5'
                  : 'flex flex-col items-center gap-0.5 rounded-2xl border border-slate-200 bg-white py-1.5'
              }
            >
              <MoonDisc phaseAngle={day.phaseAngle} size={22} halo={false} showCraters={false} />
              <span className={day.isToday ? 'text-[9px] font-semibold text-white' : 'text-[9px] text-slate-500'}>
                {day.day}
              </span>
            </motion.div>
          ))}
        </div>
        <p className="mt-2 text-[11px] text-slate-400">
          月长只能是 29 天（小月）或 30 天（大月）—— 因为一个朔望月平均 29.53 天，必须取整。
        </p>
      </div>

      {/* 年长对比 */}
      <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4">
        <p className="mb-3 text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">农历年 vs 公历年</p>
        <YearBar label="公历平年" days={365} ratio={1} tone="slate" />
        <div className="mt-2" />
        <YearBar
          label={isLeapYear ? '农历闰年' : '农历平年'}
          days={lunarYearDays}
          ratio={ratio}
          tone={isLeapYear ? 'sky' : 'muted'}
        />
        <p className="mt-3 text-[11px] leading-5 text-slate-500">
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
      <div className="mb-1 flex items-center justify-between text-[11px] text-slate-600">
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

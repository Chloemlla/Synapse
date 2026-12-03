import React, { useMemo } from 'react';
import { FaArrowRight, FaCalendarAlt, FaCompass, FaMoon } from 'react-icons/fa';
import { cn } from '../../utils/cn';
import type { TianshiAlmanac } from '../../api/tianshi';
import { MoonDisc } from './MoonDisc';
import {
  tianshiGhostButtonClassName,
  tianshiInsetClassName,
  tianshiPaperClassName,
  tianshiSerifFont,
  tianshiSunkClassName,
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
}

/**
 * 今日天象：把黄历接口的那一份结构直接铺开。
 *
 * 数据全部来自服务端内核，这里只做排版与公历日期的差值；不做任何前端天文推算，
 * 免得页面上出现第二套「今天月相应该是什么」的答案。
 */
export function TodayPanel({ almanac, isToday, onOpenStage, className }: TodayPanelProps) {
  const { current, next, daysSinceCurrent } = almanac.solarTerm;
  const untilNext = useMemo(() => daysBetween(almanac.dateString, next.dateString), [almanac.dateString, next.dateString]);
  const illumination = Math.round(almanac.moon.illumination * 100);

  return (
    <section className={cn(tianshiPaperClassName, 'p-5', className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold tracking-[0.3em] text-slate-400">{isToday ? '今日' : '所观之日'}</p>
          <p className="mt-1.5 break-words text-lg font-semibold text-slate-900" style={{ fontFamily: tianshiSerifFont }}>
            {almanac.dateString}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">{weekdayOf(almanac.dateString)}</p>
        </div>
        <div className="flex flex-col items-center gap-1">
          <MoonDisc phaseAngle={almanac.moon.phaseAngle} size={68} showCraters={false} label={almanac.moon.phaseName} />
          <span className="text-[11px] font-medium text-slate-500">
            {almanac.moon.phaseName} · 亮 {illumination}%
          </span>
        </div>
      </div>

      <div className="mt-4 space-y-2">
        <div className={tianshiInsetClassName}>
          <p className="text-[10px] font-semibold tracking-[0.2em] text-slate-400">农历</p>
          <p className="mt-1 break-words text-sm font-medium text-slate-800" style={{ fontFamily: tianshiSerifFont }}>
            {almanac.lunar.displayName}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {almanac.lunar.yearGanzhi}年 · 属{almanac.lunar.zodiac}
          </p>
        </div>

        <div className={tianshiInsetClassName}>
          <p className="text-[10px] font-semibold tracking-[0.2em] text-slate-400">节气</p>
          <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-sm text-slate-800">
            <span className="font-semibold" style={{ fontFamily: tianshiSerifFont }}>
              {current.term.name}
            </span>
            <span className="text-[11px] text-slate-500">
              已过 {Math.floor(daysSinceCurrent)} 天 · {current.term.isMajor ? '中气' : '节气'}
            </span>
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            下一个：{next.term.name} {next.dateString}
            {untilNext !== null && `（${untilNext} 天后）`}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className={cn(tianshiSunkClassName, 'px-3 py-2')}>
            <p className="text-[10px] font-semibold tracking-[0.16em] text-slate-400">时辰</p>
            <p className="mt-0.5 text-xs font-medium text-slate-800">{almanac.ganzhi.shichen}</p>
            <p className="text-[10px] text-slate-500">{almanac.ganzhi.shichenRange}</p>
          </div>
          <div className={cn(tianshiSunkClassName, 'px-3 py-2')}>
            <p className="text-[10px] font-semibold tracking-[0.16em] text-slate-400">干支</p>
            <p className="mt-0.5 text-xs font-medium text-slate-800">{almanac.ganzhi.day}日</p>
            <p className="text-[10px] text-slate-500">{almanac.ganzhi.watch}</p>
          </div>
        </div>
      </div>

      {onOpenStage && (
        <button type="button" className={cn(tianshiGhostButtonClassName, 'mt-4 w-full')} onClick={onOpenStage}>
          <FaCompass className="h-3 w-3" />
          看这一天的六域动画
          <FaArrowRight className="h-3 w-3" />
        </button>
      )}

      <p className="mt-3 flex items-start gap-1.5 text-[10px] leading-4 text-slate-400">
        <FaCalendarAlt className="mt-0.5 h-2.5 w-2.5 shrink-0" />
        <span className="min-w-0">按北京时间计算；观测时刻为当日 20:00。</span>
      </p>
      <p className="mt-1 flex items-start gap-1.5 text-[10px] leading-4 text-slate-400">
        <FaMoon className="mt-0.5 h-2.5 w-2.5 shrink-0" />
        <span className="min-w-0">月相为日月黄经差，不是地球影子的形状。</span>
      </p>
    </section>
  );
}

export default TodayPanel;

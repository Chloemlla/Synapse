import React from 'react';
import { motion } from 'framer-motion';
import { MoonDisc } from './MoonDisc';

/**
 * 月相全景：八个标准相位 + 当月逐日条带。
 *
 * 「八相」是教学上的经典分法（朔、娥眉、上弦、盈凸、望、亏凸、下弦、残月），
 * 条带则是真实农历月每一天的相位——两者用同一套几何现算，不会出现「名字对不上图」。
 */
export interface MoonPhasePanelProps {
  phaseAngle: number;
  illumination: number;
  phaseName: string;
  dateString: string;
  lunarMonth: {
    monthName: string;
    isLeapMonth: boolean;
    days: Array<{ dateString: string; day: number; phaseAngle: number; illumination: number; isToday: boolean }>;
    todayIndex: number;
  };
  withHalo?: boolean;
}

const EIGHT_PHASES: Array<{ label: string; angle: number; hint: string }> = [
  { label: '朔', angle: 0, hint: '日月同黄经，整夜不见' },
  { label: '娥眉月', angle: 45, hint: '傍晚西方低空，镰刀向西' },
  { label: '上弦', angle: 90, hint: '黄昏在南，午夜落下' },
  { label: '盈凸', angle: 135, hint: '大半圆，后半夜落下' },
  { label: '望', angle: 180, hint: '日落东升，整夜可见' },
  { label: '亏凸', angle: 225, hint: '午夜后升起，日出前最亮' },
  { label: '下弦', angle: 270, hint: '午夜升起，黎明东南' },
  { label: '残月', angle: 315, hint: '黎明前东方低空' },
];

function phaseIndexFromAngle(angle: number): number {
  const normalized = ((angle % 360) + 360) % 360;
  return Math.round(normalized / 45) % 8;
}

export function MoonPhasePanel({
  phaseAngle,
  illumination,
  phaseName,
  dateString,
  lunarMonth,
  withHalo = true,
}: MoonPhasePanelProps) {
  const activeIndex = phaseIndexFromAngle(phaseAngle);
  const total = lunarMonth.days.length;

  return (
    <div className="space-y-5">
      <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-5">
          <MoonDisc phaseAngle={phaseAngle} size={withHalo ? 176 : 120} halo={withHalo} label={phaseName} />
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-sky-700">今日月相</p>
            <p className="mt-1 break-words text-2xl font-semibold text-slate-900">{phaseName}</p>
            <p className="mt-1 text-sm text-slate-600">
              照亮 {(illumination * 100).toFixed(1)}%
              <span className="mx-1.5 text-slate-300">·</span>
              相位角 {phaseAngle.toFixed(1)}°
            </p>
            <p className="mt-1 text-xs text-slate-400">{dateString} · 观测时刻 20:00（北京时间）</p>
          </div>
        </div>
      </div>

      {/* 八个标准相位 */}
      <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">八相全景</p>
        <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
          {EIGHT_PHASES.map((phase, index) => {
            const active = index === activeIndex;
            return (
              <motion.div
                key={phase.label}
                animate={active ? { y: -3 } : { y: 0 }}
                transition={{ type: 'spring', stiffness: 260, damping: 20 }}
                className={
                  active
                    ? 'flex flex-col items-center gap-1 rounded-2xl border border-slate-900 bg-slate-900 px-1 py-2 text-white'
                    : 'flex flex-col items-center gap-1 rounded-2xl border border-slate-200 bg-white px-1 py-2 text-slate-600'
                }
              >
                <MoonDisc phaseAngle={phase.angle} size={46} halo={false} showCraters={false} />
                <span className="text-[10px] font-semibold">{phase.label}</span>
                <span className={active ? 'text-[9px] text-slate-300' : 'text-[9px] text-slate-400'}>
                  {phase.angle}°
                </span>
              </motion.div>
            );
          })}
        </div>
        <p className="mt-2 text-xs leading-5 text-slate-500">
          {EIGHT_PHASES[activeIndex].label}：{EIGHT_PHASES[activeIndex].hint}
        </p>
      </div>

      {/* 当月逐日条带 */}
      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
            本月逐日（{lunarMonth.isLeapMonth ? '闰' : ''}
            {lunarMonth.monthName} · 共 {total} 天）
          </p>
          <p className="text-[11px] text-slate-400">高亮为今天</p>
        </div>
        <div className="flex gap-1 overflow-x-auto pb-2">
          {lunarMonth.days.map((day) => (
            <motion.div
              key={day.dateString}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: Math.min(day.day * 0.012, 0.4) }}
              className={
                day.isToday
                  ? 'flex w-11 shrink-0 flex-col items-center gap-1 rounded-2xl border border-slate-900 bg-slate-900 py-2 text-white'
                  : 'flex w-11 shrink-0 flex-col items-center gap-1 rounded-2xl border border-slate-200 bg-white py-2 text-slate-500'
              }
            >
              <MoonDisc phaseAngle={day.phaseAngle} size={30} halo={false} showCraters={false} />
              <span className="text-[10px] font-semibold">{day.day === 1 ? '初一' : day.day}</span>
              <span className={day.isToday ? 'text-[9px] text-slate-400' : 'text-[9px] text-slate-400'}>
                {Math.round(day.illumination * 100)}%
              </span>
            </motion.div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default MoonPhasePanel;

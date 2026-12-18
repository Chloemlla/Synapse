import React, { useCallback, useState } from 'react';
import { motion } from 'framer-motion';
import { MoonDisc } from './MoonDisc';
import {
  ScrubHint,
  clampDateString,
  radialAngle,
  scrubRingClassName,
  scrubSurfaceClassName,
  useDragSurface,
} from './scrub';

/**
 * 月相全景：八个标准相位 + 当月逐日条带，两处都能拖。
 *
 * - 拖大月亮盘：绕盘一圈 = 一个农历月，按角度反推是初几；
 * - 拖当月逐日条带：指到哪一格就是哪一天；
 * - 键盘：左右方向键 ±1 天。
 *
 * 拖动只负责「改日期」，月相角与照亮比例始终以服务端内核返回值为准。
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
  onScrubDate?: (dateString: string) => void;
  onScrubEnd?: () => void;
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
  onScrubDate,
  onScrubEnd,
}: MoonPhasePanelProps) {
  const activeIndex = phaseIndexFromAngle(phaseAngle);
  const total = lunarMonth.days.length;
  const [hoverDay, setHoverDay] = useState<number | null>(null);

  const pickDay = useCallback(
    (index: number) => {
      const day = lunarMonth.days[Math.min(Math.max(index, 0), lunarMonth.days.length - 1)];
      if (!day || !onScrubDate) return;
      setHoverDay(day.day);
      onScrubDate(clampDateString(day.dateString));
    },
    [lunarMonth.days, onScrubDate],
  );

  // 月亮盘：角度 → 农历日序号（朔在 0°，望在 180°）
  const discScrub = useDragSurface({
    onPoint: ({ clientX, clientY, element }) => {
      const angle = radialAngle(element, clientX, clientY);
      pickDay(Math.round((angle / 360) * total) % total);
    },
    onEnd: () => {
      setHoverDay(null);
      onScrubEnd?.();
    },
    onStep: (delta) => {
      const currentIndex = lunarMonth.days.findIndex((day) => day.dateString === dateString);
      pickDay((currentIndex >= 0 ? currentIndex : 0) + delta);
      onScrubEnd?.();
    },
  });

  // 逐日条带：横向位置 → 格序号
  const stripScrub = useDragSurface({
    onPoint: ({ x }) => pickDay(Math.floor(x * total)),
    onEnd: () => {
      setHoverDay(null);
      onScrubEnd?.();
    },
    onStep: (delta) => {
      const currentIndex = lunarMonth.days.findIndex((day) => day.dateString === dateString);
      pickDay((currentIndex >= 0 ? currentIndex : 0) + delta);
      onScrubEnd?.();
    },
  });

  return (
    <div className="space-y-5">
      {/*
        这一块同时出现在「动画剧场」（整页宽）和「补救面板」的 260px 动画栏里。
        所以不能按视口宽度（sm:）切换成横排：补救栏在桌面上也只有 260px。
        判据是**容器宽度**（@container），窄了就上下排、图自己缩小、文字换行。
      */}
      <div className="@container">
        <div className="flex flex-col items-center gap-4 @md:flex-row @md:items-start @md:justify-between">
          <div className="flex w-full min-w-0 flex-col items-center gap-4 text-center @md:w-auto @md:flex-row @md:items-start @md:text-left">
            <div
              ref={discScrub.ref}
              {...discScrub.handlers}
              role="slider"
              tabIndex={0}
              aria-label="拖动月亮盘改变日期"
              aria-valuemin={1}
              aria-valuemax={total}
              aria-valuenow={hoverDay ?? lunarMonth.days.find((day) => day.dateString === dateString)?.day ?? 1}
              className={`w-full max-w-[176px] shrink-0 rounded-full p-1 outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${scrubRingClassName} @md:w-auto`}
            >
              <div className="pointer-events-none">
                <MoonDisc phaseAngle={phaseAngle} size={withHalo ? 176 : 120} halo={withHalo} label={phaseName} />
              </div>
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold tracking-[0.18em] text-sky-700">这一天的月相</p>
              <p className="mt-2 break-words text-[28px] font-semibold leading-tight text-slate-900">{phaseName}</p>
              <p className="mt-1.5 text-[15px] text-slate-600">
                照亮 {(illumination * 100).toFixed(1)}%
                <span className="mx-1.5 text-slate-300">·</span>
                相位角 {phaseAngle.toFixed(1)}°
              </p>
              <p className="mt-1.5 break-words text-[13px] leading-6 text-slate-500">
                {dateString} · 观测时刻 20:00（北京时间）
              </p>
            </div>
          </div>
          <ScrubHint
            label="拖月亮盘绕一圈 = 一个农历月"
            hint="或拖下方逐日条带"
            className="shrink-0 justify-center @md:justify-end"
          />
        </div>
      </div>

      {/* 八个标准相位：点一下跳到那一相，拖动改日期 */}
      <div>
        <p className="mb-3 text-[13px] font-semibold uppercase tracking-[0.16em] text-slate-500">八相全景</p>
        <div className="grid grid-cols-4 gap-2.5 sm:grid-cols-8">
          {EIGHT_PHASES.map((phase, index) => {
            const active = index === activeIndex;
            return (
              <motion.div
                key={phase.label}
                animate={active ? { y: -3 } : { y: 0 }}
                transition={{ type: 'spring', stiffness: 260, damping: 20 }}
                className={
                  active
                    ? 'flex flex-col items-center gap-1.5 rounded-2xl border border-slate-900 bg-slate-900 px-1 py-2.5 text-white'
                    : 'flex flex-col items-center gap-1.5 rounded-2xl border border-slate-200 bg-white px-1 py-2.5 text-slate-600'
                }
              >
                <MoonDisc phaseAngle={phase.angle} size={46} halo={false} showCraters={false} />
                <span className="text-[11px] font-semibold">{phase.label}</span>
                <span className={active ? 'text-[10px] text-slate-300' : 'text-[10px] text-slate-400'}>
                  {phase.angle}°
                </span>
              </motion.div>
            );
          })}
        </div>
        <p className="mt-2.5 text-[13px] leading-6 text-slate-500">
          {EIGHT_PHASES[activeIndex].label}：{EIGHT_PHASES[activeIndex].hint}
        </p>
      </div>

      {/* 当月逐日条带：可拖动 */}
      <div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[13px] font-semibold uppercase tracking-[0.16em] text-slate-500">
            本月逐日（{lunarMonth.isLeapMonth ? '闰' : ''}
            {lunarMonth.monthName} · 共 {total} 天）
          </p>
          <p className="text-xs text-slate-400">拖动选中任意一天</p>
        </div>
        <div
          ref={stripScrub.ref}
          {...stripScrub.handlers}
          role="slider"
          tabIndex={0}
          aria-label="拖动选择本月任意一天"
          aria-valuemin={1}
          aria-valuemax={total}
          aria-valuenow={hoverDay ?? lunarMonth.todayIndex + 1}
          className={`flex gap-1 overflow-x-auto rounded-2xl p-1 outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${scrubSurfaceClassName}`}
        >
          {lunarMonth.days.map((day) => {
            const isCurrent = day.dateString === dateString;
            const isHover = hoverDay === day.day;
            return (
              <div
                key={day.dateString}
                className={
                  isCurrent || isHover
                    ? 'flex w-12 shrink-0 flex-col items-center gap-1.5 rounded-2xl border border-slate-900 bg-slate-900 py-2.5 text-white'
                    : 'flex w-12 shrink-0 flex-col items-center gap-1.5 rounded-2xl border border-slate-200 bg-white py-2.5 text-slate-500'
                }
              >
                <MoonDisc phaseAngle={day.phaseAngle} size={30} halo={false} showCraters={false} />
                <span className="text-[11px] font-semibold">{day.day === 1 ? '初一' : day.day}</span>
                <span className="text-[10px] text-slate-400">{Math.round(day.illumination * 100)}%</span>
              </div>
            );
          })}
        </div>
        <p className="mt-2.5 text-xs leading-5 text-slate-400">
          条带上的相位按每一天 20:00 现算；拖动只改日期，数值以最终结果为准。
        </p>
      </div>
    </div>
  );
}

export default MoonPhasePanel;

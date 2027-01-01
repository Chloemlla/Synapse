import React, { useCallback, useRef } from 'react';
import { motion } from 'framer-motion';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { ScrubHint, addDays, radialAngle, scrubRingClassName, useDragSurface } from './scrub';

/**
 * 十二时辰盘 + 五更带。
 *
 * 盘面按「子时在上、顺时针排布」画：0 点在正上方，23:00 在它左边半格。
 * 指针位置由当前小时决定；五更作为外圈弧段标出，更鼓与时辰是两套并行刻度。
 */
export interface ShichenClockProps {
  hour: number;
  currentIndex: number;
  items: Array<{ name: string; branch: string; startHour: number; endHour: number; isCurrent: boolean }>;
  watches: Array<{ name: string; startHour: number; endHour: number; isCurrent: boolean }>;
  dayGanzhi: string;
  size?: number;
  className?: string;
  /** 当前日期：拖过午夜时用来推算 +1 / -1 天。 */
  dateString?: string;
  onScrubDate?: (dateString: string) => void;
  onScrubEnd?: () => void;
}

const RADIUS = 92;
const DAY_NIGHT_RADIUS = RADIUS - 11;

/** 把小时映射成盘面角度：23:00 在正上方偏左，0 点正上方。 */
function hourAngle(hour: number): number {
  return (hour / 24) * 360;
}

/** 通用顺时针弧段（0° 在正上方）。 */
function clockArc(radius: number, startHour: number, endHour: number): string {
  const from = hourAngle(startHour);
  const span = endHour > startHour ? (endHour - startHour) * 15 : (24 - startHour + endHour) * 15;
  const to = from + span;
  const large = span > 180 ? 1 : 0;
  const sx = Math.sin((from * Math.PI) / 180) * radius;
  const sy = -Math.cos((from * Math.PI) / 180) * radius;
  const ex = Math.sin((to * Math.PI) / 180) * radius;
  const ey = -Math.cos((to * Math.PI) / 180) * radius;
  return `M ${sx.toFixed(2)} ${sy.toFixed(2)} A ${radius} ${radius} 0 ${large} 1 ${ex.toFixed(2)} ${ey.toFixed(2)}`;
}

export function ShichenClock({
  hour,
  currentIndex,
  items,
  watches,
  dayGanzhi,
  size = 260,
  className = '',
  dateString,
  onScrubDate,
  onScrubEnd,
}: ShichenClockProps) {
  const reduced = useReducedMotion();
  const pointerAngle = hourAngle(hour + 0.5);

  // 连续小时：记录跨过午夜累计的偏移，才能把「23:59 → 00:01」识别成 +1 天而不是 -1 天。
  const anchor = useRef<{ continuousHour: number; lastHour: number } | null>(null);

  const applyAngle = useCallback(
    (angle: number) => {
      if (!dateString || !onScrubDate) return;
      const targetHour = (angle / 360) * 24;
      if (!anchor.current) {
        anchor.current = { continuousHour: hour, lastHour: targetHour };
        return;
      }
      let delta = targetHour - anchor.current.lastHour;
      if (delta > 12) delta -= 24;
      if (delta < -12) delta += 24;
      anchor.current.continuousHour += delta;
      anchor.current.lastHour = targetHour;
      const dayOffset = Math.floor(anchor.current.continuousHour / 24);
      onScrubDate(addDays(dateString, dayOffset));
    },
    [dateString, onScrubDate, hour],
  );

  const scrub = useDragSurface({
    onPoint: ({ clientX, clientY, element }) => applyAngle(radialAngle(element, clientX, clientY)),
    onEnd: () => {
      anchor.current = null;
      onScrubEnd?.();
    },
    onStep: (delta) => {
      if (!dateString || !onScrubDate) return;
      onScrubDate(addDays(dateString, delta));
      onScrubEnd?.();
    },
  });

  const currentItem = items[currentIndex];
  const currentWatch = watches.find((watch) => watch.isCurrent);

  return (
    <div className={`flex flex-col items-center gap-3 ${className}`}>
      <div
        ref={scrub.ref}
        {...scrub.handlers}
        role="slider"
        tabIndex={0}
        aria-label="拖动时辰盘改变时辰与日期"
        aria-valuemin={0}
        aria-valuemax={23}
        aria-valuenow={hour}
        className={`relative rounded-full outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-sky-400 ${scrub.dragging ? 'ring-2 ring-rose-700/35' : ''} ${scrubRingClassName}`}
        style={{ width: size, maxWidth: '100%' }}
      >
        <svg viewBox="-140 -140 280 280" className="block h-auto w-full" role="img" aria-label="十二时辰盘">
          {/* 外圈：五更弧段与更名标签 */}
          {watches.map((watch, index) => {
            const rawSpan = watch.endHour > watch.startHour ? watch.endHour - watch.startHour : 24 - watch.startHour + watch.endHour;
            const from = hourAngle(watch.startHour) + 1.2;
            const to = hourAngle(watch.startHour + rawSpan) - 1.2;
            const midRad = (hourAngle(watch.startHour + rawSpan / 2) * Math.PI) / 180;
            const r = RADIUS + 16;
            const labelR = RADIUS + 30;
            const sx = Math.sin((from * Math.PI) / 180) * r;
            const sy = -Math.cos((from * Math.PI) / 180) * r;
            const ex = Math.sin((to * Math.PI) / 180) * r;
            const ey = -Math.cos((to * Math.PI) / 180) * r;
            const watchShort = watch.name.slice(0, 2) || `${index + 1}更`;
            return (
              <g key={watch.name}>
                <motion.path
                  d={`M ${sx.toFixed(2)} ${sy.toFixed(2)} A ${r} ${r} 0 0 1 ${ex.toFixed(2)} ${ey.toFixed(2)}`}
                  fill="none"
                  stroke={watch.isCurrent ? '#0284c7' : '#cbd5e1'}
                  strokeWidth={watch.isCurrent ? 5 : 2.5}
                  strokeLinecap="round"
                  initial={reduced ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={reduced ? { duration: 0 } : { delay: 0.05 * index }}
                />
                <text
                  x={Math.sin(midRad) * labelR}
                  y={-Math.cos(midRad) * labelR}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  className={watch.isCurrent ? 'fill-sky-700 text-[9px] font-bold' : 'fill-slate-400 text-[8.5px]'}
                >
                  {watchShort}
                </text>
              </g>
            );
          })}

          {/* 24 小时细刻度 */}
          {Array.from({ length: 24 }, (_, h) => {
            const rad = (hourAngle(h) * Math.PI) / 180;
            const isMajor = h % 2 === 1;
            const inner = RADIUS + 6;
            const outer = isMajor ? RADIUS + 10.5 : RADIUS + 8.5;
            return (
              <line
                key={`tick-${h}`}
                x1={Math.sin(rad) * inner}
                y1={-Math.cos(rad) * inner}
                x2={Math.sin(rad) * outer}
                y2={-Math.cos(rad) * outer}
                stroke={isMajor ? '#94a3b8' : '#cbd5e1'}
                strokeWidth={isMajor ? 1.1 : 0.7}
              />
            );
          })}

          {/* 内侧昼夜参考弧：白昼 06–18 暖琥珀，夜晚 18–06 冷石板 */}
          <path
            d={clockArc(DAY_NIGHT_RADIUS, 6, 18)}
            fill="none"
            stroke="#fef3c7"
            strokeWidth="5"
            opacity="0.95"
          />
          <path
            d={clockArc(DAY_NIGHT_RADIUS, 18, 6)}
            fill="none"
            stroke="#e2e8f0"
            strokeWidth="5"
            opacity="0.85"
          />

          {/* 主圈：十二时辰 */}
          {items.map((item) => {
            const active = item.isCurrent;
            return (
              <path
                key={item.name}
                d={clockArc(RADIUS, item.startHour, item.endHour)}
                fill="none"
                stroke={active ? '#be123c' : '#e2e8f0'}
                strokeWidth={active ? 11.5 : 8.5}
                strokeLinecap="butt"
              />
            );
          })}

          {/* 时辰名 */}
          {items.map((item) => {
            const midHour = item.startHour + 1;
            const angle = hourAngle(midHour) * (Math.PI / 180);
            const x = Math.sin(angle) * 63;
            const y = -Math.cos(angle) * 63;
            return (
              <g key={`label-${item.name}`}>
                <text
                  x={x}
                  y={y - 2.5}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  className={item.isCurrent ? 'fill-rose-800 text-[12px] font-bold' : 'fill-slate-600 text-[11px]'}
                >
                  {item.branch}
                </text>
                <text
                  x={x}
                  y={y + 8.5}
                  textAnchor="middle"
                  className="fill-slate-400 text-[7.5px] tabular-nums"
                >
                  {String(item.startHour).padStart(2, '0')}–{String(item.endHour).padStart(2, '0')}
                </text>
              </g>
            );
          })}

          {/* 表盘中心信息 */}
          <circle cx="0" cy="0" r="46" fill="#f8fafc" stroke="#e2e8f0" />
          <text x="0" y="-12" textAnchor="middle" className="fill-slate-900 text-[17px] font-semibold">
            {currentItem?.name || ''}
          </text>
          <text x="0" y="6" textAnchor="middle" className="fill-slate-500 text-[10px] tabular-nums">
            {String(Math.floor(hour)).padStart(2, '0')}:00（北京）
          </text>
          <text x="0" y="23" textAnchor="middle" className="fill-slate-400 text-[10px]">
            {dayGanzhi}日
          </text>

          {/* 指针 */}
          <motion.g
            initial={false}
            animate={{ rotate: pointerAngle }}
            transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 50, damping: 14 }}
            style={{ transformOrigin: '0px 0px' }}
          >
            <line x1="0" y1="48" x2="0" y2={-RADIUS + 6} stroke="#0f172a" strokeWidth="2.5" strokeLinecap="round" />
            <circle cx="0" cy={-RADIUS + 6} r="3.8" fill="#be123c" />
          </motion.g>
        </svg>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-2 text-xs tabular-nums">
        <span className="rounded-full border border-rose-200 bg-rose-50 px-3 py-1.5 font-semibold text-rose-800">
          当前：{currentItem?.name || '—'}
        </span>
        <span className="rounded-full border border-sky-200 bg-sky-50 px-3 py-1.5 font-semibold text-sky-700">
          {currentWatch?.name || '—'}
        </span>
        <span className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-slate-600">
          {dayGanzhi}日
        </span>
      </div>
      <ScrubHint
        className="justify-center"
        label="拖动表盘 = 改时辰与日期"
        hint="转过午夜会进到下一天"
        dateString={dateString}
        active={scrub.dragging}
      />
    </div>
  );
}

export default ShichenClock;

import React, { useCallback, useRef } from 'react';
import { motion } from 'framer-motion';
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

/** 把小时映射成盘面角度：23:00 在正上方偏左，0 点正上方。 */
function hourAngle(hour: number): number {
  return (hour / 24) * 360;
}

/** 十二时辰扇区：每个时辰 2 小时，从 startHour 到 endHour。 */
function shichenArc(startHour: number, endHour: number): string {
  const from = hourAngle(startHour);
  const span = endHour > startHour ? (endHour - startHour) * 15 : (24 - startHour + endHour) * 15;
  const to = from + span;
  const large = span > 180 ? 1 : 0;
  const sx = Math.sin((from * Math.PI) / 180) * RADIUS;
  const sy = -Math.cos((from * Math.PI) / 180) * RADIUS;
  const ex = Math.sin((to * Math.PI) / 180) * RADIUS;
  const ey = -Math.cos((to * Math.PI) / 180) * RADIUS;
  return `M ${sx.toFixed(2)} ${sy.toFixed(2)} A ${RADIUS} ${RADIUS} 0 ${large} 1 ${ex.toFixed(2)} ${ey.toFixed(2)}`;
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
        className={`relative rounded-full outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${scrubRingClassName}`}
        style={{ width: size, maxWidth: '100%' }}
      >
        <svg viewBox="-120 -120 240 240" className="block h-auto w-full" role="img" aria-label="十二时辰盘">
          {/* 外圈：五更 */}
          {watches.map((watch, index) => {
            const from = hourAngle(watch.startHour) + 1.2;
            const to = hourAngle(watch.endHour > watch.startHour ? watch.endHour : 24 + watch.endHour) - 1.2;
            const r = RADIUS + 18;
            const sx = Math.sin((from * Math.PI) / 180) * r;
            const sy = -Math.cos((from * Math.PI) / 180) * r;
            const ex = Math.sin((to * Math.PI) / 180) * r;
            const ey = -Math.cos((to * Math.PI) / 180) * r;
            return (
              <motion.path
                key={watch.name}
                d={`M ${sx.toFixed(2)} ${sy.toFixed(2)} A ${r} ${r} 0 0 1 ${ex.toFixed(2)} ${ey.toFixed(2)}`}
                fill="none"
                stroke={watch.isCurrent ? '#0284c7' : '#cbd5e1'}
                strokeWidth={watch.isCurrent ? 5 : 2.5}
                strokeLinecap="round"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.05 * index }}
              />
            );
          })}

          {/* 内圈：十二时辰 */}
          {items.map((item) => {
            const active = item.isCurrent;
            return (
              <path
                key={item.name}
                d={shichenArc(item.startHour, item.endHour)}
                fill="none"
                stroke={active ? '#0f172a' : '#e2e8f0'}
                strokeWidth={active ? 12 : 9}
                strokeLinecap="butt"
              />
            );
          })}

          {/* 时辰名 */}
          {items.map((item) => {
            const midHour = item.startHour + 1;
            const angle = hourAngle(midHour) * (Math.PI / 180);
            const x = Math.sin(angle) * (RADIUS - 24);
            const y = -Math.cos(angle) * (RADIUS - 24);
            return (
              <g key={`label-${item.name}`}>
                <text
                  x={x}
                  y={y - 2}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  className={item.isCurrent ? 'fill-slate-900 text-[11px] font-bold' : 'fill-slate-500 text-[10px]'}
                >
                  {item.branch}
                </text>
                <text
                  x={x}
                  y={y + 10}
                  textAnchor="middle"
                  className="fill-slate-400 text-[7.5px]"
                >
                  {String(item.startHour).padStart(2, '0')}–{String(item.endHour).padStart(2, '0')}
                </text>
              </g>
            );
          })}

          {/* 表盘中心信息 */}
          <circle cx="0" cy="0" r="46" fill="#f8fafc" stroke="#e2e8f0" />
          <text x="0" y="-12" textAnchor="middle" className="fill-slate-900 text-[16px] font-semibold">
            {items[currentIndex]?.name || ''}
          </text>
          <text x="0" y="6" textAnchor="middle" className="fill-slate-500 text-[9px]">
            {String(Math.floor(hour)).padStart(2, '0')}:00（北京）
          </text>
          <text x="0" y="22" textAnchor="middle" className="fill-slate-400 text-[9px]">
            {dayGanzhi}日
          </text>

          {/* 指针 */}
          <motion.g
            initial={false}
            animate={{ rotate: pointerAngle }}
            transition={{ type: 'spring', stiffness: 50, damping: 14 }}
            style={{ transformOrigin: '0px 0px' }}
          >
            <line x1="0" y1="50" x2="0" y2={-RADIUS + 6} stroke="#0f172a" strokeWidth="2.5" strokeLinecap="round" />
            <circle cx="0" cy={-RADIUS + 6} r="3.5" fill="#0f172a" />
          </motion.g>
        </svg>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-2 text-[11px]">
        <span className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-slate-600">
          当前：{items[currentIndex]?.name || '—'}
        </span>
        <span className="rounded-full border border-sky-200 bg-sky-50 px-2.5 py-1 text-sky-700">
          {watches.find((watch) => watch.isCurrent)?.name || '—'}
        </span>
        <span className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-slate-600">
          {dayGanzhi}日
        </span>
      </div>
      <ScrubHint className="justify-center" label="拖动表盘 = 改时辰与日期" hint="转过午夜会进到下一天" dateString={dateString} />
    </div>
  );
}

export default ShichenClock;

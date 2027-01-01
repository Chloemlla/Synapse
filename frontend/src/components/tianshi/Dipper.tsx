import React, { useCallback } from 'react';
import { motion } from 'framer-motion';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { ScrubHint, cwEastAngle, scrubRingClassName, useDragSurface } from './scrub';

/**
 * 北斗绕极：七星绕北天极周日旋转，斗柄朝向随季节改变。
 *
 * 画法用真实近似坐标（各星的极角与方位角），所以斗柄形状与真实天空一致；
 * 外圈标出东南西北，当前季节用高亮弧段标出，对应《鹖冠子·环流》的四句话。
 *
 * 角度约定：按星图顺时针方向（0° 东 +x → 90° 南 +y → 180° 西 -x → 270° 北 -y），
 * 摇光（斗柄末梢）基准方位角 332° 接近正东，故正角度顺时针旋转与四季方位严格一致。
 */
export interface DipperProps {
  /** 0 = 春（斗柄东），90 = 夏（南），180 = 秋（西），270 = 冬（北）。 */
  seasonAngle: number;
  seasonLabel?: string;
  season?: 'spring' | 'summer' | 'autumn' | 'winter';
  className?: string;
  size?: number;
  /** 拖动时报告目标太阳黄经；由父组件换算成日期。 */
  onScrubAngle?: (angle: number) => void;
  onScrubEnd?: () => void;
  dateString?: string;
}

const STARS: Array<{ name: string; polarAngle: number; azimuth: number; size: number }> = [
  { name: '天枢', polarAngle: 28, azimuth: 200, size: 3.4 },
  { name: '天璇', polarAngle: 33, azimuth: 222, size: 3.1 },
  { name: '天玑', polarAngle: 40, azimuth: 246, size: 2.9 },
  { name: '天权', polarAngle: 46, azimuth: 263, size: 2.7 },
  { name: '玉衡', polarAngle: 44, azimuth: 288, size: 3.1 },
  { name: '开阳', polarAngle: 43, azimuth: 310, size: 3.3 },
  { name: '摇光', polarAngle: 42, azimuth: 332, size: 3.1 },
];

const SEASONS: Array<{ key: NonNullable<DipperProps['season']>; label: string; dir: string; zh: string; angle: number }> = [
  { key: 'spring', label: '春', dir: '东', zh: '斗柄东指', angle: 0 },
  { key: 'summer', label: '夏', dir: '南', zh: '斗柄南指', angle: 90 },
  { key: 'autumn', label: '秋', dir: '西', zh: '斗柄西指', angle: 180 },
  { key: 'winter', label: '冬', dir: '北', zh: '斗柄北指', angle: 270 },
];

const RADIUS = 92;

function polarToXY(polarAngle: number, azimuth: number, radius = RADIUS): { x: number; y: number } {
  const r = (polarAngle / 90) * radius;
  const a = (azimuth * Math.PI) / 180;
  return { x: Math.cos(a) * r, y: Math.sin(a) * r };
}

export function Dipper({
  seasonAngle,
  seasonLabel,
  season,
  className = '',
  size = 260,
  onScrubAngle,
  onScrubEnd,
  dateString,
}: DipperProps) {
  const reduced = useReducedMotion();
  const normalized = ((seasonAngle % 360) + 360) % 360;

  const applyAngle = useCallback(
    (angle: number) => {
      onScrubAngle?.(((angle % 360) + 360) % 360);
    },
    [onScrubAngle],
  );

  const scrub = useDragSurface({
    onPoint: ({ clientX, clientY, element }) => applyAngle(cwEastAngle(element, clientX, clientY)),
    onEnd: () => onScrubEnd?.(),
    onStep: (delta) => {
      applyAngle(normalized + delta * 10);
      onScrubEnd?.();
    },
  });

  const activeSeason = season || (normalized < 90 ? 'spring' : normalized < 180 ? 'summer' : normalized < 270 ? 'autumn' : 'winter');
  const activeSeasonAngle = SEASONS.find((item) => item.key === activeSeason)?.angle ?? 0;

  return (
    <div className={`flex flex-col items-center gap-3 ${className}`}>
      <div
        ref={scrub.ref}
        {...scrub.handlers}
        role="slider"
        tabIndex={0}
        aria-label="拖动北斗改变日期"
        aria-valuemin={0}
        aria-valuemax={359}
        aria-valuenow={Math.round(normalized)}
        className={`relative rounded-full outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-sky-400 ${scrub.dragging ? 'ring-2 ring-rose-700/35' : ''} ${scrubRingClassName}`}
        style={{ width: size, maxWidth: '100%' }}
      >
        <svg viewBox="-146 -146 292 292" className="block h-auto w-full" role="img" aria-label="北斗绕极示意">
          <circle cx="0" cy="0" r="118" fill="#0f172a" />

          {/* 同心星轨参考环 */}
          <circle cx="0" cy="0" r="42" fill="none" stroke="#1e293b" strokeWidth="0.8" strokeDasharray="3 4" />
          <circle cx="0" cy="0" r="74" fill="none" stroke="#1e293b" strokeWidth="0.8" strokeDasharray="3 4" />

          {/* 星空底纹 */}
          {Array.from({ length: 48 }, (_, index) => {
            const angle = (index * 137.5 * Math.PI) / 180;
            const r = 40 + ((index * 53) % 70);
            return (
              <circle
                key={`star-${index}`}
                cx={Math.cos(angle) * r}
                cy={Math.sin(angle) * r}
                r={index % 7 === 0 ? 1.1 : 0.6}
                fill="#bae6fd"
                opacity={0.25 + (index % 5) * 0.1}
              />
            );
          })}

          {/* 地平圈刻度 */}
          {Array.from({ length: 60 }, (_, index) => {
            const angle = (index * 6 * Math.PI) / 180;
            const inner = index % 5 === 0 ? 104 : 110;
            return (
              <line
                key={`tick-${index}`}
                x1={Math.cos(angle) * inner}
                y1={Math.sin(angle) * inner}
                x2={Math.cos(angle) * 118}
                y2={Math.sin(angle) * 118}
                stroke="#334155"
                strokeWidth="0.7"
              />
            );
          })}

          {/* 四象方位（r=131，留足 viewBox 边距防止裁切） */}
          {SEASONS.map((item) => {
            const radians = (item.angle * Math.PI) / 180;
            const active = item.key === activeSeason;
            const dotX = Math.cos(radians) * 118;
            const dotY = Math.sin(radians) * 118;
            return (
              <g key={item.key}>
                {active && (
                  <motion.circle
                    cx={dotX}
                    cy={dotY}
                    r="5.5"
                    fill="#38bdf8"
                    animate={reduced ? undefined : { opacity: [0.6, 1, 0.6], scale: [1, 1.18, 1] }}
                    transition={{ duration: 2.4, repeat: Infinity }}
                    style={{ transformOrigin: `${dotX}px ${dotY}px` }}
                  />
                )}
                <text
                  x={Math.cos(radians) * 131}
                  y={Math.sin(radians) * 131}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fill={active ? '#0f172a' : '#64748b'}
                  fontSize={active ? 12 : 10.5}
                  fontWeight={active ? 700 : 500}
                >
                  {item.label}
                </text>
              </g>
            );
          })}

          {/* 斗柄指向虚线：与 SVG 顺时针正角一致 */}
          <motion.g
            initial={false}
            animate={{ rotate: activeSeasonAngle }}
            transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 38, damping: 15 }}
            style={{ transformOrigin: '0px 0px' }}
          >
            <line x1="0" y1="0" x2={RADIUS + 18} y2="0" stroke="#38bdf8" strokeWidth="1.6" strokeDasharray="5 4" opacity="0.75" />
          </motion.g>

          {/* 北斗本体：随季节顺时针旋转（东→南→西→北） */}
          <motion.g
            initial={false}
            animate={{ rotate: normalized }}
            transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 38, damping: 15 }}
            style={{ transformOrigin: '0px 0px' }}
          >
            {STARS.slice(0, -1).map((from, index) => {
              const to = STARS[index + 1];
              const a = polarToXY(from.polarAngle, from.azimuth);
              const b = polarToXY(to.polarAngle, to.azimuth);
              return <line key={`${from.name}-${to.name}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#7dd3fc" strokeWidth="1.5" />;
            })}

            {STARS.map((star, index) => {
              const point = polarToXY(star.polarAngle, star.azimuth);
              const isHandle = index >= 4;
              return (
                <g key={star.name}>
                  <motion.circle
                    cx={point.x}
                    cy={point.y}
                    r={star.size}
                    fill={isHandle ? '#fde68a' : '#f1f5f9'}
                    animate={reduced ? undefined : { opacity: [0.7, 1, 0.7] }}
                    transition={{ duration: 2.6 + index * 0.25, repeat: Infinity, ease: 'easeInOut' }}
                  />
                  <text x={point.x + 6} y={point.y - 4} fill="#94a3b8" fontSize="7">
                    {star.name}
                  </text>
                </g>
              );
            })}
          </motion.g>

          {/* 北天极 */}
          <circle cx="0" cy="0" r="4.5" fill="#f8fafc" />
          <circle cx="0" cy="0" r="11" fill="none" stroke="#475569" strokeWidth="0.9" />
          <text x="0" y="-18" textAnchor="middle" fill="#94a3b8" fontSize="8">
            北天极
          </text>
        </svg>
      </div>

      {/* 四季快捷跳转 */}
      {onScrubAngle && (
        <div className="flex flex-wrap items-center justify-center gap-1.5">
          {SEASONS.map((item) => {
            const active = item.key === activeSeason;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  onScrubAngle(item.angle);
                  onScrubEnd?.();
                }}
                className={
                  active
                    ? 'rounded-full border border-sky-300 bg-sky-50 px-3 py-1 text-xs font-semibold text-sky-800 transition-colors'
                    : 'rounded-full border border-slate-200 bg-white px-3 py-1 text-xs text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900'
                }
              >
                {item.label} · {item.dir}
              </button>
            );
          })}
        </div>
      )}

      <div className="text-center">
        <p className="text-sm font-semibold text-slate-900">{seasonLabel || SEASONS.find((item) => item.key === activeSeason)?.zh}</p>
        <p className="mt-1.5 text-xs leading-5 text-slate-400">
          「斗柄东指，天下皆春；南指，天下皆夏；西指，天下皆秋；北指，天下皆冬。」—— 《鹖冠子·环流》
        </p>
        <ScrubHint
          className="mt-2.5 justify-center"
          label="拖动星空 = 改日期"
          hint="顺时针转一圈约一年"
          dateString={dateString}
          active={scrub.dragging}
        />
      </div>
    </div>
  );
}

export default Dipper;

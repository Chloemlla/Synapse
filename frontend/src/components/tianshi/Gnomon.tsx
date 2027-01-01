import React, { useCallback } from 'react';
import { motion } from 'framer-motion';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { ScrubHint, dayOfYear, daysInYear, parseDateString, scrubSurfaceClassName, yearOf, useDragSurface } from './scrub';

/**
 * 圭表：正午日影 + 全年影长曲线。
 *
 * 上半部是「同一天正午」的影子：太阳高度角越高影子越短。
 * 下半部严格按公历自然年（1月1日 → 12月31日，ratio 0–1）展开：
 * 夏至（约 0.468）为谷底（最短）、冬至（约 0.968）为峰值（最长），
 * 与横向拖动上报的 `onScrubDayRatio` 保持完全一致。
 */
export interface GnomonProps {
  /** 当天正午影长与杆高之比（0–4）。 */
  noonShadowRatio?: number;
  winterSolsticeDate?: string;
  summerSolsticeDate?: string;
  /** 当前太阳黄经，用于在没有日期时回推年进度。 */
  solarLongitude?: number;
  className?: string;
  size?: number;
  /** 在当前年的第几天上拖动（0–1）；由父组件换算成日期。 */
  onScrubDayRatio?: (ratio: number) => void;
  onScrubEnd?: () => void;
  dateString?: string;
}

const TROPICAL_YEAR_DAYS = 365.2422;
const SPRING_EQUINOX_DAY = 79.5;
const CURVE_WIDTH = 320;
const CURVE_HEIGHT = 104;
const CURVE_PAD_X = 22;
const CURVE_PAD_TOP = 20;
const CURVE_PAD_BOTTOM = 24;

const KEY_TERM_MARKERS: Array<{ label: string; shortLabel: string; ratio: number; position: 'top' | 'bottom'; anchor?: 'start' | 'middle' | 'end' }> = [
  { label: '春分', shortLabel: '春分', ratio: SPRING_EQUINOX_DAY / TROPICAL_YEAR_DAYS, position: 'bottom', anchor: 'middle' },
  { label: '夏至（最短）', shortLabel: '夏至', ratio: (SPRING_EQUINOX_DAY + TROPICAL_YEAR_DAYS * 0.25) / TROPICAL_YEAR_DAYS, position: 'bottom', anchor: 'middle' },
  { label: '秋分', shortLabel: '秋分', ratio: (SPRING_EQUINOX_DAY + TROPICAL_YEAR_DAYS * 0.5) / TROPICAL_YEAR_DAYS, position: 'bottom', anchor: 'middle' },
  { label: '冬至（最长）', shortLabel: '冬至', ratio: (SPRING_EQUINOX_DAY + TROPICAL_YEAR_DAYS * 0.75) / TROPICAL_YEAR_DAYS, position: 'top', anchor: 'end' },
];

/** 把公历年进度 t（0–1）换算为近似太阳黄经（度，0° = 春分）。 */
function solarLongitudeFromYearRatio(t: number): number {
  return ((((t * TROPICAL_YEAR_DAYS - SPRING_EQUINOX_DAY) / TROPICAL_YEAR_DAYS) * 360) % 360 + 360) % 360;
}

/** 根据太阳黄经估算影长比例：夏至（90°）最短、冬至（270°）最长。 */
function shadowRatioAtAngle(angleDeg: number): number {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return 0.45 + ((1 - Math.cos(rad)) / 2) * 1.95;
}

function pointForRatio(ratio: number): { x: number; y: number } {
  const t = Math.min(1, Math.max(0, ratio));
  const angle = solarLongitudeFromYearRatio(t);
  const sRatio = shadowRatioAtAngle(angle);
  const plotW = CURVE_WIDTH - CURVE_PAD_X * 2;
  const plotH = CURVE_HEIGHT - CURVE_PAD_TOP - CURVE_PAD_BOTTOM;
  return {
    x: CURVE_PAD_X + t * plotW,
    y: CURVE_PAD_TOP + (1 - (sRatio - 0.45) / 1.95) * plotH,
  };
}

/** 按自然年（1月1日 → 12月31日）生成全年影长曲线与当前日期标记点。 */
function shadowCurve(currentRatio: number): { path: string; marker: { x: number; y: number } } {
  const steps = 120;
  const points: Array<{ x: number; y: number }> = [];
  for (let i = 0; i <= steps; i += 1) {
    points.push(pointForRatio(i / steps));
  }
  return {
    path: points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' '),
    marker: pointForRatio(currentRatio),
  };
}

export function Gnomon({
  noonShadowRatio = 1.2,
  winterSolsticeDate,
  summerSolsticeDate,
  solarLongitude = 0,
  className = '',
  size = 260,
  onScrubDayRatio,
  onScrubEnd,
  dateString,
}: GnomonProps) {
  const reduced = useReducedMotion();
  const poleHeight = 70;
  const groundY = 58;
  const ratio = Math.min(Math.max(noonShadowRatio, 0.05), 3.2);
  const shadowLength = Math.max(18, Math.min(142, ratio * poleHeight));

  const normalizedLon = ((solarLongitude % 360) + 360) % 360;
  const validDate = dateString && parseDateString(dateString) !== null ? dateString : null;
  const currentDayRatio = validDate
    ? Math.min(1, Math.max(0, (dayOfYear(validDate) - 1) / Math.max(1, daysInYear(yearOf(validDate)) - 1)))
    : ((((normalizedLon * TROPICAL_YEAR_DAYS) / 360 + SPRING_EQUINOX_DAY) % TROPICAL_YEAR_DAYS) + TROPICAL_YEAR_DAYS) %
      TROPICAL_YEAR_DAYS /
      TROPICAL_YEAR_DAYS;

  const curve = shadowCurve(currentDayRatio);
  const sunX = -68 + ratio * 7;
  const sunY = -52 + ratio * 7.5;

  const applyRatio = useCallback(
    (nextRatio: number) => {
      onScrubDayRatio?.(Math.min(1, Math.max(0, nextRatio)));
    },
    [onScrubDayRatio],
  );

  const scrub = useDragSurface({
    onPoint: ({ x }) => applyRatio(x),
    onEnd: () => onScrubEnd?.(),
    onStep: (delta) => {
      applyRatio(currentDayRatio + delta * 0.01);
      onScrubEnd?.();
    },
  });

  return (
    <div className={`flex flex-col items-center gap-4 ${className}`}>
      <svg
        viewBox="-115 -80 270 165"
        className="block h-auto w-full"
        style={{ maxWidth: size + 40 }}
        role="img"
        aria-label="圭表日影示意"
      >
        <rect x="-115" y="-80" width="270" height="165" fill="#f0f9ff" rx="14" />

        {/* 太阳光晕与温暖光线 */}
        <circle cx={sunX} cy={sunY} r="18" fill="#fef3c7" opacity="0.65" />
        <motion.circle
          cx={sunX}
          cy={sunY}
          r="11.5"
          fill="#f59e0b"
          animate={reduced ? undefined : { opacity: [0.88, 1, 0.88] }}
          transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
        />
        {[-5, 0, 5].map((offset) => (
          <line
            key={offset}
            x1={sunX + offset * 0.8}
            y1={sunY + 12}
            x2={-26 + offset * 3}
            y2={groundY - poleHeight + 14}
            stroke="#fbbf24"
            strokeWidth="0.9"
            opacity="0.5"
          />
        ))}

        {/* 日影角度参考线（表顶 → 影尖） */}
        <motion.line
          x1="0"
          y1={groundY - poleHeight}
          x2={shadowLength}
          y2={groundY}
          stroke="#d97706"
          strokeWidth="1"
          strokeDasharray="3 3"
          opacity="0.55"
          initial={false}
          animate={{ x2: shadowLength }}
          transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 46, damping: 14 }}
        />

        {/* 石圭底座与精细刻度 */}
        <rect x="-106" y={groundY} width="252" height="10" fill="#e2e8f0" stroke="#cbd5e1" strokeWidth="1" rx="2" />
        <line x1="-106" y1={groundY} x2="146" y2={groundY} stroke="#64748b" strokeWidth="1.6" />
        {Array.from({ length: 25 }, (_, index) => -100 + index * 10).map((x) => {
          const isMajor = x % 20 === 0;
          return (
            <line
              key={x}
              x1={x}
              y1={groundY}
              x2={x}
              y2={groundY + (isMajor ? 6 : 3.5)}
              stroke={isMajor ? '#64748b' : '#94a3b8'}
              strokeWidth={isMajor ? 1 : 0.7}
            />
          );
        })}

        {/* 表 */}
        <rect x="-3" y={groundY - poleHeight} width="6" height={poleHeight} fill="#0f172a" rx="1" />
        <circle cx="0" cy={groundY - poleHeight} r="2.2" fill="#475569" />

        {/* 正午日影 */}
        <motion.line
          x1="0"
          y1={groundY}
          x2={shadowLength}
          y2={groundY}
          stroke="#334155"
          strokeWidth="5.5"
          strokeLinecap="round"
          initial={false}
          animate={{ x2: shadowLength }}
          transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 46, damping: 14 }}
        />

        <text x="0" y={groundY - poleHeight - 8} textAnchor="middle" fill="#475569" fontSize="9.5" fontWeight="600">
          表
        </text>
        <text x="-96" y={groundY + 21} fill="#94a3b8" fontSize="8">
          圭尺
        </text>
        <text
          x={Math.min(144, shadowLength + 6)}
          y={groundY + 21}
          textAnchor={shadowLength > 92 ? 'end' : 'start'}
          fill="#475569"
          fontSize="8.5"
          className="tabular-nums"
        >
          影长 {ratio.toFixed(2)} 倍杆高
        </text>
      </svg>

      {/* 全年影长曲线：横向按自然年 1月1日 → 12月31日 拖动选日期 */}
      <div
        ref={scrub.ref}
        {...scrub.handlers}
        role="slider"
        tabIndex={0}
        aria-label="拖动全年影长曲线改变日期"
        aria-valuemin={0}
        aria-valuemax={365}
        aria-valuenow={Math.round(currentDayRatio * 365)}
        className={`w-full rounded-2xl border bg-slate-50/60 p-3 outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-sky-400 ${scrub.dragging ? 'border-rose-300 ring-2 ring-rose-700/20' : 'border-slate-200'} ${scrubSurfaceClassName}`}
      >
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 text-xs font-semibold uppercase tracking-[0.14em] text-slate-500">一年中的正午影长</p>
          <ScrubHint className="shrink-0" label="左右拖动 = 改日期" active={scrub.dragging} />
        </div>
        <svg
          viewBox={`0 0 ${CURVE_WIDTH} ${CURVE_HEIGHT}`}
          className="pointer-events-none h-auto w-full"
          role="img"
          aria-label="全年正午影长曲线"
        >
          {/* 二分二至竖向参考线与标注 */}
          {KEY_TERM_MARKERS.map((term) => {
            const pt = pointForRatio(term.ratio);
            return (
              <g key={term.shortLabel}>
                <line
                  x1={pt.x}
                  y1={CURVE_PAD_TOP - 4}
                  x2={pt.x}
                  y2={CURVE_HEIGHT - CURVE_PAD_BOTTOM + 4}
                  stroke="#cbd5e1"
                  strokeDasharray="2 2.5"
                  strokeWidth="0.9"
                />
                <circle cx={pt.x} cy={pt.y} r="2.2" fill="#94a3b8" />
                <text
                  x={pt.x}
                  y={term.position === 'top' ? CURVE_PAD_TOP - 8 : CURVE_HEIGHT - 6}
                  fill="#64748b"
                  fontSize="8"
                  textAnchor={term.anchor || 'middle'}
                >
                  {term.label}
                </text>
              </g>
            );
          })}

          <motion.path
            d={curve.path}
            fill="none"
            stroke="#0284c7"
            strokeWidth="2"
            initial={{ pathLength: reduced ? 1 : 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: reduced ? 0 : 1.1, ease: 'easeInOut' }}
          />
          <line
            x1={curve.marker.x}
            y1={CURVE_PAD_TOP - 5}
            x2={curve.marker.x}
            y2={CURVE_HEIGHT - CURVE_PAD_BOTTOM + 5}
            stroke="#be123c"
            strokeDasharray="3 3"
            strokeWidth="1.1"
          />
          <motion.circle
            cx={curve.marker.x}
            cy={curve.marker.y}
            r="4.2"
            fill="#be123c"
            stroke="#ffffff"
            strokeWidth="1.5"
            initial={false}
            animate={{ cx: curve.marker.x, cy: curve.marker.y }}
            transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 60, damping: 16 }}
          />
        </svg>

        {onScrubDayRatio && (
          <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
            {KEY_TERM_MARKERS.map((term) => {
              const near = Math.abs(currentDayRatio - term.ratio) < 0.015;
              return (
                <button
                  key={`jump-${term.shortLabel}`}
                  type="button"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={() => {
                    onScrubDayRatio(term.ratio);
                    onScrubEnd?.();
                  }}
                  className={
                    near
                      ? 'rounded-full border border-rose-300 bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-800 transition-colors'
                      : 'rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900'
                  }
                >
                  {term.shortLabel}
                </button>
              );
            })}
          </div>
        )}

        {(winterSolsticeDate || summerSolsticeDate) && (
          <p className="mt-2 text-center text-xs text-slate-400 tabular-nums">
            {winterSolsticeDate && <>冬至 {winterSolsticeDate}</>}
            {winterSolsticeDate && summerSolsticeDate && ' · '}
            {summerSolsticeDate && <>夏至 {summerSolsticeDate}</>}
          </p>
        )}
      </div>
    </div>
  );
}

export default Gnomon;

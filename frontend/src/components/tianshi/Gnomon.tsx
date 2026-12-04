import React, { useCallback } from 'react';
import { motion } from 'framer-motion';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { ScrubHint, scrubSurfaceClassName, useDragSurface } from './scrub';

/**
 * 圭表：正午日影 + 全年影长曲线。
 *
 * 上半部是「同一天不同时刻」的影子：太阳高度角越高影子越短，方向由西向东转。
 * 下半部是「一年」的影长曲线：冬至最长、夏至最短——这条曲线就是节气的观测起源。
 * 两处都标出当前日期，所以换日期时两个视图会同步变化。
 */
export interface GnomonProps {
  /** 当天正午影长与杆高之比（0–4）。 */
  noonShadowRatio?: number;
  winterSolsticeDate?: string;
  summerSolsticeDate?: string;
  /** 当前太阳黄经，用于在年曲线上标点。 */
  solarLongitude?: number;
  className?: string;
  size?: number;
  /** 在当前年的第几天上拖动（0–1）；由父组件换算成日期。 */
  onScrubDayRatio?: (ratio: number) => void;
  onScrubEnd?: () => void;
  dateString?: string;
}

const CURVE_WIDTH = 300;
const CURVE_HEIGHT = 92;
const CURVE_PADDING = 18;

/** 一年影长示意：黄经 90°（夏至）最短、270°（冬至）最长。 */
function shadowCurve(solarLongitude: number): { path: string; marker: { x: number; y: number } } {
  const points: Array<{ x: number; y: number }> = [];
  for (let angle = 0; angle <= 360; angle += 2) {
    const distance = Math.min(Math.abs(angle - 90), 360 - Math.abs(angle - 90));
    const ratio = 0.45 + Math.min(distance / 180, 1) * 1.95;
    const x = CURVE_PADDING + (angle / 360) * (CURVE_WIDTH - CURVE_PADDING * 2);
    const y = CURVE_HEIGHT - CURVE_PADDING - ((ratio - 0.45) / 1.95) * (CURVE_HEIGHT - CURVE_PADDING * 2);
    points.push({ x, y });
  }

  const distance = Math.min(Math.abs(solarLongitude - 90), 360 - Math.abs(solarLongitude - 90));
  const ratio = 0.45 + Math.min(distance / 180, 1) * 1.95;
  return {
    path: points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' '),
    marker: {
      x: CURVE_PADDING + (solarLongitude / 360) * (CURVE_WIDTH - CURVE_PADDING * 2),
      y: CURVE_HEIGHT - CURVE_PADDING - ((ratio - 0.45) / 1.95) * (CURVE_HEIGHT - CURVE_PADDING * 2),
    },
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
  const shadowLength = Math.max(18, Math.min(150, ratio * poleHeight));
  const curve = shadowCurve(((solarLongitude % 360) + 360) % 360);

  const applyRatio = useCallback(
    (ratio: number) => {
      onScrubDayRatio?.(Math.min(1, Math.max(0, ratio)));
    },
    [onScrubDayRatio],
  );

  const scrub = useDragSurface({
    onPoint: ({ x }) => applyRatio(x),
    onEnd: () => onScrubEnd?.(),
    onStep: (delta) => {
      applyRatio((curve.marker.x - CURVE_PADDING) / (CURVE_WIDTH - CURVE_PADDING * 2) + delta * 0.01);
      onScrubEnd?.();
    },
  });

  return (
    <div className={`flex flex-col items-center gap-4 ${className}`}>
      <svg
        viewBox="-110 -80 220 160"
        className="block h-auto w-full"
        style={{ maxWidth: size }}
        role="img"
        aria-label="圭表日影示意"
      >
        <rect x="-110" y="-80" width="220" height="160" fill="#f0f9ff" rx="10" />

        {/* 太阳 */}
        <motion.circle
          cx={-64 + ratio * 7}
          cy={-50 + ratio * 8}
          r="12"
          fill="#fbbf24"
          animate={reduced ? undefined : { opacity: [0.85, 1, 0.85] }}
          transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
        />
        {[-4, 0, 4].map((offset) => (
          <line
            key={offset}
            x1={-64 + ratio * 7 + offset}
            y1={-36 + ratio * 8}
            x2={-30 + offset * 3}
            y2={groundY - poleHeight + 10}
            stroke="#fcd34d"
            strokeWidth="0.8"
            opacity="0.5"
          />
        ))}

        {/* 地面与刻度 */}
        <line x1="-105" y1={groundY} x2="105" y2={groundY} stroke="#94a3b8" strokeWidth="2" />
        {Array.from({ length: 11 }, (_, index) => -100 + index * 20).map((x) => (
          <line key={x} x1={x} y1={groundY} x2={x} y2={groundY + 5} stroke="#cbd5e1" strokeWidth="1" />
        ))}

        {/* 表 */}
        <rect x="-3" y={groundY - poleHeight} width="6" height={poleHeight} fill="#0f172a" rx="1" />

        {/* 影子 */}
        <motion.line
          x1="0"
          y1={groundY}
          x2={shadowLength}
          y2={groundY}
          stroke="#475569"
          strokeWidth="6"
          strokeLinecap="round"
          initial={false}
          animate={{ x2: shadowLength }}
          transition={{ type: 'spring', stiffness: 46, damping: 14 }}
        />

        <text x="0" y={groundY - poleHeight - 8} textAnchor="middle" fill="#475569" fontSize="9" fontWeight="600">
          表
        </text>
        <text x={shadowLength + 8} y={groundY + 14} textAnchor={shadowLength > 90 ? 'end' : 'start'} fill="#64748b" fontSize="8">
          影长 {(ratio).toFixed(2)} 倍杆高
        </text>
      </svg>

      {/* 全年影长曲线：横向拖动 = 在一年里选日期 */}
      <div
        ref={scrub.ref}
        {...scrub.handlers}
        role="slider"
        tabIndex={0}
        aria-label="拖动全年影长曲线改变日期"
        aria-valuemin={0}
        aria-valuemax={365}
        aria-valuenow={Math.round(curve.marker.x)}
        className={`w-full rounded-2xl border border-slate-200 bg-slate-50/60 p-3 outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${scrubSurfaceClassName}`}
      >
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-500">一年中的正午影长</p>
          <ScrubHint label="左右拖动 = 改日期" />
        </div>
        <svg
          viewBox={`0 0 ${CURVE_WIDTH} ${CURVE_HEIGHT}`}
          className="pointer-events-none h-auto w-full"
          role="img"
          aria-label="全年正午影长曲线"
        >
          <motion.path
            d={curve.path}
            fill="none"
            stroke="#0284c7"
            strokeWidth="2"
            initial={{ pathLength: reduced ? 1 : 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: reduced ? 0 : 1.2, ease: 'easeInOut' }}
          />
          <line x1={curve.marker.x} y1={CURVE_PADDING / 2} x2={curve.marker.x} y2={CURVE_HEIGHT - CURVE_PADDING / 2} stroke="#0f172a" strokeDasharray="3 3" strokeWidth="1" />
          <motion.circle
            cx={curve.marker.x}
            cy={curve.marker.y}
            r="4"
            fill="#0f172a"
            initial={false}
            animate={{ cx: curve.marker.x, cy: curve.marker.y }}
            transition={{ type: 'spring', stiffness: 60, damping: 16 }}
          />
          <text x={CURVE_PADDING} y={CURVE_HEIGHT - 4} fill="#94a3b8" fontSize="7">
            春分
          </text>
          <text x={CURVE_WIDTH / 4 + CURVE_PADDING} y={CURVE_PADDING - 4} fill="#94a3b8" fontSize="7" textAnchor="middle">
            夏至（最短）
          </text>
          <text x={CURVE_WIDTH - CURVE_PADDING} y={CURVE_HEIGHT - 4} fill="#94a3b8" fontSize="7" textAnchor="end">
            冬至（最长）
          </text>
        </svg>
        {(winterSolsticeDate || summerSolsticeDate) && (
          <p className="mt-1 text-[11px] text-slate-400">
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

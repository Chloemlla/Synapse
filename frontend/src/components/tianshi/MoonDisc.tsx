import React from 'react';
import { motion } from 'framer-motion';
import { useReducedMotion } from '../../hooks/useReducedMotion';

/**
 * 月相圆盘：按相位角现算受光区域，不贴图。
 *
 * 几何：受光侧半圆 + 终结线椭圆弧。终结线椭圆半宽 = r·|cosθ|，
 * θ<90° 是娥眉月（终结线向受光侧鼓起），θ>90° 是凸月（终结线向背光侧鼓起），
 * θ=0/180 时椭圆退化为整圆，正好对应「全暗 / 全亮」两个端点。
 */
export interface MoonDiscProps {
  phaseAngle: number;
  size?: number;
  /** 是否显示环形光晕。小尺寸条带里关掉，避免糊成一团。 */
  halo?: boolean;
  showCraters?: boolean;
  className?: string;
  label?: string;
}

const CRATERS: Array<{ x: number; y: number; r: number; opacity: number }> = [
  { x: -38, y: -30, r: 18, opacity: 0.55 },
  { x: 28, y: 20, r: 13, opacity: 0.45 },
  { x: 40, y: -46, r: 9, opacity: 0.4 },
  { x: -10, y: 54, r: 11, opacity: 0.35 },
  { x: 8, y: -8, r: 7, opacity: 0.3 },
  { x: -58, y: 30, r: 8, opacity: 0.3 },
];

// 24 等分天文刻度环（主刻度每 6 格一条，对应子午卯酉四正位）。
const RING_TICKS = Array.from({ length: 24 }, (_, index) => {
  const rad = (index * 15 * Math.PI) / 180;
  const major = index % 6 === 0;
  const inner = major ? 111 : 112;
  const outer = major ? 117 : 115.5;
  return {
    key: index,
    major,
    x1: Number((Math.sin(rad) * inner).toFixed(2)),
    y1: Number((-Math.cos(rad) * inner).toFixed(2)),
    x2: Number((Math.sin(rad) * outer).toFixed(2)),
    y2: Number((-Math.cos(rad) * outer).toFixed(2)),
  };
});

export function MoonDisc({
  phaseAngle,
  size = 220,
  halo = true,
  showCraters = true,
  className = '',
  label,
}: MoonDiscProps) {
  const reduced = useReducedMotion();
  const radius = 100;
  const normalized = ((phaseAngle % 360) + 360) % 360;
  const mirrored = normalized > 180;
  const effective = mirrored ? 360 - normalized : normalized;

  const terminatorHalfWidth = Math.max(0.001, radius * Math.abs(Math.cos((effective * Math.PI) / 180)));
  // 受光侧半圆 sweep=1（右半），终结线在娥眉月时同向、凸月时反向。
  const terminatorSweep = effective <= 90 ? 1 : 0;
  const litPath = [
    `M 0 ${-radius}`,
    `A ${radius} ${radius} 0 0 1 0 ${radius}`,
    `A ${terminatorHalfWidth.toFixed(3)} ${radius} 0 0 ${terminatorSweep} 0 ${-radius}`,
    'Z',
  ].join(' ');

  const uid = React.useId().replace(/:/g, '');

  return (
    // size 是「设计尺寸上限」：外框用 max-width + aspect-square，SVG 用 w-full h-auto，
    // 窄屏（手机、两列网格、补救面板 260px 动画栏）里会等比缩小，而不是被父容器裁掉。
    <div
      className={`relative inline-flex aspect-square items-center justify-center ${className}`}
      style={{ width: size, maxWidth: '100%' }}
    >
      <svg viewBox="-120 -120 240 240" className="block h-auto w-full" role="img" aria-label={label || '月相'}>
        <defs>
          <radialGradient id={`moon-halo-${uid}`} cx="50%" cy="50%" r="50%">
            <stop offset="52%" stopColor="#38bdf8" stopOpacity="0.22" />
            <stop offset="78%" stopColor="#7dd3fc" stopOpacity="0.08" />
            <stop offset="100%" stopColor="#e0f2fe" stopOpacity="0" />
          </radialGradient>
          <radialGradient id={`moon-lit-${uid}`} cx="38%" cy="34%" r="72%">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="62%" stopColor="#f8fafc" />
            <stop offset="100%" stopColor="#e2e8f0" />
          </radialGradient>
          <clipPath id={`moon-clip-${uid}`}>
            <path d={litPath} transform={mirrored ? 'scale(-1 1)' : undefined} />
          </clipPath>
        </defs>

        {halo && (
          <>
            <motion.circle
              cx="0"
              cy="0"
              r="116"
              fill={`url(#moon-halo-${uid})`}
              animate={reduced ? undefined : { opacity: [0.75, 1, 0.75], scale: [1, 1.015, 1] }}
              transition={{ duration: 5.5, repeat: Infinity, ease: 'easeInOut' }}
              style={{ transformOrigin: '0px 0px' }}
            />
            <circle cx="0" cy="0" r="112" fill="none" stroke="#94a3b8" strokeWidth="0.5" opacity="0.22" />
            <g aria-hidden>
              {RING_TICKS.map((tick) => (
                <line
                  key={tick.key}
                  x1={tick.x1}
                  y1={tick.y1}
                  x2={tick.x2}
                  y2={tick.y2}
                  stroke={tick.major ? '#64748b' : '#94a3b8'}
                  strokeWidth={tick.major ? 1 : 0.6}
                  strokeLinecap="round"
                  opacity={tick.major ? 0.42 : 0.24}
                />
              ))}
            </g>
          </>
        )}

        {/* 夜空底与星点 */}
        <circle cx="0" cy="0" r={radius} fill="#0f172a" />
        {halo &&
          [
            [-96, -62, 1.2], [88, -78, 1], [96, 52, 1.4], [-84, 66, 1], [-40, -100, 1], [52, 100, 1.1],
          ].map(([x, y, r], index) => (
            <motion.circle
              key={`${x}-${y}`}
              cx={x}
              cy={y}
              r={r}
              fill="#bae6fd"
              animate={reduced ? undefined : { opacity: [0.2, 0.85, 0.2] }}
              transition={{ duration: 2.8 + index * 0.45, repeat: Infinity, ease: 'easeInOut' }}
            />
          ))}

        {/* 受光区域 */}
        <g transform={mirrored ? 'scale(-1 1)' : undefined}>
          <path d={litPath} fill={`url(#moon-lit-${uid})`} />
          {showCraters && (
            <g clipPath={`url(#moon-clip-${uid})`}>
              {CRATERS.map((crater) => (
                <circle
                  key={`${crater.x}-${crater.y}`}
                  cx={crater.x}
                  cy={crater.y}
                  r={crater.r}
                  fill="#cbd5e1"
                  opacity={crater.opacity}
                />
              ))}
              <circle cx="0" cy="0" r={radius} fill="none" stroke="#94a3b8" strokeWidth="1.2" opacity="0.35" />
            </g>
          )}
        </g>

        <circle cx="0" cy="0" r={radius} fill="none" stroke="#334155" strokeWidth="1.2" opacity="0.48" />
      </svg>
    </div>
  );
}

export default MoonDisc;

import React, { useId } from 'react';
import { motion } from 'framer-motion';
import { useReducedMotion } from '../../hooks/useReducedMotion';

/**
 * 参数化月相盘：相位角 0° = 朔、180° = 望。
 *
 * 光照区不是贴图，而是按相位角现算的半圆 + 终结线椭圆：
 * 终结线椭圆半宽 = r·|cos(θ)|，θ<180° 时亮面在右，>180° 时镜像到左。
 * 因此任意日期都能重放当天的真实月相（答辩时可现场改日期验证）。
 */
export interface MoonPhaseProps {
  phaseAngle: number;
  illumination?: number;
  size?: number;
  label?: string;
  className?: string;
}

export function MoonPhase({ phaseAngle, illumination, size = 220, label, className = '' }: MoonPhaseProps) {
  const reduceMotion = useReducedMotion();
  const clipId = useId().replace(/:/g, '');
  const radius = 100;

  const normalized = ((phaseAngle % 360) + 360) % 360;
  const effective = normalized > 180 ? 360 - normalized : normalized;
  const terminatorHalfWidth = radius * Math.cos((effective * Math.PI) / 180);
  const sweep = terminatorHalfWidth < 0 ? 1 : 0;
  const litPath = [
    `M 0 ${-radius}`,
    `A ${radius} ${radius} 0 0 1 0 ${radius}`,
    `A ${Math.abs(terminatorHalfWidth).toFixed(3)} ${radius} 0 0 ${sweep} 0 ${-radius}`,
    'Z',
  ].join(' ');
  const mirrored = normalized > 180;

  return (
    <div className={`flex flex-col items-center gap-3 ${className}`}>
      <svg
        viewBox="-120 -120 240 240"
        width={size}
        height={size}
        role="img"
        aria-label={label || `月相 ${Math.round(normalized)}°`}
      >
        <defs>
          <clipPath id={`moon-lit-${clipId}`}>
            <path d={litPath} transform={mirrored ? 'scale(-1 1)' : undefined} />
          </clipPath>
          <radialGradient id={`moon-glow-${clipId}`} cx="50%" cy="50%" r="50%">
            <stop offset="55%" stopColor="currentColor" stopOpacity="0.18" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
          </radialGradient>
        </defs>

        <circle cx="0" cy="0" r="112" className="fill-sky-100" />
        <circle cx="0" cy="0" r="112" fill={`url(#moon-glow-${clipId})`} className="text-sky-400" />

        {[
          [-78, -58], [66, -74], [84, 46], [-62, 70], [10, -92], [-92, 12],
        ].map(([x, y], index) => (
          <motion.circle
            key={`${x}-${y}`}
            cx={x}
            cy={y}
            r={index % 3 === 0 ? 1.6 : 1.1}
            className="fill-slate-400"
            animate={reduceMotion ? undefined : { opacity: [0.25, 0.9, 0.25] }}
            transition={{ duration: 3.2 + index * 0.4, repeat: Infinity, ease: 'easeInOut' }}
          />
        ))}

        <circle cx="0" cy="0" r={radius} className="fill-slate-800" />
        <g transform={mirrored ? 'scale(-1 1)' : undefined}>
          <path d={litPath} className="fill-slate-50" />
          <g clipPath={`url(#moon-lit-${clipId})`}>
            <circle cx="-34" cy="-28" r="17" className="fill-slate-200" />
            <circle cx="26" cy="16" r="12" className="fill-slate-200" />
            <circle cx="38" cy="-44" r="8" className="fill-slate-200" />
            <circle cx="-8" cy="52" r="10" className="fill-slate-200" />
          </g>
        </g>
        <circle cx="0" cy="0" r={radius} className="fill-none stroke-slate-900/10" strokeWidth="1" />
      </svg>

      <div className="flex flex-col items-center gap-1 text-center">
        {label && <p className="text-sm font-semibold text-slate-900">{label}</p>}
        <p className="text-xs text-slate-500">
          {typeof illumination === 'number' ? `照亮 ${Math.round(illumination * 100)}% · ` : ''}
          相位角 {Math.round(normalized)}°
        </p>
      </div>
    </div>
  );
}

export default MoonPhase;

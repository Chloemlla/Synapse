import React from 'react';
import { motion } from 'framer-motion';

/**
 * 黄道节气环：24 个刻度 = 太阳黄经每 15°，指针指向当前黄经。
 * 指针角度来自内核现算的 `solarLongitude`，不是写死的示意图。
 */
export interface SolarRingProps {
  solarLongitude: number;
  currentTermName?: string;
  size?: number;
  className?: string;
}

const TERM_ANGLES = [
  { angle: 0, name: '春分' },
  { angle: 90, name: '夏至' },
  { angle: 180, name: '秋分' },
  { angle: 270, name: '冬至' },
];

export function SolarRing({ solarLongitude, currentTermName, size = 220, className = '' }: SolarRingProps) {
  const normalized = ((solarLongitude % 360) + 360) % 360;
  const radius = 88;

  return (
    <div className={`flex flex-col items-center gap-3 ${className}`}>
      <svg viewBox="-110 -110 220 220" width={size} height={size} role="img" aria-label="节气黄道环">
        <circle cx="0" cy="0" r={radius} className="fill-none stroke-slate-200" strokeWidth="8" />
        <circle cx="0" cy="0" r="34" className="fill-slate-100" />
        <circle cx="0" cy="0" r="34" className="fill-none stroke-slate-200" />

        {Array.from({ length: 24 }, (_, index) => {
          const angle = index * 15;
          const isMajor = index % 2 === 0;
          const outer = radius + 7;
          const inner = radius - (isMajor ? 13 : 7);
          const radians = (angle * Math.PI) / 180;
          return (
            <line
              key={angle}
              x1={Math.cos(radians) * inner}
              y1={-Math.sin(radians) * inner}
              x2={Math.cos(radians) * outer}
              y2={-Math.sin(radians) * outer}
              className={isMajor ? 'stroke-slate-400' : 'stroke-slate-300'}
              strokeWidth={isMajor ? 2 : 1}
            />
          );
        })}

        {TERM_ANGLES.map(({ angle, name }) => {
          const radians = (angle * Math.PI) / 180;
          const x = Math.cos(radians) * (radius + 22);
          const y = -Math.sin(radians) * (radius + 22);
          return (
            <text
              key={name}
              x={x}
              y={y}
              textAnchor="middle"
              dominantBaseline="middle"
              className="fill-slate-500 text-[10px] font-semibold"
            >
              {name}
            </text>
          );
        })}

        <motion.g
          initial={false}
          animate={{ rotate: -normalized }}
          style={{ transformOrigin: '0px 0px' }}
          transition={{ type: 'spring', stiffness: 60, damping: 16 }}
        >
          <line
            x1="0"
            y1="0"
            x2={radius - 18}
            y2="0"
            className="stroke-slate-900"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <circle cx={radius - 18} cy="0" r="4" className="fill-slate-900" />
        </motion.g>
        <circle cx="0" cy="0" r="5" className="fill-slate-900" />
      </svg>
      <div className="text-center">
        <p className="text-sm font-semibold text-slate-900">{currentTermName || '节气环'}</p>
        <p className="text-xs text-slate-500">太阳黄经 {normalized.toFixed(1)}°</p>
      </div>
    </div>
  );
}

export default SolarRing;

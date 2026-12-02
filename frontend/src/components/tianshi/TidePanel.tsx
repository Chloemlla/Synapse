import React from 'react';
import { motion } from 'framer-motion';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { MoonDisc } from './MoonDisc';

/**
 * 潮汐：半日潮曲线 + 大小潮包络。
 *
 * 振幅包络由相位角决定（朔望最大、上下弦最小），曲线本身是 12.42 小时周期的余弦。
 * 这是一个**教学示意模型**，用于讲「为什么望日潮大」，不是实际潮汐预报。
 */
export interface TidePanelProps {
  phaseAngle: number;
  points: Array<{ hour: number; level: number }>;
  springNeap: 'spring' | 'neap' | 'normal';
  springNeapLabel: string;
  amplitude: number;
}

const WIDTH = 320;
const HEIGHT = 150;
const PADDING = 22;

export function TidePanel({ phaseAngle, points, springNeap, springNeapLabel, amplitude }: TidePanelProps) {
  const reduced = useReducedMotion();

  const maxLevel = Math.max(0.15, ...points.map((point) => Math.abs(point.level)));
  const toX = (hour: number) => PADDING + (hour / 23) * (WIDTH - PADDING * 2);
  const toY = (level: number) => HEIGHT / 2 - (level / maxLevel) * (HEIGHT / 2 - PADDING);

  const line = points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${toX(point.hour).toFixed(2)} ${toY(point.level).toFixed(2)}`).join(' ');
  const area = `${line} L ${toX(points[points.length - 1].hour).toFixed(2)} ${HEIGHT / 2} L ${toX(0).toFixed(2)} ${HEIGHT / 2} Z`;

  const accent =
    springNeap === 'spring'
      ? { text: 'text-sky-700', chip: 'border-sky-200 bg-sky-50 text-sky-700', stroke: '#0284c7' }
      : springNeap === 'neap'
        ? { text: 'text-slate-700', chip: 'border-slate-200 bg-slate-100 text-slate-700', stroke: '#64748b' }
        : { text: 'text-slate-700', chip: 'border-slate-200 bg-white text-slate-600', stroke: '#475569' };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <MoonDisc phaseAngle={phaseAngle} size={54} halo={false} />
        <div className="min-w-0">
          <span className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-semibold ${accent.chip}`}>
            {springNeapLabel}
          </span>
          <p className="mt-1 text-xs leading-5 text-slate-500">
            潮差示意 {(amplitude * 100).toFixed(0)}%（以望日为 100%）
          </p>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-3">
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="h-auto w-full" role="img" aria-label="潮汐曲线">
          {/* 基准线 */}
          <line x1={PADDING} y1={HEIGHT / 2} x2={WIDTH - PADDING} y2={HEIGHT / 2} stroke="#cbd5e1" strokeWidth="1" strokeDasharray="3 3" />

          {/* 面积 */}
          <motion.path
            d={area}
            fill={accent.stroke}
            initial={{ opacity: 0 }}
            animate={{ opacity: 0.12 }}
            transition={{ duration: 0.8 }}
          />

          {/* 曲线 */}
          <motion.path
            d={line}
            fill="none"
            stroke={accent.stroke}
            strokeWidth="2.2"
            strokeLinecap="round"
            initial={{ pathLength: reduced ? 1 : 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: reduced ? 0 : 1.1, ease: 'easeInOut' }}
          />

          {/* 高潮点标注 */}
          {points
            .filter((point, index) => {
              const previous = points[index - 1]?.level ?? point.level;
              const next = points[index + 1]?.level ?? point.level;
              return point.level > 0 && point.level >= previous && point.level >= next;
            })
            .map((point) => (
              <g key={`high-${point.hour}`}>
                <circle cx={toX(point.hour)} cy={toY(point.level)} r="3" fill={accent.stroke} />
                <text x={toX(point.hour)} y={toY(point.level) - 7} textAnchor="middle" className="fill-slate-500 text-[8px]">
                  {String(point.hour).padStart(2, '0')}:00
                </text>
              </g>
            ))}

          {/* 时间刻度 */}
          {[0, 6, 12, 18, 23].map((hour) => (
            <text key={hour} x={toX(hour)} y={HEIGHT - 4} textAnchor="middle" className="fill-slate-400 text-[8px]">
              {hour}:00
            </text>
          ))}
        </svg>
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        <TideFact title="朔望" value="大潮" hint="日、地、月近乎一线，引潮力叠加" />
        <TideFact title="上下弦" value="小潮" hint="日月成直角，引潮力部分抵消" />
        <TideFact title="周期" value="12.42 小时" hint="一个太阴日两次高潮" />
      </div>

      <p className={`text-xs leading-5 ${accent.text}`}>
        当前相位 {phaseAngle.toFixed(1)}°——{springNeap === 'spring' ? '正是朔或望附近，潮差最大。' : springNeap === 'neap' ? '上下弦附近，潮差最小。' : '介于大小潮之间。'}
      </p>
    </div>
  );
}

function TideFact({ title, value, hint }: { title: string; value: string; hint: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white px-3 py-2">
      <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">{title}</p>
      <p className="mt-0.5 text-sm font-semibold text-slate-900">{value}</p>
      <p className="mt-0.5 text-[11px] leading-4 text-slate-500">{hint}</p>
    </div>
  );
}

export default TidePanel;

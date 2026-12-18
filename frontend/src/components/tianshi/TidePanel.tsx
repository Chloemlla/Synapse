import React, { useCallback, useState } from 'react';
import { motion } from 'framer-motion';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { MoonDisc } from './MoonDisc';
import { ScrubHint, addDays, clampDateString, scrubSurfaceClassName, useDragSurface } from './scrub';

/**
 * 潮汐：半日潮曲线 + 大小潮包络，横向拖动改变日期（±15 天）。
 *
 * 拖动区间取 ±15 天，正好覆盖「朔 → 望 → 朔」半个朔望周期：
 * 用户拖过去能看到振幅先涨后落，大潮/小潮的切换是拖出来的，不是文字说出来的。
 *
 * 潮汐模型是教学示意（振幅包络 = 0.5 + 0.5·|cos 相位角|，半日潮周期 12.42 小时），
 * 不用于实际潮汐预报。
 */
export interface TidePanelProps {
  phaseAngle: number;
  points: Array<{ hour: number; level: number }>;
  springNeap: 'spring' | 'neap' | 'normal';
  springNeapLabel: string;
  amplitude: number;
  dateString?: string;
  onScrubDate?: (dateString: string) => void;
  onScrubEnd?: () => void;
}

const WIDTH = 320;
const HEIGHT = 150;
const PADDING = 22;
const SCRUB_SPAN_DAYS = 15;

export function TidePanel({
  phaseAngle,
  points,
  springNeap,
  springNeapLabel,
  amplitude,
  dateString = '',
  onScrubDate,
  onScrubEnd,
}: TidePanelProps) {
  const reduced = useReducedMotion();
  const [scrubRatio, setScrubRatio] = useState<number | null>(null);

  const maxLevel = Math.max(0.15, ...points.map((point) => Math.abs(point.level)));
  const toX = (hour: number) => PADDING + (hour / 23) * (WIDTH - PADDING * 2);
  const toY = (level: number) => HEIGHT / 2 - (level / maxLevel) * (HEIGHT / 2 - PADDING);

  const line = points
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${toX(point.hour).toFixed(2)} ${toY(point.level).toFixed(2)}`)
    .join(' ');
  const area = `${line} L ${toX(points[points.length - 1].hour).toFixed(2)} ${HEIGHT / 2} L ${toX(0).toFixed(2)} ${HEIGHT / 2} Z`;

  const accent =
    springNeap === 'spring'
      ? { text: 'text-sky-700', chip: 'border-sky-200 bg-sky-50 text-sky-700', stroke: '#0284c7' }
      : springNeap === 'neap'
        ? { text: 'text-slate-700', chip: 'border-slate-200 bg-slate-100 text-slate-700', stroke: '#64748b' }
        : { text: 'text-slate-700', chip: 'border-slate-200 bg-white text-slate-600', stroke: '#475569' };

  const applyRatio = useCallback(
    (ratio: number) => {
      if (!dateString || !onScrubDate) return;
      const offset = Math.round((ratio - 0.5) * 2 * SCRUB_SPAN_DAYS);
      setScrubRatio(ratio);
      onScrubDate(clampDateString(addDays(dateString, offset)));
    },
    [dateString, onScrubDate],
  );

  const scrub = useDragSurface({
    onPoint: ({ x }) => applyRatio(x),
    onEnd: () => {
      setScrubRatio(null);
      onScrubEnd?.();
    },
    onStep: (delta) => {
      if (!dateString || !onScrubDate) return;
      onScrubDate(clampDateString(addDays(dateString, delta)));
      onScrubEnd?.();
    },
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <MoonDisc phaseAngle={phaseAngle} size={54} halo={false} />
        <div className="min-w-0">
          <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold ${accent.chip}`}>
            {springNeapLabel}
          </span>
          <p className="mt-1.5 text-[13px] leading-5 text-slate-500">
            潮差示意 {(amplitude * 100).toFixed(0)}%（以望日为 100%）
          </p>
        </div>
        <ScrubHint label="左右拖动 = ±15 天" hint="看大潮小潮怎么切换" className="w-full sm:w-auto" />
      </div>

      <div
        ref={scrub.ref}
        {...scrub.handlers}
        role="slider"
        tabIndex={0}
        aria-label="拖动潮汐曲线改变日期"
        aria-valuemin={-SCRUB_SPAN_DAYS}
        aria-valuemax={SCRUB_SPAN_DAYS}
        aria-valuenow={scrubRatio === null ? 0 : Math.round((scrubRatio - 0.5) * 2 * SCRUB_SPAN_DAYS)}
        className={`rounded-2xl border border-slate-200 bg-slate-50/60 p-3 outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${scrubSurfaceClassName}`}
      >
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="pointer-events-none h-auto w-full" role="img" aria-label="潮汐曲线">
          <line
            x1={PADDING}
            y1={HEIGHT / 2}
            x2={WIDTH - PADDING}
            y2={HEIGHT / 2}
            stroke="#cbd5e1"
            strokeWidth="1"
            strokeDasharray="3 3"
          />

          <motion.path d={area} fill={accent.stroke} initial={{ opacity: 0 }} animate={{ opacity: 0.12 }} transition={{ duration: 0.6 }} />

          <motion.path
            d={line}
            fill="none"
            stroke={accent.stroke}
            strokeWidth="2.2"
            strokeLinecap="round"
            initial={{ pathLength: reduced ? 1 : 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: reduced ? 0 : 0.9, ease: 'easeInOut' }}
          />

          {points
            .filter((point, index) => {
              const previous = points[index - 1]?.level ?? point.level;
              const next = points[index + 1]?.level ?? point.level;
              return point.level > 0 && point.level >= previous && point.level >= next;
            })
            .map((point) => (
              <g key={`high-${point.hour}`}>
                <circle cx={toX(point.hour)} cy={toY(point.level)} r="3" fill={accent.stroke} />
                <text x={toX(point.hour)} y={toY(point.level) - 7} textAnchor="middle" className="fill-slate-500 text-[9.5px]">
                  {String(point.hour).padStart(2, '0')}:00
                </text>
              </g>
            ))}

          {[0, 6, 12, 18, 23].map((hour) => (
            <text key={hour} x={toX(hour)} y={HEIGHT - 4} textAnchor="middle" className="fill-slate-400 text-[9.5px]">
              {hour}:00
            </text>
          ))}

          {scrubRatio !== null && (
            <line
              x1={PADDING + scrubRatio * (WIDTH - PADDING * 2)}
              y1={PADDING / 2}
              x2={PADDING + scrubRatio * (WIDTH - PADDING * 2)}
              y2={HEIGHT - PADDING / 2}
              stroke="#0f172a"
              strokeWidth="1"
              strokeDasharray="4 3"
            />
          )}
        </svg>
      </div>

      <div className="grid gap-2.5 sm:grid-cols-3">
        <TideFact title="朔望" value="大潮" hint="日、地、月近乎一线，引潮力叠加" />
        <TideFact title="上下弦" value="小潮" hint="日月成直角，引潮力部分抵消" />
        <TideFact title="周期" value="12.42 小时" hint="一个太阴日两次高潮" />
      </div>

      <p className={`text-[13px] leading-6 ${accent.text}`}>
        当前相位 {phaseAngle.toFixed(1)}°——
        {springNeap === 'spring'
          ? '正是朔或望附近，潮差最大。'
          : springNeap === 'neap'
            ? '上下弦附近，潮差最小。'
            : '介于大小潮之间。'}
        {dateString && <span className="ml-1 font-mono text-slate-400">{dateString}</span>}
      </p>
    </div>
  );
}

function TideFact({ title, value, hint }: { title: string; value: string; hint: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white px-3.5 py-3">
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500">{title}</p>
      <p className="mt-1 text-[15px] font-semibold text-slate-900">{value}</p>
      <p className="mt-1 text-xs leading-5 text-slate-500">{hint}</p>
    </div>
  );
}

export default TidePanel;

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
const HEIGHT = 168;
const PADDING_X = 24;
const PADDING_TOP = 26;
const PADDING_BOTTOM = 34;
const PLOT_CENTER_Y = (PADDING_TOP + (HEIGHT - PADDING_BOTTOM)) / 2;
const PLOT_HALF_HEIGHT = (HEIGHT - PADDING_TOP - PADDING_BOTTOM) / 2;
const SCRUB_SPAN_DAYS = 15;

function formatDayOffset(offset: number): string {
  if (offset > 0) return `+${offset}`;
  return `${offset}`;
}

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
  const toX = (hour: number) => PADDING_X + (hour / 23) * (WIDTH - PADDING_X * 2);
  const toY = (level: number) => PLOT_CENTER_Y - (level / maxLevel) * PLOT_HALF_HEIGHT;

  const line = points.length
    ? points
        .map((point, index) => `${index === 0 ? 'M' : 'L'} ${toX(point.hour).toFixed(2)} ${toY(point.level).toFixed(2)}`)
        .join(' ')
    : '';
  const area = points.length
    ? `${line} L ${toX(points[points.length - 1].hour).toFixed(2)} ${PLOT_CENTER_Y} L ${toX(0).toFixed(2)} ${PLOT_CENTER_Y} Z`
    : '';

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

  const liveOffset = scrubRatio === null ? null : Math.round((scrubRatio - 0.5) * 2 * SCRUB_SPAN_DAYS);
  const livePreviewDate =
    liveOffset !== null && dateString ? clampDateString(addDays(dateString, liveOffset)) : '';
  const liveScrubText =
    scrub.dragging && liveOffset !== null
      ? livePreviewDate
        ? `${formatDayOffset(liveOffset)} 天 · ${livePreviewDate}`
        : `${formatDayOffset(liveOffset)} 天`
      : undefined;

  const highTides = points.filter((point, index) => {
    const previous = points[index - 1]?.level ?? point.level;
    const next = points[index + 1]?.level ?? point.level;
    return point.level > 0 && point.level >= previous && point.level >= next;
  });

  const lowTides = points.filter((point, index) => {
    const previous = points[index - 1]?.level ?? point.level;
    const next = points[index + 1]?.level ?? point.level;
    return point.level < 0 && point.level <= previous && point.level <= next;
  });

  const cursorX = scrubRatio === null ? null : PADDING_X + scrubRatio * (WIDTH - PADDING_X * 2);
  const pillLeftPct = scrubRatio === null ? 50 : Math.min(82, Math.max(18, scrubRatio * 100));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <MoonDisc phaseAngle={phaseAngle} size={54} halo={false} />
        <div className="min-w-0">
          <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold ${accent.chip}`}>
            {springNeapLabel}
          </span>
          <p className="mt-1.5 text-[13px] leading-5 tabular-nums text-slate-500">
            潮差示意 {(amplitude * 100).toFixed(0)}%（以望日为 100%）
          </p>
        </div>
        <ScrubHint
          label="左右拖动 = ±15 天"
          hint="看大潮小潮怎么切换"
          active={scrub.dragging}
          liveText={liveScrubText}
          className="w-full sm:w-auto"
        />
      </div>

      <div
        ref={scrub.ref}
        {...scrub.handlers}
        role="slider"
        tabIndex={0}
        aria-label="拖动潮汐曲线改变日期"
        aria-valuemin={-SCRUB_SPAN_DAYS}
        aria-valuemax={SCRUB_SPAN_DAYS}
        aria-valuenow={liveOffset ?? 0}
        className={`relative rounded-2xl border p-3 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-rose-700/40 ${
          scrub.dragging
            ? 'border-rose-700/40 bg-rose-50/20 ring-2 ring-rose-700/15'
            : 'border-slate-200 bg-slate-50/60'
        } ${scrubSurfaceClassName}`}
      >
        {scrub.dragging && liveScrubText && (
          <div
            className="pointer-events-none absolute top-2 z-10 -translate-x-1/2 rounded-full border border-rose-700/35 bg-white/95 px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-rose-800 shadow-sm"
            style={{ left: `${pillLeftPct}%` }}
          >
            {liveScrubText}
          </div>
        )}

        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="pointer-events-none h-auto w-full" role="img" aria-label="潮汐曲线">
          {/* 水平参考线：+max/2、0、-max/2 */}
          {[
            { y: toY(maxLevel / 2), label: '+', dash: '2 3', stroke: '#e2e8f0', width: 0.9 },
            { y: PLOT_CENTER_Y, label: '0', dash: '3 3', stroke: '#cbd5e1', width: 1 },
            { y: toY(-maxLevel / 2), label: '−', dash: '2 3', stroke: '#e2e8f0', width: 0.9 },
          ].map((refLine) => (
            <g key={refLine.label}>
              <line
                x1={PADDING_X}
                y1={refLine.y}
                x2={WIDTH - PADDING_X}
                y2={refLine.y}
                stroke={refLine.stroke}
                strokeWidth={refLine.width}
                strokeDasharray={refLine.dash}
              />
              <text
                x={PADDING_X - 5}
                y={refLine.y + 3}
                textAnchor="end"
                className="fill-slate-400 text-[8.5px] tabular-nums"
              >
                {refLine.label}
              </text>
            </g>
          ))}

          {area && (
            <motion.path
              d={area}
              fill={accent.stroke}
              initial={reduced ? { opacity: 0.12 } : { opacity: 0 }}
              animate={{ opacity: 0.12 }}
              transition={{ duration: reduced ? 0 : 0.6 }}
            />
          )}

          {line && (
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
          )}

          {highTides.map((point) => (
            <g key={`high-${point.hour}`}>
              <circle cx={toX(point.hour)} cy={toY(point.level)} r="3" fill={accent.stroke} />
              <text
                x={toX(point.hour)}
                y={toY(point.level) - 7}
                textAnchor="middle"
                className="fill-slate-600 text-[9px] tabular-nums"
              >
                {String(point.hour).padStart(2, '0')}:00
              </text>
            </g>
          ))}

          {lowTides.map((point) => (
            <g key={`low-${point.hour}`}>
              <circle
                cx={toX(point.hour)}
                cy={toY(point.level)}
                r="2.6"
                fill="#ffffff"
                stroke={accent.stroke}
                strokeWidth="1.3"
                opacity="0.85"
              />
              <text
                x={toX(point.hour)}
                y={toY(point.level) + 12}
                textAnchor="middle"
                className="fill-slate-400 text-[9px] tabular-nums"
              >
                {String(point.hour).padStart(2, '0')}:00
              </text>
            </g>
          ))}

          {[0, 6, 12, 18, 23].map((hour) => (
            <text
              key={hour}
              x={toX(hour)}
              y={HEIGHT - 4}
              textAnchor="middle"
              className="fill-slate-400 text-[9px] tabular-nums"
            >
              {hour}:00
            </text>
          ))}

          {cursorX !== null && (
            <g>
              <line
                x1={cursorX}
                y1={PADDING_TOP - 10}
                x2={cursorX}
                y2={HEIGHT - PADDING_BOTTOM + 14}
                stroke="#be123c"
                strokeWidth="1.2"
                strokeDasharray="3 2"
              />
              <circle cx={cursorX} cy={PADDING_TOP - 10} r="2.5" fill="#be123c" />
            </g>
          )}
        </svg>
      </div>

      <div className="grid gap-2.5 sm:grid-cols-3">
        <TideFact title="朔望" value="大潮" hint="日、地、月近乎一线，引潮力叠加" accentClass="bg-sky-600/80" />
        <TideFact title="上下弦" value="小潮" hint="日月成直角，引潮力部分抵消" accentClass="bg-slate-400" />
        <TideFact title="周期" value="12.42 小时" hint="一个太阴日两次高潮" accentClass="bg-rose-700/70" />
      </div>

      <p className={`text-[13px] leading-6 ${accent.text}`}>
        当前相位 <span className="tabular-nums">{phaseAngle.toFixed(1)}°</span>——
        {springNeap === 'spring'
          ? '正是朔或望附近，潮差最大。'
          : springNeap === 'neap'
            ? '上下弦附近，潮差最小。'
            : '介于大小潮之间。'}
        {dateString && <span className="ml-1 font-mono tabular-nums text-slate-400">{dateString}</span>}
      </p>
    </div>
  );
}

function TideFact({
  title,
  value,
  hint,
  accentClass,
}: {
  title: string;
  value: string;
  hint: string;
  accentClass: string;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white px-3.5 py-3">
      <div aria-hidden className={`mb-2 h-0.5 w-6 rounded-full ${accentClass}`} />
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500">{title}</p>
      <p className="mt-1 text-[15px] font-semibold tabular-nums text-slate-900">{value}</p>
      <p className="mt-1 text-xs leading-5 text-slate-500">{hint}</p>
    </div>
  );
}

export default TidePanel;

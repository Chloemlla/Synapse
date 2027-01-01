import React, { useCallback } from 'react';
import { motion } from 'framer-motion';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { ScrubHint, ccwMathAngle, dateFromSolarLongitude, scrubRingClassName, useDragSurface } from './scrub';

/**
 * 二十四节气环：24 个名字全部标出，当前节气高亮、下一个节气描边提示。
 *
 * 角度约定：春分 0° 在正右，逆时针增加（夏至 90° 在上方），与黄经一致。
 * 中气（黄经 30° 整数倍）用实心刻点，节气用空心刻点——闰月规则只认中气。
 */
export interface SolarRingProps {
  solarLongitude: number;
  currentTermName?: string;
  size?: number;
  className?: string;
  terms?: Array<{ name: string; angle: number; isMajor: boolean; dateString: string; isCurrent: boolean; isNext: boolean }>;
  nextTermName?: string;
  nextTermDate?: string;
  /** 当前日期：拖动时用于确定「哪一年」的节气序列。 */
  dateString?: string;
  onScrubDate?: (dateString: string) => void;
  onScrubEnd?: () => void;
}

const SEASON_ARCS: Array<{ key: string; label: string; startDeg: number; endDeg: number; midDeg: number; stroke: string }> = [
  { key: 'spring', label: '春', startDeg: 315, endDeg: 45, midDeg: 0, stroke: '#a7f3d0' },
  { key: 'summer', label: '夏', startDeg: 45, endDeg: 135, midDeg: 90, stroke: '#fecdd3' },
  { key: 'autumn', label: '秋', startDeg: 135, endDeg: 225, midDeg: 180, stroke: '#fde68a' },
  { key: 'winter', label: '冬', startDeg: 225, endDeg: 315, midDeg: 270, stroke: '#bae6fd' },
];

const QUICK_JUMP_TERMS = ['春分', '夏至', '秋分', '冬至'] as const;

/** 生成逆时针（黄经递增方向）的圆弧路径。 */
function ccwArcPath(radius: number, startDeg: number, endDeg: number): string {
  const sRad = (startDeg * Math.PI) / 180;
  const eRad = (endDeg * Math.PI) / 180;
  const sx = Math.cos(sRad) * radius;
  const sy = -Math.sin(sRad) * radius;
  const ex = Math.cos(eRad) * radius;
  const ey = -Math.sin(eRad) * radius;
  return `M ${sx.toFixed(2)} ${sy.toFixed(2)} A ${radius} ${radius} 0 0 0 ${ex.toFixed(2)} ${ey.toFixed(2)}`;
}

export function SolarRing({
  solarLongitude,
  currentTermName,
  size = 260,
  className = '',
  terms,
  nextTermName,
  nextTermDate,
  dateString,
  onScrubDate,
  onScrubEnd,
}: SolarRingProps) {
  const reduced = useReducedMotion();
  const normalized = ((solarLongitude % 360) + 360) % 360;
  const radius = 96;
  const labelRadius = radius + 21;

  const ringTerms = terms && terms.length ? terms : [];
  const referenceYear = dateString ? Number(dateString.slice(0, 4)) : new Date().getUTCFullYear();

  const applyAngle = useCallback(
    (angle: number) => {
      if (!onScrubDate || !ringTerms.length) return;
      onScrubDate(dateFromSolarLongitude(ringTerms, angle, referenceYear));
    },
    [onScrubDate, ringTerms, referenceYear],
  );

  const jumpToTerm = useCallback(
    (termDateString: string) => {
      if (!onScrubDate) return;
      onScrubDate(termDateString);
      onScrubEnd?.();
    },
    [onScrubDate, onScrubEnd],
  );

  const scrub = useDragSurface({
    onPoint: ({ clientX, clientY, element }) => applyAngle(ccwMathAngle(element, clientX, clientY)),
    onEnd: () => onScrubEnd?.(),
    onStep: (delta) => {
      if (!onScrubDate || !ringTerms.length) return;
      // 键盘步进按 15°（一个节气）走。
      applyAngle(normalized + delta * 15);
      onScrubEnd?.();
    },
  });

  const quickTerms = QUICK_JUMP_TERMS.map((name) => ringTerms.find((term) => term.name === name)).filter(
    (term): term is NonNullable<typeof term> => Boolean(term),
  );

  return (
    <div className={`flex flex-col items-center gap-3 ${className}`}>
      <div
        ref={scrub.ref}
        {...scrub.handlers}
        role="slider"
        tabIndex={0}
        aria-label="拖动节气环改变日期"
        aria-valuemin={0}
        aria-valuemax={359}
        aria-valuenow={Math.round(normalized)}
        className={`relative rounded-full outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-sky-400 ${scrub.dragging ? 'ring-2 ring-rose-700/35' : ''} ${scrubRingClassName}`}
        style={{ width: size, maxWidth: '100%' }}
      >
        <svg viewBox="-146 -146 292 292" className="block h-auto w-full" role="img" aria-label="二十四节气黄道环">
          {/* 底环 */}
          <circle cx="0" cy="0" r={radius} fill="none" stroke="#e2e8f0" strokeWidth="10" />

          {/* 四季淡色弧段（立春-立夏-立秋-立冬） */}
          {SEASON_ARCS.map((arc) => (
            <path
              key={arc.key}
              d={ccwArcPath(radius, arc.startDeg, arc.endDeg)}
              fill="none"
              stroke={arc.stroke}
              strokeWidth="10"
              opacity="0.72"
            />
          ))}

          {/* 24 个刻度 */}
          {Array.from({ length: 24 }, (_, index) => {
            const angle = index * 15;
            const isMajor = index % 2 === 0;
            const outer = radius + 7;
            const inner = radius - (isMajor ? 11 : 6);
            const radians = (angle * Math.PI) / 180;
            return (
              <line
                key={angle}
                x1={Math.cos(radians) * inner}
                y1={-Math.sin(radians) * inner}
                x2={Math.cos(radians) * outer}
                y2={-Math.sin(radians) * outer}
                stroke={isMajor ? '#64748b' : '#cbd5e1'}
                strokeWidth={isMajor ? 1.6 : 1}
              />
            );
          })}

          {/* 四季四象限标注（置于对应弧段中央，不拦截指针） */}
          {SEASON_ARCS.map((arc) => {
            const radians = (arc.midDeg * Math.PI) / 180;
            return (
              <text
                key={`season-${arc.key}`}
                x={Math.cos(radians) * 56}
                y={-Math.sin(radians) * 56}
                textAnchor="middle"
                dominantBaseline="middle"
                className="pointer-events-none fill-slate-300 text-[13px] font-semibold"
              >
                {arc.label}
              </text>
            );
          })}

          {/* 指针（黄经 0° 正右，逆时针旋转对应 -normalized） */}
          <motion.g
            initial={false}
            animate={{ rotate: -normalized }}
            transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 55, damping: 15 }}
            style={{ transformOrigin: '0px 0px' }}
          >
            <line x1="0" y1="0" x2={radius - 14} y2="0" stroke="#0f172a" strokeWidth="2.8" strokeLinecap="round" />
            <circle cx={radius - 14} cy="0" r="4.5" fill="#be123c" />
          </motion.g>

          {/* 24 个节气标记与标签（可点击直达该节气日期） */}
          {ringTerms.map((term) => {
            const radians = (term.angle * Math.PI) / 180;
            const mx = Math.cos(radians) * radius;
            const my = -Math.sin(radians) * radius;
            const lx = Math.cos(radians) * labelRadius;
            const ly = -Math.sin(radians) * labelRadius;
            const anchor = Math.abs(lx) < 8 ? 'middle' : lx > 0 ? 'start' : 'end';
            const clickable = Boolean(onScrubDate);
            return (
              <g
                key={term.name}
                role={clickable ? 'button' : undefined}
                tabIndex={clickable ? 0 : undefined}
                aria-label={clickable ? `跳至${term.name}（${term.dateString}）` : undefined}
                className={clickable ? 'cursor-pointer outline-none' : undefined}
                onPointerDown={(event) => {
                  // 点击节气名或刻点时直接跳转，不触发圆环拖动。
                  if (clickable) event.stopPropagation();
                }}
                onClick={() => jumpToTerm(term.dateString)}
                onKeyDown={(event) => {
                  if (!clickable) return;
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    event.stopPropagation();
                    jumpToTerm(term.dateString);
                  }
                }}
              >
                {/* 透明点击热区，确保小圆点和文字都易点中 */}
                {clickable && <circle cx={mx} cy={my} r="10" fill="transparent" />}
                {term.isCurrent ? (
                  <circle cx={mx} cy={my} r="6.5" fill="#be123c" stroke="#ffffff" strokeWidth="1.5" />
                ) : term.isNext ? (
                  <circle cx={mx} cy={my} r="5.5" fill="#f0f9ff" stroke="#0284c7" strokeWidth="2" />
                ) : term.isMajor ? (
                  <circle cx={mx} cy={my} r="3.4" fill="#475569" />
                ) : (
                  <circle cx={mx} cy={my} r="3" fill="#ffffff" stroke="#64748b" strokeWidth="1.3" />
                )}
                <text
                  x={lx}
                  y={ly}
                  textAnchor={anchor}
                  dominantBaseline="middle"
                  className={
                    term.isCurrent
                      ? 'fill-rose-800 text-[11px] font-bold'
                      : term.isNext
                        ? 'fill-sky-700 text-[10.5px] font-semibold'
                        : clickable
                          ? 'fill-slate-500 text-[10px] hover:fill-slate-900'
                          : 'fill-slate-500 text-[10px]'
                  }
                >
                  {term.name}
                </text>
              </g>
            );
          })}

          <circle cx="0" cy="0" r="34" fill="#f8fafc" stroke="#e2e8f0" />
          <text x="0" y="-4" textAnchor="middle" className="fill-slate-900 text-[13px] font-semibold tabular-nums">
            {normalized.toFixed(1)}°
          </text>
          <text x="0" y="12" textAnchor="middle" className="fill-slate-400 text-[9.5px]">
            太阳黄经
          </text>
        </svg>
      </div>

      {/* 两分二至快捷跳转 */}
      {quickTerms.length > 0 && onScrubDate && (
        <div className="flex flex-wrap items-center justify-center gap-1.5">
          {quickTerms.map((term) => {
            const isActive = term.isCurrent;
            return (
              <button
                key={term.name}
                type="button"
                onClick={() => jumpToTerm(term.dateString)}
                className={
                  isActive
                    ? 'rounded-full border border-rose-300 bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-800 transition-colors'
                    : 'rounded-full border border-slate-200 bg-white px-3 py-1 text-xs text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900'
                }
              >
                {term.name}
              </button>
            );
          })}
        </div>
      )}

      <div className="text-center">
        <p className="text-[15px] font-semibold text-slate-900">
          {currentTermName ? `当前：${currentTermName}` : '二十四节气'}
          {nextTermName && (
            <span className="ml-2 text-[13px] font-normal text-slate-500">
              下一个：{nextTermName}
              {nextTermDate ? ` · ${nextTermDate}` : ''}
            </span>
          )}
        </p>
        <div className="mt-1.5 flex flex-wrap items-center justify-center gap-3 text-xs text-slate-500">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-slate-600" aria-hidden />
            中气 · 30° 整数倍
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full border border-slate-500 bg-white" aria-hidden />
            节气
          </span>
        </div>
        <ScrubHint
          className="mt-2.5 justify-center"
          label="拖动圆环或点击节气 = 改日期"
          hint="一圈 = 一年"
          dateString={dateString}
          active={scrub.dragging}
        />
      </div>
    </div>
  );
}

export default SolarRing;

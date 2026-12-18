import React, { useCallback } from 'react';
import { motion } from 'framer-motion';
import { ScrubHint, dateFromSolarLongitude, radialAngle, scrubRingClassName, useDragSurface } from './scrub';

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
  const normalized = ((solarLongitude % 360) + 360) % 360;
  const radius = 96;
  const labelRadius = radius + 20;

  const ringTerms = terms && terms.length ? terms : [];

  const referenceYear = dateString ? Number(dateString.slice(0, 4)) : new Date().getUTCFullYear();

  const applyAngle = useCallback(
    (angle: number) => {
      if (!onScrubDate || !ringTerms.length) return;
      onScrubDate(dateFromSolarLongitude(ringTerms, angle, referenceYear));
    },
    [onScrubDate, ringTerms, referenceYear],
  );

  const scrub = useDragSurface({
    onPoint: ({ clientX, clientY, element }) => applyAngle(radialAngle(element, clientX, clientY)),
    onEnd: () => onScrubEnd?.(),
    onStep: (delta) => {
      if (!onScrubDate || !ringTerms.length) return;
      // 键盘步进按 15°（一个节气）走。
      applyAngle(normalized + delta * 15);
      onScrubEnd?.();
    },
  });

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
        className={`relative rounded-full outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${scrubRingClassName}`}
        style={{ width: size, maxWidth: '100%' }}
      >
        <svg viewBox="-130 -130 260 260" className="block h-auto w-full" role="img" aria-label="二十四节气黄道环">
          <defs>
            <linearGradient id="solar-ring-track" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#e2e8f0" />
              <stop offset="100%" stopColor="#bae6fd" />
            </linearGradient>
          </defs>

          <circle cx="0" cy="0" r={radius} fill="none" stroke="url(#solar-ring-track)" strokeWidth="10" />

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
                stroke={isMajor ? '#94a3b8' : '#cbd5e1'}
                strokeWidth={isMajor ? 1.8 : 1}
              />
            );
          })}

          {/* 24 个节气名 */}
          {ringTerms.map((term) => {
            const radians = (term.angle * Math.PI) / 180;
            const x = Math.cos(radians) * labelRadius;
            const y = -Math.sin(radians) * labelRadius;
            const anchor = Math.abs(x) < 8 ? 'middle' : x > 0 ? 'start' : 'end';
            return (
              <g key={term.name}>
                {term.isCurrent && (
                  <circle cx={Math.cos(radians) * radius} cy={-Math.sin(radians) * radius} r="7" fill="#0f172a" />
                )}
                {term.isNext && (
                  <circle
                    cx={Math.cos(radians) * radius}
                    cy={-Math.sin(radians) * radius}
                    r="5.5"
                    fill="none"
                    stroke="#0284c7"
                    strokeWidth="2"
                  />
                )}
                <text
                  x={x}
                  y={y}
                  textAnchor={anchor}
                  dominantBaseline="middle"
                  className={
                    term.isCurrent
                      ? 'fill-slate-900 text-[11px] font-bold'
                      : term.isNext
                        ? 'fill-sky-700 text-[10.5px] font-semibold'
                        : 'fill-slate-500 text-[10px]'
                  }
                >
                  {term.name}
                </text>
              </g>
            );
          })}

          {/* 四季四象限标注 */}
          {[
            { label: '春', angle: 45 },
            { label: '夏', angle: 135 },
            { label: '秋', angle: 225 },
            { label: '冬', angle: 315 },
          ].map(({ label, angle }) => {
            const radians = (angle * Math.PI) / 180;
            return (
              <text
                key={label}
                x={Math.cos(radians) * 52}
                y={-Math.sin(radians) * 52}
                textAnchor="middle"
                dominantBaseline="middle"
                className="fill-slate-300 text-[14px] font-semibold"
              >
                {label}
              </text>
            );
          })}

          {/* 指针 */}
          <motion.g
            initial={false}
            animate={{ rotate: -normalized }}
            transition={{ type: 'spring', stiffness: 55, damping: 15 }}
            style={{ transformOrigin: '0px 0px' }}
          >
            <line x1="0" y1="0" x2={radius - 14} y2="0" stroke="#0f172a" strokeWidth="3" strokeLinecap="round" />
            <circle cx={radius - 14} cy="0" r="4.5" fill="#0f172a" />
          </motion.g>

          <circle cx="0" cy="0" r="34" fill="#f8fafc" stroke="#e2e8f0" />
          <text x="0" y="-4" textAnchor="middle" className="fill-slate-900 text-[13px] font-semibold">
            {normalized.toFixed(1)}°
          </text>
          <text x="0" y="12" textAnchor="middle" className="fill-slate-400 text-[9.5px]">
            太阳黄经
          </text>
        </svg>
      </div>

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
        <p className="mt-1.5 text-xs leading-5 text-slate-400">实心刻点是中气（30° 整数倍），空心是节气</p>
        <ScrubHint className="mt-2.5 justify-center" label="拖动圆环 = 改日期" hint="一圈 = 一年" dateString={dateString} />
      </div>
    </div>
  );
}

export default SolarRing;

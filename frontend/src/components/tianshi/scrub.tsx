import React, { useCallback, useRef, useState } from 'react';

/**
 * 擦洗（scrub）工具：把「拖动位置」换算成日期，并统一处理指针捕获与键盘步进。
 *
 * 为什么日期换算放在前端：拖动需要每一帧都有反馈，等服务端返回再重绘会明显卡顿。
 * 但**权威数据仍然只来自服务端**——这里算出的日期只用来发起请求与更新日期显示，
 * 月相角、节气时刻等数值一律以服务端返回为准（拖动结束后会被真实值覆盖）。
 */

const MS_PER_DAY = 86_400_000;

export const MIN_DATE_STRING = '1900-01-01';
export const MAX_DATE_STRING = '2100-12-31';

export function parseDateString(dateString: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateString);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  const date = new Date(ms);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return ms;
}

export function formatDateString(ms: number): string {
  const date = new Date(ms);
  return `${String(date.getUTCFullYear()).padStart(4, '0')}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(
    date.getUTCDate(),
  ).padStart(2, '0')}`;
}

export function clampDateString(dateString: string): string {
  const ms = parseDateString(dateString);
  if (ms === null) return dateString;
  const min = parseDateString(MIN_DATE_STRING) ?? ms;
  const max = parseDateString(MAX_DATE_STRING) ?? ms;
  return formatDateString(Math.min(max, Math.max(min, ms)));
}

export function addDays(dateString: string, days: number): string {
  const ms = parseDateString(dateString);
  if (ms === null) return dateString;
  return clampDateString(formatDateString(ms + Math.round(days) * MS_PER_DAY));
}

export function diffDays(from: string, to: string): number {
  const a = parseDateString(from);
  const b = parseDateString(to);
  if (a === null || b === null) return 0;
  return Math.round((b - a) / MS_PER_DAY);
}

export function yearOf(dateString: string): number {
  return Number(dateString.slice(0, 4));
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function dayOfYear(dateString: string): number {
  const ms = parseDateString(dateString);
  if (ms === null) return 1;
  const start = Date.UTC(yearOf(dateString), 0, 1);
  return Math.floor((ms - start) / MS_PER_DAY) + 1;
}

export function daysInYear(year: number): number {
  return isLeapYear(year) ? 366 : 365;
}

export function dateFromDayOfYear(year: number, value: number): string {
  const total = daysInYear(year);
  const clamped = Math.min(total, Math.max(1, Math.round(value)));
  return clampDateString(formatDateString(Date.UTC(year, 0, 1) + (clamped - 1) * MS_PER_DAY));
}

export interface SolarTermPoint {
  angle: number;
  dateString: string;
}

/**
 * 由太阳黄经反推日期：在相邻两个节气之间按天数线性插值。
 *
 * 角度序列从春分 0° 起算，所以 285°–345°（小寒到惊蛰）落在**下一年**，
 * 这里统一平移到 referenceYear+1，否则冬至→小寒会算出 -350 天。
 */
export function dateFromSolarLongitude(
  terms: SolarTermPoint[],
  angle: number,
  referenceYear: number,
): string {
  if (!terms.length) return `${referenceYear}-01-01`;

  const sequenceMs = (dateString: string, targetYear: number): number => {
    const monthDay = dateString.slice(5);
    return parseDateString(`${targetYear}-${monthDay}`) ?? parseDateString(dateString) ?? Date.UTC(referenceYear, 0, 1);
  };

  const points = terms
    .map((term) => ({
      angle: term.angle,
      ms: sequenceMs(term.dateString, term.angle >= 285 ? referenceYear + 1 : referenceYear),
      dateString: term.dateString,
    }))
    .sort((left, right) => left.angle - right.angle);

  const normalized = ((angle % 360) + 360) % 360;
  // 360° 等同下一年春分：用它把「惊蛰 → 春分」这一段接上，避免插值越界。
  const wrapped = {
    angle: 360,
    ms: sequenceMs(points[0].dateString, referenceYear + 1),
    dateString: points[0].dateString,
  };

  let lower = points[0];
  let upper = wrapped;
  for (let index = 0; index < points.length; index += 1) {
    const next = index + 1 < points.length ? points[index + 1] : wrapped;
    if (normalized >= points[index].angle && normalized < next.angle) {
      lower = points[index];
      upper = next;
      break;
    }
  }

  const span = upper.angle - lower.angle;
  const ratio = span > 0 ? (normalized - lower.angle) / span : 0;
  return clampDateString(formatDateString(lower.ms + ratio * (upper.ms - lower.ms)));
}

/** 指针在元素内的相对坐标（0–1），用于横向/纵向擦洗。 */
export function relativePoint(element: HTMLElement, clientX: number, clientY: number): { x: number; y: number } {
  const rect = element.getBoundingClientRect();
  return {
    x: rect.width > 0 ? Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) : 0,
    y: rect.height > 0 ? Math.min(1, Math.max(0, (clientY - rect.top) / rect.height)) : 0,
  };
}

/** 指针相对元素中心的极角（度，0 在正上方顺时针），用于环形擦洗。 */
export function radialAngle(element: HTMLElement, clientX: number, clientY: number): number {
  const rect = element.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const dx = clientX - cx;
  const dy = clientY - cy;
  const degrees = (Math.atan2(dx, -dy) * 180) / Math.PI;
  return ((degrees % 360) + 360) % 360;
}

/** 极角：0° 在正右（+x / 春分），逆时针增加，与黄经坐标系一致。 */
export function ccwMathAngle(element: HTMLElement, clientX: number, clientY: number): number {
  const rect = element.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const dx = clientX - cx;
  const dy = clientY - cy;
  const degrees = (Math.atan2(-dy, dx) * 180) / Math.PI;
  return ((degrees % 360) + 360) % 360;
}

/** 极角：0° 在正右（东），顺时针增加（90° = 南，180° = 西，270° = 北）。 */
export function cwEastAngle(element: HTMLElement, clientX: number, clientY: number): number {
  const rect = element.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const dx = clientX - cx;
  const dy = clientY - cy;
  const degrees = (Math.atan2(dy, dx) * 180) / Math.PI;
  return ((degrees % 360) + 360) % 360;
}

/** 指针到元素中心的归一化距离（0 = 圆心，1 = 边缘外）。 */
export function radialDistance(element: HTMLElement, clientX: number, clientY: number): number {
  const rect = element.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const dx = clientX - cx;
  const dy = clientY - cy;
  return Math.sqrt(dx * dx + dy * dy) / Math.max(1, Math.min(rect.width, rect.height) / 2);
}

export interface DragSurfaceHandlers {
  onPointerDown: React.PointerEventHandler<HTMLDivElement>;
  onPointerMove: React.PointerEventHandler<HTMLDivElement>;
  onPointerUp: React.PointerEventHandler<HTMLDivElement>;
  onPointerCancel: React.PointerEventHandler<HTMLDivElement>;
  onKeyDown: React.KeyboardEventHandler<HTMLDivElement>;
}

/**
 * 指针拖动表面。
 *
 * - 指针按下即 setPointerCapture：拖出元素边界也不会丢事件；
 * - `onPoint` 每次移动都会收到元素内相对坐标；
 * - 方向键按 `step` 通知（键盘可访问：不能只有鼠标能改日期）。
 */
export function useDragSurface(options: {
  onPoint: (point: {
    x: number;
    y: number;
    clientX: number;
    clientY: number;
    element: HTMLDivElement;
  }) => void;
  onEnd?: () => void;
  onStep?: (delta: number) => void;
}): {
  ref: React.RefObject<HTMLDivElement | null>;
  dragging: boolean;
  handlers: DragSurfaceHandlers;
} {
  const { onPoint, onEnd, onStep } = options;
  const ref = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const activePointer = useRef<number | null>(null);

  const emit = useCallback(
    (clientX: number, clientY: number) => {
      const element = ref.current;
      if (!element) return;
      onPoint({ ...relativePoint(element, clientX, clientY), clientX, clientY, element });
    },
    [onPoint],
  );

  const onPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const element = ref.current;
      if (!element) return;
      // 只响应主键/触摸：右键与中键留给浏览器。
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      activePointer.current = event.pointerId;
      element.setPointerCapture(event.pointerId);
      setDragging(true);
      emit(event.clientX, event.clientY);
      event.preventDefault();
    },
    [emit],
  );

  const onPointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (activePointer.current !== event.pointerId) return;
      emit(event.clientX, event.clientY);
    },
    [emit],
  );

  const finish = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (activePointer.current !== event.pointerId) return;
      activePointer.current = null;
      setDragging(false);
      try {
        ref.current?.releasePointerCapture(event.pointerId);
      } catch {
        // 指针已经被系统释放时 release 会抛：忽略。
      }
      onEnd?.();
    },
    [onEnd],
  );

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (!onStep) return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
        event.preventDefault();
        onStep(-1);
      } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
        event.preventDefault();
        onStep(1);
      }
    },
    [onStep],
  );

  return {
    ref,
    dragging,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: finish,
      onPointerCancel: finish,
      onKeyDown,
    },
  };
}

/** 拖动提示条：统一告诉用户「这个图能拖」。 */
export const ScrubHint: React.FC<{
  label?: string;
  dateString?: string;
  hint?: string;
  active?: boolean;
  liveText?: string;
  className?: string;
}> = ({ label = '拖动可改日期', dateString, hint, active = false, liveText, className = '' }) => (
  <div className={`flex flex-wrap items-center gap-2 text-xs leading-5 ${className}`}>
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-semibold transition-colors ${
        active
          ? 'border-rose-700/40 bg-rose-50 text-rose-800'
          : 'border-slate-200 bg-white/90 text-slate-600'
      }`}
    >
      <span aria-hidden className={active ? 'text-rose-700' : 'text-rose-700/80'}>
        ↔
      </span>
      {label}
    </span>
    {liveText ? (
      <span className="inline-flex items-center rounded-full border border-rose-700/25 bg-rose-50/70 px-2 py-0.5 font-mono tabular-nums text-rose-700">
        {liveText}
      </span>
    ) : (
      dateString && <span className="font-mono tabular-nums text-slate-500">{dateString}</span>
    )}
    {hint && <span className="text-slate-400">{hint}</span>}
  </div>
);

/** 环形图与横向图共用的拖动样式（touch-none 阻止页面滚动抢走手势）。 */
export const scrubSurfaceClassName = 'touch-none select-none cursor-ew-resize';
export const scrubRingClassName = 'touch-none select-none cursor-grab active:cursor-grabbing';

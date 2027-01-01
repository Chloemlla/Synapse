import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import { FaArrowsAlt, FaChevronLeft, FaChevronRight, FaLightbulb, FaTimes } from 'react-icons/fa';
import { cn } from '../../utils/cn';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { studioPrimaryButtonClassName, studioSecondaryButtonClassName } from '../studioTheme';
import { TIANSHI_TOUR_STEPS, type TianshiTourStep } from './tourSteps';
import { tianshiSerifFont } from './theme';

/**
 * 新手引导浮层：
 * - 每一步用 data-tianshi-tour="<target>" 找到页面上的目标块，滚动到视线内并开出聚光；
 * - 目标块可能异步出现（天象加载、知识卡加载、切卷动画）——轮询 200ms，
 *   找到后持续跟随滚动/缩放，找不到时降级为居中的普通弹窗，绝不卡死；
 * - 桌面端浮层贴近目标（优先下方、其次上方、必要时贴底），手机端固定为底部抽屉；
 * - 标题栏可拖动：当浮层挡住聚光的内容时，拖开即可，松手后停在拖到的位置；
 *   换一步自动回到默认位置（每一步重新贴近它自己的目标）；
 * - 键盘 ← → 切换、Esc 关闭、Tab 焦点留在弹窗内；尊重「减少动态效果」。
 */
export interface TianshiTourProps {
  /** completed = 走完了最后一步并点了完成；跳过 / 关闭 / Esc 都是 false。 */
  onClose: (completed: boolean) => void;
  onStepChange?: (step: TianshiTourStep, index: number) => void;
  /** 从第几步开始（例如上次停下的位置）；缺省从第一步开始。 */
  initialIndex?: number;
}

interface TargetRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

const SPOTLIGHT_PADDING = 8;
const POPOVER_WIDTH = 380;
const POPOVER_GAP = 14;
const EDGE_MARGIN = 12;
const MOBILE_BREAKPOINT = 640;
const FOCUSABLE_SELECTOR =
  'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function findVisibleTarget(name?: string): HTMLElement | null {
  if (!name) return null;
  const nodes = Array.from(document.querySelectorAll<HTMLElement>(`[data-tianshi-tour="${name}"]`));
  for (const node of nodes) {
    const rect = node.getBoundingClientRect();
    if (rect.width > 1 && rect.height > 1) return node;
  }
  return null;
}

export function TianshiTour({ onClose, onStepChange, initialIndex = 0 }: TianshiTourProps) {
  const reduced = useReducedMotion();
  const [index, setIndex] = useState(() =>
    Math.min(Math.max(0, Math.trunc(initialIndex)), TIANSHI_TOUR_STEPS.length - 1),
  );
  const [rect, setRect] = useState<TargetRect | null>(null);
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));
  const [cardHeight, setCardHeight] = useState(280);
  // 用户拖动后的固定位置；null = 按当前步骤的目标自动摆位。
  const [manualPos, setManualPos] = useState<{ left: number; top: number; width: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    baseLeft: number;
    baseTop: number;
    width: number;
  } | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);

  const total = TIANSHI_TOUR_STEPS.length;
  const step = TIANSHI_TOUR_STEPS[Math.min(Math.max(index, 0), total - 1)];
  const isMobile = viewport.width < MOBILE_BREAKPOINT;

  // 把「当前步骤」通知给页面：切卷、切动画页签、打开示例知识卡都由页面执行。
  useEffect(() => {
    onStepChange?.(step, index);
  }, [step, index, onStepChange]);

  // 视口尺寸（决定用桌面浮层还是手机底部抽屉）。
  useEffect(() => {
    const update = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  // 找到目标块并持续追踪它的位置；首次找到时滚动到视线中间。
  useEffect(() => {
    let cancelled = false;
    let scrolled = false;

    const measure = () => {
      if (cancelled) return;
      const element = findVisibleTarget(step.target);
      if (!element) {
        setRect(null);
        return;
      }
      if (!scrolled) {
        scrolled = true;
        element.scrollIntoView?.({
          block: 'center',
          inline: 'nearest',
          behavior: reduced ? 'auto' : 'smooth',
        });
      }
      const r = element.getBoundingClientRect();
      const top = Math.max(0, r.top - SPOTLIGHT_PADDING);
      const left = Math.max(0, r.left - SPOTLIGHT_PADDING);
      const width = Math.max(0, Math.min(window.innerWidth - left, r.width + SPOTLIGHT_PADDING * 2));
      const height = Math.max(0, Math.min(window.innerHeight - top, r.height + SPOTLIGHT_PADDING * 2));
      setRect((previous) => {
        if (
          previous &&
          Math.abs(previous.top - top) < 0.5 &&
          Math.abs(previous.left - left) < 0.5 &&
          Math.abs(previous.width - width) < 0.5 &&
          Math.abs(previous.height - height) < 0.5
        ) {
          return previous;
        }
        return { top, left, width, height };
      });
    };

    measure();
    const interval = window.setInterval(measure, 200);
    const onViewportChange = () => measure();
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [step.target, reduced]);

  // 换一步时放弃拖动位置，回到「贴近目标」的自动摆位。
  useEffect(() => {
    setManualPos(null);
    dragRef.current = null;
    setDragging(false);
  }, [index]);

  // 视口缩小时把拖到的位置重新收进屏幕内（不改变大小，只挪位置）。
  useEffect(() => {
    if (!manualPos) return;
    const width = manualPos.width;
    const height = cardHeight || 280;
    const maxLeft = Math.max(EDGE_MARGIN, window.innerWidth - width - EDGE_MARGIN);
    const maxTop = Math.max(EDGE_MARGIN, window.innerHeight - height - EDGE_MARGIN);
    const left = Math.min(maxLeft, Math.max(EDGE_MARGIN, manualPos.left));
    const top = Math.min(maxTop, Math.max(EDGE_MARGIN, manualPos.top));
    if (Math.abs(left - manualPos.left) > 0.5 || Math.abs(top - manualPos.top) > 0.5) {
      setManualPos({ left, top, width });
    }
  }, [cardHeight, manualPos, viewport.height, viewport.width]);

  // 弹窗实际高度：步骤文案长短不一，摆位要用真实高度而不是估算值。
  useEffect(() => {
    const element = cardRef.current;
    if (!element) return undefined;
    const update = () => setCardHeight(element.offsetHeight || 280);
    update();
    if (typeof ResizeObserver === 'undefined') {
      return () => undefined;
    }
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [index, isMobile]);

  // 打开时与每一步切换时，把焦点交给弹窗（读屏会立即播报新步骤）。
  useEffect(() => {
    const timer = window.setTimeout(() => cardRef.current?.focus({ preventScroll: true }), 0);
    return () => window.clearTimeout(timer);
  }, [index]);

  // 关闭后把焦点还给进入引导前的元素。
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    return () => {
      previous?.focus?.({ preventScroll: true });
    };
  }, []);

  const goPrev = useCallback(() => setIndex((value) => Math.max(0, value - 1)), []);
  const goNext = useCallback(() => setIndex((value) => Math.min(total - 1, value + 1)), [total]);
  const finish = useCallback(
    (completed: boolean) => onClose(completed),
    [onClose],
  );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        finish(false);
        return;
      }
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
      event.preventDefault();
      if (event.key === 'ArrowLeft') goPrev();
      else goNext();
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [finish, goNext, goPrev]);

  const handleTrapKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') return;
    const focusables = event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }, []);

  const handleDragPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    // 按钮（关闭）仍走点击，不抢占成拖动。
    if (target?.closest('button, a, input, textarea, select')) return;
    const element = cardRef.current;
    if (!element) return;
    const box = element.getBoundingClientRect();
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      baseLeft: box.left,
      baseTop: box.top,
      width: box.width || Math.min(POPOVER_WIDTH, window.innerWidth - EDGE_MARGIN * 2),
    };
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // 个别环境不支持指针捕获：不拦路，拖动仍由同一元素上的 move 事件驱动。
    }
    setDragging(true);
    event.preventDefault();
  }, []);

  const handleDragPointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    // 小于一个指尖抖动阈值就当作点击，避免轻点标题栏也挪一小格。
    if (Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
    const height = cardRef.current?.offsetHeight || cardHeight || 280;
    const maxLeft = Math.max(EDGE_MARGIN, window.innerWidth - drag.width - EDGE_MARGIN);
    const maxTop = Math.max(EDGE_MARGIN, window.innerHeight - height - EDGE_MARGIN);
    const left = Math.min(maxLeft, Math.max(EDGE_MARGIN, drag.baseLeft + dx));
    const top = Math.min(maxTop, Math.max(EDGE_MARGIN, drag.baseTop + dy));
    setManualPos({ left, top, width: drag.width });
  }, [cardHeight]);

  const handleDragPointerUp = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    try {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    } catch {
      // 指针已被系统释放时 release 会抛：忽略。
    }
  }, []);

  const popoverStyle = useMemo<React.CSSProperties>(() => {
    if (manualPos) {
      return {
        position: 'fixed',
        top: manualPos.top,
        left: manualPos.left,
        width: manualPos.width,
        right: 'auto',
        bottom: 'auto',
        maxHeight: Math.max(160, viewport.height - manualPos.top - EDGE_MARGIN),
      };
    }
    if (isMobile) return {};
    if (!rect) {
      return {
        position: 'fixed',
        left: '50%',
        top: '50%',
        transform: 'translate(-50%, -50%)',
        width: POPOVER_WIDTH,
        maxHeight: viewport.height - 24,
      };
    }
    const spaceBelow = viewport.height - (rect.top + rect.height);
    const spaceAbove = rect.top;
    let top: number;
    if (spaceBelow >= cardHeight + POPOVER_GAP) {
      top = rect.top + rect.height + POPOVER_GAP;
    } else if (spaceAbove >= cardHeight + POPOVER_GAP) {
      top = rect.top - cardHeight - POPOVER_GAP;
    } else {
      top = viewport.height - cardHeight - 12;
    }
    top = Math.max(EDGE_MARGIN, Math.min(viewport.height - cardHeight - EDGE_MARGIN, top));
    let left = rect.left + rect.width / 2 - POPOVER_WIDTH / 2;
    left = Math.max(EDGE_MARGIN, Math.min(viewport.width - POPOVER_WIDTH - EDGE_MARGIN, left));
    return {
      position: 'fixed',
      top,
      left,
      width: POPOVER_WIDTH,
      maxHeight: Math.max(180, viewport.height - top - EDGE_MARGIN),
    };
  }, [cardHeight, isMobile, manualPos, rect, viewport.height, viewport.width]);

  const spotlightStyle = useMemo<React.CSSProperties | undefined>(() => {
    if (!rect) return undefined;
    return {
      position: 'fixed',
      top: rect.top,
      left: rect.left,
      width: rect.width,
      height: rect.height,
      borderRadius: 16,
      border: '2px solid rgba(255, 255, 255, 0.92)',
      boxShadow: '0 0 0 4px rgba(190, 18, 60, 0.16), 0 0 0 9999px rgba(15, 23, 42, 0.55)',
      pointerEvents: 'none',
      zIndex: 10060,
      transition: reduced
        ? undefined
        : 'top 180ms ease, left 180ms ease, width 180ms ease, height 180ms ease',
    };
  }, [rect, reduced]);

  const content = (
    <>
      {/* 拦截页面点击，避免焦点离开引导；touch-pan-y 允许上下滑动页面去看被高亮的块。 */}
      <div className='fixed inset-0 z-[10059] touch-pan-y' aria-hidden />
      {rect ? (
        <div style={spotlightStyle} aria-hidden />
      ) : (
        <div className='pointer-events-none fixed inset-0 z-[10060] bg-slate-950/55' aria-hidden />
      )}

      <div
        ref={cardRef}
        role='dialog'
        aria-modal='true'
        aria-labelledby='tianshi-tour-title'
        aria-describedby='tianshi-tour-body'
        tabIndex={-1}
        onKeyDown={handleTrapKeyDown}
        style={popoverStyle}
        className={cn(
          'z-[10061] overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white/95 p-5 shadow-sm outline-none backdrop-blur-xl sm:p-6',
          isMobile && 'fixed inset-x-3 bottom-3 max-h-[72dvh]',
        )}
      >
        <span className='pointer-events-none absolute inset-x-6 top-0 h-px bg-rose-700/25' aria-hidden />
        <div className='flex items-start justify-between gap-4'>
          <div
            className={cn(
              'min-w-0 flex-1 touch-none select-none',
              dragging ? 'cursor-grabbing' : 'cursor-grab',
            )}
            onPointerDown={handleDragPointerDown}
            onPointerMove={handleDragPointerMove}
            onPointerUp={handleDragPointerUp}
            onPointerCancel={handleDragPointerUp}
            title='拖动卡片可挪开遮挡内容的位置'
          >
            <p className='flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.22em] text-rose-700'>
              <FaArrowsAlt className='h-3 w-3 shrink-0 text-slate-400' aria-hidden />
              新手引导 · {index + 1} / {total}
              <span className='hidden font-normal tracking-[0.08em] text-slate-400 sm:inline'>· 可拖动</span>
            </p>
            <h2
              id='tianshi-tour-title'
              className='mt-2 break-words text-xl font-semibold leading-8 text-slate-900'
              style={{ fontFamily: tianshiSerifFont }}
            >
              {step.title}
            </h2>
          </div>
          <button
            type='button'
            onClick={() => finish(false)}
            aria-label='关闭新手引导'
            className='inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-400 transition hover:border-slate-300 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 focus-visible:ring-offset-2'
          >
            <FaTimes className='h-3.5 w-3.5' aria-hidden />
          </button>
        </div>

        <div className='mt-2 flex items-center gap-1' role='group' aria-label='引导步骤进度'>
          {TIANSHI_TOUR_STEPS.map((item, itemIndex) => {
            const isCurrent = itemIndex === index;
            return (
              <button
                key={item.id}
                type='button'
                onClick={() => setIndex(itemIndex)}
                aria-label={`跳到第 ${itemIndex + 1} 步：${item.title}`}
                aria-current={isCurrent ? 'step' : undefined}
                className='group flex flex-1 items-center rounded-full py-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 focus-visible:ring-offset-1'
              >
                <span
                  className={cn(
                    'block h-1 w-full rounded-full transition-colors',
                    itemIndex <= index
                      ? 'bg-rose-700'
                      : 'bg-slate-200 group-hover:bg-slate-300',
                  )}
                />
              </button>
            );
          })}
        </div>

        <p id='tianshi-tour-body' className='mt-4 break-words text-sm leading-7 text-slate-600'>
          {step.body}
        </p>

        {step.tip && (
          <div className='mt-4 flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50/70 px-3.5 py-3 text-xs leading-6 text-amber-900'>
            <FaLightbulb className='mt-1 h-3 w-3 shrink-0 text-amber-600' aria-hidden />
            <span className='min-w-0 break-words'>{step.tip}</span>
          </div>
        )}

        <div className='mt-5 flex flex-wrap items-center justify-between gap-3'>
          <div className='flex flex-wrap items-center gap-2'>
            <button
              type='button'
              onClick={() => finish(false)}
              className='rounded-full px-2 py-1 text-xs font-medium text-slate-500 underline-offset-4 transition hover:text-slate-900 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 focus-visible:ring-offset-2'
            >
              跳过引导
            </button>
            {manualPos !== null && (
              <button
                type='button'
                onClick={() => setManualPos(null)}
                className='rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 transition hover:border-slate-300 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 focus-visible:ring-offset-2'
              >
                复位位置
              </button>
            )}
          </div>
          <div className='flex flex-wrap items-center gap-2'>
            <button
              type='button'
              className={cn(studioSecondaryButtonClassName, 'min-h-10 px-4 py-2 text-[13px]')}
              onClick={goPrev}
              disabled={index === 0}
            >
              <FaChevronLeft className='h-3 w-3' aria-hidden />
              上一步
            </button>
            {index === total - 1 ? (
              <button
                type='button'
                className={cn(studioPrimaryButtonClassName, 'min-h-10 px-4 py-2 text-[13px]')}
                onClick={() => finish(true)}
              >
                完成引导
              </button>
            ) : (
              <button
                type='button'
                className={cn(studioPrimaryButtonClassName, 'min-h-10 px-4 py-2 text-[13px]')}
                onClick={goNext}
              >
                下一步
                <FaChevronRight className='h-3 w-3' aria-hidden />
              </button>
            )}
          </div>
        </div>

        <p className='mt-3 hidden text-[11px] text-slate-400 sm:block'>键盘 ← → 切换步骤 · Esc 关闭</p>
      </div>
    </>
  );

  // 挂到 body：路由动画外壳（framer-motion）在过渡期会带 transform，
  // 那时 fixed 元素会以它为包含块，聚光位置会整体偏掉。
  if (typeof document === 'undefined') return content;
  return ReactDOM.createPortal(content, document.body);
}

export default TianshiTour;

import React, { useRef } from 'react';
import { motion } from 'framer-motion';
import type { IconType } from 'react-icons';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { cn } from '../../utils/cn';

/**
 * 「天时」的视觉基调：纸、墨、朱印、界格。
 *
 * 只用仓库既有的中性 slate 与语义色（rose = 朱、amber = 赭、emerald = 青、sky = 黛），
 * 不引入第二套色板。古意从版式来，不从贴图来：巨幅衬线标题、竖排卷签、界格细线、
 * 一枚压角的朱印，以及「留白多于框线」的排布——卡片该让位给版面。
 * 色板与圆角仍受 `check:frontend-design-language` 约束。
 */

/** 标题与数字用宋/明体；正文仍用全站基准字体，保证长时间阅读的舒适度。 */
export const tianshiSerifFont =
  '"Songti SC","STSong","Noto Serif SC","Source Han Serif SC","SimSun",serif';

/** 数字用等宽衬线：历表里各栏的日期、度数要上下对齐。 */
export const tianshiNumeralClassName = 'tabular-nums';

/** 页面骨架交给 App 外壳的 max-w-7xl 与横向内边距，这里不再二次内缩。 */
export const tianshiPageClassName = 'relative mx-auto w-full pb-20 pt-1 sm:pb-24 sm:pt-4';

export const tianshiPaperClassName =
  'relative overflow-hidden rounded-2xl border border-slate-200/85 bg-white/90 shadow-[0_1px_2px_rgba(15,23,42,0.04)] backdrop-blur-xl';

export const tianshiSunkClassName = 'min-w-0 rounded-2xl border border-slate-200/75 bg-slate-50/70';

export const tianshiInsetClassName = 'min-w-0 rounded-2xl border border-slate-200/75 bg-white px-4 py-3.5';

export const tianshiHairlineClassName = 'h-px w-full bg-slate-200/90';

/** 小字号栏目名：宽字距的宋体，像书眉。 */
export const tianshiLabelClassName = 'text-[11px] font-semibold tracking-[0.22em] text-slate-600/90';

export const tianshiSealClassName =
  'inline-flex flex-col items-center justify-center rounded-2xl bg-rose-700 px-2 py-2 text-white shadow-[0_4px_14px_-8px_rgba(190,18,60,0.9)]';

export const tianshiChipClassName =
  'inline-flex min-h-9 shrink-0 items-center gap-2 rounded-2xl border px-3.5 py-2 text-[13px] font-medium transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 focus-visible:ring-offset-2';

export const tianshiChipActiveClassName = 'border-slate-900 bg-slate-900 text-white shadow-[0_1px_2px_rgba(15,23,42,0.12)]';

export const tianshiChipIdleClassName =
  'border-slate-200/90 bg-white/85 text-slate-600 hover:border-slate-400/80 hover:bg-white hover:text-slate-900';

export const tianshiTabListClassName =
  'relative flex items-stretch gap-1 overflow-x-auto [scrollbar-width:none]';

export const tianshiTabButtonClassName =
  'group relative flex min-h-12 shrink-0 items-baseline gap-2 whitespace-nowrap px-3.5 py-3.5 transition sm:px-5 sm:py-4';

export const tianshiGhostButtonClassName =
  'inline-flex min-h-9 items-center justify-center gap-2 rounded-2xl border border-slate-200/90 bg-white/85 px-3.5 py-2 text-[13px] font-semibold text-slate-600 transition hover:border-slate-400/80 hover:bg-white hover:text-slate-900 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 focus-visible:ring-offset-2';

/**
 * 一页纸：卡片本体 + 顶部一道极淡的朱线。
 * 朱线是整页「卷」的记号——每张纸都从同一条线开始，视觉上才成为一函书。
 */
export function TianshiSheet({
  children,
  className,
  ariaLabel,
  tourTarget,
}: {
  children: React.ReactNode;
  className?: string;
  ariaLabel?: string;
  /** 新手引导的聚光目标标记（渲染为 data-tianshi-tour）。 */
  tourTarget?: string;
}) {
  return (
    <section
      aria-label={ariaLabel}
      data-tianshi-tour={tourTarget}
      className={cn(tianshiPaperClassName, 'px-4 py-6 sm:px-7 sm:py-8', className)}
    >
      <span className='pointer-events-none absolute inset-x-6 top-0 h-px bg-rose-700/25' aria-hidden />
      {children}
    </section>
  );
}

/** 章节头：印章式序号 + 标题 + 一行说明，右侧留给操作。 */
export function TianshiChapter({
  index,
  eyebrow,
  title,
  description,
  icon: Icon,
  action,
}: {
  index: string;
  eyebrow?: string;
  title: string;
  description?: string;
  icon?: IconType;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-7 flex flex-wrap items-start justify-between gap-4">
      <div className="flex min-w-0 items-start gap-4">
        <span
          className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-slate-900 text-sm font-semibold text-white shadow-[0_2px_8px_-4px_rgba(15,23,42,0.45)] ring-1 ring-inset ring-white/10"
          style={{ fontFamily: tianshiSerifFont }}
          aria-hidden
        >
          {index}
        </span>
        <div className="min-w-0">
          {eyebrow && <p className={cn(tianshiLabelClassName, 'mb-2')}>{eyebrow}</p>}
          <h2
            className="flex flex-wrap items-baseline gap-x-2 break-words text-[22px] font-semibold leading-9 text-slate-900 sm:text-2xl"
            style={{ fontFamily: tianshiSerifFont }}
          >
            {Icon && <Icon className="mb-1 h-3.5 w-3.5 shrink-0 text-slate-300" aria-hidden />}
            {title}
          </h2>
          {description && (
            <p className="mt-2 max-w-2xl break-words text-sm leading-7 text-slate-600">{description}</p>
          )}
        </div>
      </div>
      {action && <div className="flex min-w-0 flex-wrap items-center gap-2">{action}</div>}
    </div>
  );
}

/** 双线之间嵌一枚菱形：书口上的鱼尾。纯装饰，对读屏隐藏。 */
export function TianshiRule({ className }: { className?: string }) {
  return (
    <div className={cn('flex items-center gap-3', className)} aria-hidden>
      <div className="h-px flex-1 bg-slate-200/90" />
      <span className="h-1 w-1 rotate-45 bg-rose-700/45" />
      <div className="h-px flex-1 bg-slate-200/90" />
    </div>
  );
}

/** 朱印：两字竖排，内嵌一道白边，像真的钤在纸上。 */
export function TianshiSeal({ text, label, size = 'md' }: { text: string; label?: string; size?: 'md' | 'lg' }) {
  return (
    <div className="flex flex-col items-center gap-2">
      <span className={cn(tianshiSealClassName, size === 'lg' && 'px-2.5 py-2.5')} aria-hidden>
        <span className="flex items-center justify-center rounded-2xl border border-white/35 px-1.5 py-2">
          <span
            className={cn(
              'font-semibold leading-6 tracking-[0.18em] [writing-mode:vertical-rl]',
              size === 'lg' ? 'text-lg' : 'text-base',
            )}
            style={{ fontFamily: tianshiSerifFont }}
          >
            {text}
          </span>
        </span>
      </span>
      {label && <span className={tianshiLabelClassName}>{label}</span>}
    </div>
  );
}

/**
 * 卷首的界格：极淡的竖线自上而下渐隐，像印谱的行线。
 * 只铺在标题区，不进入正文，避免和卡片边线打架。
 */
export function TianshiBackdrop() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      <div
        className="absolute inset-x-0 top-0 h-[280px]"
        style={{
          backgroundImage: 'linear-gradient(to right, rgba(15, 23, 42, 0.055) 1px, transparent 1px)',
          backgroundSize: '84px 100%',
          maskImage: 'linear-gradient(to bottom, rgba(0, 0, 0, 0.85), transparent 92%)',
          WebkitMaskImage: 'linear-gradient(to bottom, rgba(0, 0, 0, 0.85), transparent 92%)',
        }}
      />
      <div className="absolute -left-28 -top-32 h-72 w-72 rounded-full bg-[radial-gradient(circle,_rgba(251,191,36,0.13),_transparent_68%)]" />
      <div className="absolute -right-24 top-32 h-64 w-64 rounded-full bg-[radial-gradient(circle,_rgba(148,163,184,0.16),_transparent_70%)]" />
      <div
        className="absolute right-2 top-2 select-none text-[180px] font-semibold leading-none text-slate-900/[0.028] sm:right-6 sm:text-[240px]"
        style={{ fontFamily: tianshiSerifFont }}
      >
        時
      </div>
    </div>
  );
}

export interface TianshiTabsProps<T extends string> {
  items: Array<{ id: T; label: string; icon: IconType; hint?: string; mark?: string }>;
  active: T;
  onChange: (id: T) => void;
}

/**
 * 三卷切换：不用药丸，用书眉式的「卷签」——卷标 + 标题 + 一句小注，
 * 底下压一道朱线。键盘 ← → / Home / End 可在卷之间移动并直接切换。
 */
export function TianshiTabs<T extends string>({ items, active, onChange }: TianshiTabsProps<T>) {
  const reduced = useReducedMotion();
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLElement>, currentIndex: number) => {
    if (items.length === 0) return;
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % items.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + items.length) % items.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = items.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    refs.current[nextIndex]?.focus();
    onChange(items[nextIndex].id);
  };

  return (
    <div role="tablist" aria-label="天时三卷" className={tianshiTabListClassName}>
      {items.map((item, itemIndex) => {
        const isActive = item.id === active;
        return (
          <button
            key={item.id}
            ref={(node) => {
              refs.current[itemIndex] = node;
            }}
            type="button"
            role="tab"
            aria-selected={isActive}
            tabIndex={isActive ? 0 : -1}
            onClick={() => onChange(item.id)}
            onKeyDown={(event) => handleKeyDown(event, itemIndex)}
            className={cn(
              tianshiTabButtonClassName,
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 focus-visible:ring-offset-2',
              isActive ? 'text-slate-900' : 'text-slate-500 hover:text-slate-800',
            )}
          >
            <span
              className={cn(
                'text-[11px] font-semibold tracking-[0.2em] transition',
                isActive ? 'text-rose-700/85' : 'text-slate-400 group-hover:text-slate-500',
              )}
              style={{ fontFamily: tianshiSerifFont }}
            >
              {item.mark}
            </span>
            <span
              className={cn('text-[15px] sm:text-base', isActive ? 'font-semibold' : 'font-medium')}
              style={{ fontFamily: tianshiSerifFont }}
            >
              {item.label}
            </span>
            {item.hint && <span className="hidden text-xs text-slate-400 sm:inline">{item.hint}</span>}
            {isActive && (
              <motion.span
                layoutId="tianshi-tab-ink"
                className="absolute inset-x-1 bottom-0 h-0.5 bg-rose-700"
                transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 34 }}
              />
            )}
          </button>
        );
      })}
    </div>
  );
}

/** 章节之间的淡入：尊重系统「减少动态效果」。 */
export function TianshiReveal({
  children,
  delay = 0,
  className,
}: {
  children: React.ReactNode;
  delay?: number;
  className?: string;
}) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      initial={reduced ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduced ? { duration: 0 } : { duration: 0.35, delay }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

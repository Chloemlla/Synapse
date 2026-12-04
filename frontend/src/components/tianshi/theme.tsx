import React from 'react';
import { motion } from 'framer-motion';
import type { IconType } from 'react-icons';
import { cn } from '../../utils/cn';

/**
 * 「天时」的视觉基调：纸、墨、朱印。
 *
 * 只用仓库既有的中性 slate 与语义色（rose = 朱、amber = 赭、emerald = 青、sky = 黛），
 * 不引入第二套色板；古意来自字体、留白、细线与印章式的方块，而不是贴金描红的贴图。
 * 色板与圆角仍受 `check:frontend-design-language` 约束。
 */

/** 标题与数字用宋/明体；正文仍用全站基准字体，保证长时间阅读的舒适度。 */
export const tianshiSerifFont =
  '"Songti SC","STSong","Noto Serif SC","Source Han Serif SC","SimSun",serif';

export const tianshiPageClassName =
  'relative mx-auto w-full max-w-6xl px-3 pb-16 pt-4 sm:px-6 sm:pt-10';

export const tianshiPaperClassName =
  'relative overflow-hidden rounded-2xl border border-slate-200 bg-white/85 shadow-sm backdrop-blur-xl';

export const tianshiSunkClassName = 'min-w-0 rounded-2xl border border-slate-200 bg-slate-50/70';

export const tianshiInsetClassName = 'min-w-0 rounded-2xl border border-slate-200 bg-white px-4 py-3';

export const tianshiHairlineClassName = 'h-px w-full bg-slate-200';

export const tianshiSealClassName =
  'inline-flex flex-col items-center justify-center rounded-2xl bg-rose-700 px-2 py-2 text-white shadow-sm';

export const tianshiChipClassName =
  'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 focus-visible:ring-offset-2';

export const tianshiChipActiveClassName = 'border-slate-900 bg-slate-900 text-white';
export const tianshiChipIdleClassName =
  'border-slate-200 bg-white/80 text-slate-600 hover:border-slate-400 hover:text-slate-900';

export const tianshiTabListClassName =
  'flex flex-wrap items-stretch gap-px overflow-hidden rounded-2xl border border-slate-200 bg-slate-200';

export const tianshiTabButtonClassName = 'flex min-w-0 flex-1 items-center justify-center gap-2 px-4 py-3 text-sm font-medium transition';

export const tianshiGhostButtonClassName =
  'inline-flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white/80 px-3 py-2 text-xs font-semibold text-slate-600 transition hover:border-slate-400 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 focus-visible:ring-offset-2';

/** 章节序号用印章式的方块，不用「01 / 02」这类数字排版。 */
export function TianshiChapter({
  index,
  title,
  description,
  icon: Icon,
  action,
}: {
  index: string;
  title: string;
  description?: string;
  icon?: IconType;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 items-start gap-3">
        <span
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-slate-900 text-sm font-semibold text-white"
          style={{ fontFamily: tianshiSerifFont }}
          aria-hidden
        >
          {index}
        </span>
        <div className="min-w-0">
          <h2
            className="break-words text-xl font-semibold leading-7 text-slate-900 sm:text-2xl"
            style={{ fontFamily: tianshiSerifFont }}
          >
            {title}
          </h2>
          {description && <p className="mt-1.5 max-w-2xl break-words text-sm leading-6 text-slate-600">{description}</p>}
        </div>
      </div>
      {action && <div className="flex min-w-0 flex-wrap items-center gap-2">{action}</div>}
    </div>
  );
}

/** 细双线：一卷之隔。纯装饰，不承载信息，因此对读屏隐藏。 */
export function TianshiRule({ className }: { className?: string }) {
  return (
    <div className={cn('space-y-1', className)} aria-hidden>
      <div className={tianshiHairlineClassName} />
      <div className="h-px w-full bg-slate-200/60" />
    </div>
  );
}

/** 朱印：两字竖排。 */
export function TianshiSeal({ text, label }: { text: string; label?: string }) {
  return (
    <div className="flex flex-col items-center gap-2">
      <span className={tianshiSealClassName} aria-hidden>
        <span
          className="text-base font-semibold leading-6 tracking-[0.1em] [writing-mode:vertical-rl]"
          style={{ fontFamily: tianshiSerifFont }}
        >
          {text}
        </span>
      </span>
      {label && <span className="text-[10px] font-semibold tracking-[0.24em] text-slate-400">{label}</span>}
    </div>
  );
}

/** 装饰性背景：极淡的赭色晕染 + 一枚远水印字。 */
export function TianshiBackdrop() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      <div className="absolute -left-24 -top-24 h-72 w-72 rounded-full bg-[radial-gradient(circle,_rgba(251,191,36,0.16),_transparent_68%)]" />
      <div className="absolute -right-16 top-40 h-64 w-64 rounded-full bg-[radial-gradient(circle,_rgba(148,163,184,0.18),_transparent_70%)]" />
      <div
        className="absolute right-4 top-4 select-none text-[168px] font-semibold leading-none text-slate-900/[0.03] sm:text-[220px]"
        style={{ fontFamily: tianshiSerifFont }}
      >
        天
      </div>
    </div>
  );
}

export interface TianshiTabsProps<T extends string> {
  items: Array<{ id: T; label: string; icon: IconType; hint?: string }>;
  active: T;
  onChange: (id: T) => void;
}

/** 三卷切换：天象 / 诊断 / 学识。采用分段控件而不是圆角药丸，避免与页内的筛选药丸混淆。 */
export function TianshiTabs<T extends string>({ items, active, onChange }: TianshiTabsProps<T>) {
  return (
    <div role="tablist" aria-label="天时功能" className={tianshiTabListClassName}>
      {items.map((item) => {
        const isActive = item.id === active;
        const Icon = item.icon;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(item.id)}
            className={cn(
              tianshiTabButtonClassName,
              isActive
                ? 'bg-slate-900 text-white'
                : 'bg-white/85 text-slate-600 hover:bg-white hover:text-slate-900',
            )}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="truncate">{item.label}</span>
            {item.hint && (
              <span className={cn('hidden text-[11px] sm:inline', isActive ? 'text-slate-400' : 'text-slate-400')}>
                {item.hint}
              </span>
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
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, delay }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

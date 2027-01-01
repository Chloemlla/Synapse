import React, { useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { FaCalendarAlt, FaClock, FaCompass, FaMoon, FaSeedling, FaWater } from 'react-icons/fa';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { cn } from '../../utils/cn';
import { tianshiSerifFont } from './theme';

const TABS = [
  { id: 'moon', label: '月相', icon: FaMoon },
  { id: 'tide', label: '潮汐', icon: FaWater },
  { id: 'solar', label: '节气', icon: FaSeedling },
  { id: 'shichen', label: '时辰', icon: FaClock },
  { id: 'lunar', label: '历法', icon: FaCalendarAlt },
  { id: 'sky', label: '观象', icon: FaCompass },
] as const;

export type StageTabId = (typeof TABS)[number]['id'];

/**
 * 动画舞台的页签外壳。
 *
 * 六个知识域各一套动画——分页而不是堆在一屏，是因为每套动画的阅读方式不同：
 * 月相要看逐日、节气要看全年、时辰要看盘面。堆在一起会互相抢注意力。
 *
 * 样式与页面的「卷签」同源：只留一道底线与一枚朱色游标，不再用药丸压住图形。
 * 窄屏下横向滚动而不换行，保持底部细线连续；支持 ← → / Home / End 游走切换。
 */
export function StageTabs({
  active,
  onChange,
  children,
  counts,
  tourTarget,
}: {
  active: StageTabId;
  onChange: (tab: StageTabId) => void;
  children: React.ReactNode;
  counts?: Partial<Record<StageTabId, string>>;
  tourTarget?: string;
}) {
  const reduced = useReducedMotion();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % TABS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + TABS.length) % TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = TABS.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    tabRefs.current[nextIndex]?.focus();
    onChange(TABS[nextIndex].id);
  };

  return (
    <div>
      <div
        data-tianshi-tour={tourTarget}
        className="flex items-stretch gap-1 overflow-x-auto border-b border-slate-200/80 [scrollbar-width:none]"
        role="tablist"
        aria-label="动画剧场"
      >
        {TABS.map((tab, tabIndex) => {
          const isActive = tab.id === active;
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              ref={(node) => {
                tabRefs.current[tabIndex] = node;
              }}
              type="button"
              role="tab"
              aria-selected={isActive}
              tabIndex={isActive ? 0 : -1}
              onClick={() => onChange(tab.id)}
              onKeyDown={(event) => handleKeyDown(event, tabIndex)}
              className={cn(
                'relative inline-flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap px-3 py-2.5 text-[13px] transition sm:text-sm',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 focus-visible:ring-offset-2',
                isActive ? 'font-semibold text-slate-900' : 'font-medium text-slate-500 hover:text-slate-800',
              )}
            >
              <Icon className={cn('h-3 w-3 shrink-0', isActive ? 'text-rose-700/80' : 'text-slate-400')} aria-hidden />
              <span style={{ fontFamily: tianshiSerifFont }}>{tab.label}</span>
              {counts?.[tab.id] && (
                <span
                  className={cn(
                    'rounded-full px-1.5 py-0.5 text-[10px] font-medium tabular-nums transition-colors',
                    isActive ? 'bg-rose-50 text-rose-700' : 'bg-slate-100 text-slate-500',
                  )}
                >
                  {counts[tab.id]}
                </span>
              )}
              {isActive && (
                <motion.span
                  layoutId="stage-tab-ink"
                  className="absolute inset-x-1 -bottom-px h-0.5 bg-rose-700"
                  transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 34 }}
                />
              )}
            </button>
          );
        })}
      </div>

      <div data-tianshi-tour="stage-animation" className="mt-5">
        <AnimatePresence mode="wait">
          <motion.div
            key={active}
            initial={reduced ? false : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: -8 }}
            transition={reduced ? { duration: 0 } : { duration: 0.25 }}
          >
            {children}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

export default StageTabs;

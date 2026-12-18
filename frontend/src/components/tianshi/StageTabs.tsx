import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { FaCalendarAlt, FaClock, FaCompass, FaMoon, FaSeedling, FaWater } from 'react-icons/fa';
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
  return (
    <div>
      <div
        data-tianshi-tour={tourTarget}
        className="flex flex-wrap items-center gap-1.5 border-b border-slate-200/80"
        role="tablist"
        aria-label="动画剧场"
      >
        {TABS.map((tab) => {
          const isActive = tab.id === active;
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              tabIndex={isActive ? 0 : -1}
              onClick={() => onChange(tab.id)}
              className={cn(
                'relative inline-flex min-h-10 items-center gap-1.5 px-3 py-2.5 text-[13px] font-medium transition sm:text-sm',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 focus-visible:ring-offset-2',
                isActive ? 'text-slate-900' : 'text-slate-500 hover:text-slate-800',
              )}
            >
              <Icon className={cn('h-3 w-3', isActive ? 'text-rose-700/70' : 'text-slate-400')} aria-hidden />
              <span style={{ fontFamily: tianshiSerifFont }}>{tab.label}</span>
              {counts?.[tab.id] && <span className="text-[11px] text-slate-400">{counts[tab.id]}</span>}
              {isActive && (
                <motion.span
                  layoutId="stage-tab-ink"
                  className="absolute inset-x-1 -bottom-px h-0.5 bg-rose-700"
                  transition={{ type: 'spring', stiffness: 420, damping: 34 }}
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
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.25 }}
          >
            {children}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

export default StageTabs;

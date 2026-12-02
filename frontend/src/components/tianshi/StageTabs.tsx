import React, { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { FaCalendarAlt, FaClock, FaCompass, FaMoon, FaSeedling, FaWater } from 'react-icons/fa';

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
 */
export function StageTabs({
  active,
  onChange,
  children,
  counts,
}: {
  active: StageTabId;
  onChange: (tab: StageTabId) => void;
  children: React.ReactNode;
  counts?: Partial<Record<StageTabId, string>>;
}) {
  const [hovered, setHovered] = useState<StageTabId | null>(null);

  return (
    <div>
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="动画剧场">
        {TABS.map((tab) => {
          const isActive = tab.id === active;
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onMouseEnter={() => setHovered(tab.id)}
              onMouseLeave={() => setHovered(null)}
              onClick={() => onChange(tab.id)}
              className={
                isActive
                  ? 'relative inline-flex items-center gap-1.5 rounded-full bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white'
                  : 'relative inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-600 transition hover:border-slate-400 hover:text-slate-900'
              }
            >
              <Icon className="h-3 w-3" />
              {tab.label}
              {counts?.[tab.id] && (
                <span className={isActive ? 'text-[10px] text-slate-400' : 'text-[10px] text-slate-400'}>
                  {counts[tab.id]}
                </span>
              )}
              {isActive && (
                <motion.span
                  layoutId="stage-tab-underline"
                  className="absolute inset-x-2 -bottom-1 h-0.5 rounded-full bg-sky-500"
                  transition={{ type: 'spring', stiffness: 320, damping: 26 }}
                />
              )}
              {!isActive && hovered === tab.id && (
                <motion.span
                  layoutId="stage-tab-hover"
                  className="absolute inset-0 rounded-full bg-slate-100"
                  style={{ zIndex: -1 }}
                  transition={{ type: 'spring', stiffness: 320, damping: 26 }}
                />
              )}
            </button>
          );
        })}
      </div>

      <div className="mt-5">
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

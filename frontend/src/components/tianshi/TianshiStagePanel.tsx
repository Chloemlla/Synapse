import React, { useCallback, useState } from 'react';
import { motion } from 'framer-motion';
import { FaLightbulb } from 'react-icons/fa';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import type { TianshiAlmanac, TianshiStage } from '../../api/tianshi';
import { StageTabs, type StageTabId } from './StageTabs';
import { MoonPhasePanel } from './MoonPhasePanel';
import { TidePanel } from './TidePanel';
import { SolarRing } from './SolarRing';
import { ShichenClock } from './ShichenClock';
import { LunarCalendarPanel } from './LunarCalendarPanel';
import { Dipper } from './Dipper';
import { Gnomon } from './Gnomon';
import { dateFromDayOfYear, dateFromSolarLongitude, daysInYear, yearOf } from './scrub';

/**
 * 六个知识域的动画剧场。
 *
 * 每套动画都直接消费 `stage` 里的内核参数：换日期 → 全部动画一起变。
 * 而且**六套动画都能拖**：
 * - 月相：拖月亮盘（一圈 = 一个农历月）或拖逐日条带；
 * - 潮汐：左右拖 = ±15 天，看大小潮切换；
 * - 节气：绕环拖 = 一年，按太阳黄经换算日期；
 * - 时辰：拖表盘 = 改时辰，转过午夜进到下一天；
 * - 历法：拖农历网格 = 选日；
 * - 观象：拖北斗（绕极旋转）或拖全年影长曲线。
 *
 * 页签下方始终保留一行「这个动画在讲什么」，避免动画变成纯装饰。
 */
export interface TianshiStagePanelProps {
  almanac: TianshiAlmanac;
  stage: TianshiStage;
  initialTab?: StageTabId;
  /** 拖动时回调新日期（父组件负责节流请求）。 */
  onScrubDate?: (dateString: string) => void;
  /** 松手时回调：父组件可立即取一次权威数据。 */
  onScrubEnd?: () => void;
  /** 受控页签（新手引导要切到指定动画）；缺省由组件自己管理。 */
  activeTab?: StageTabId;
  onTabChange?: (tab: StageTabId) => void;
}

const TAB_HINT: Record<StageTabId, string> = {
  moon: '月相不是地球的影子，而是「被太阳照亮的那一半」朝向地球的角度在变。拖月亮盘绕一圈，就是一个农历月。',
  tide: '潮差在朔望最大、上下弦最小——引潮力是日月叠加的结果。左右拖动看它怎么切换。',
  solar: '节气是太阳黄经的刻度：春分 0°、夏至 90°、秋分 180°、冬至 270°。绕环拖一圈就是一年。',
  shichen: '十二时辰各 2 小时，五更各约 2 小时；两套刻度并行，不是一回事。拖表盘转过午夜会进到下一天。',
  lunar: '农历的月按朔望、年按回归年，用闰月把两者拉齐——这就是「阴阳合历」。拖网格选任意一天。',
  sky: '北斗的斗柄朝向随季节改变；圭表把太阳的高度变成一段可量的影子。拖星空或拖影长曲线都能换日期。',
};

export function TianshiStagePanel({
  almanac,
  stage,
  initialTab = 'moon',
  onScrubDate,
  onScrubEnd,
  activeTab,
  onTabChange,
}: TianshiStagePanelProps) {
  const reduced = useReducedMotion();
  const [innerTab, setInnerTab] = useState<StageTabId>(initialTab);
  const tab = activeTab ?? innerTab;
  const setTab = useCallback(
    (next: StageTabId) => {
      setInnerTab(next);
      onTabChange?.(next);
    },
    [onTabChange],
  );
  const referenceYear = yearOf(stage.dateString);

  const scrubBySolarAngle = useCallback(
    (angle: number) => {
      if (!onScrubDate) return;
      onScrubDate(dateFromSolarLongitude(stage.solarTerms, angle, referenceYear));
    },
    [onScrubDate, stage.solarTerms, referenceYear],
  );

  const scrubByDayRatio = useCallback(
    (ratio: number) => {
      if (!onScrubDate) return;
      onScrubDate(dateFromDayOfYear(referenceYear, ratio * daysInYear(referenceYear) + 1));
    },
    [onScrubDate, referenceYear],
  );

  const counts: Partial<Record<StageTabId, string>> = {
    moon: `${stage.lunarMonth.days.length}天`,
    tide: stage.tides.springNeap === 'spring' ? '大潮' : stage.tides.springNeap === 'neap' ? '小潮' : '中潮',
    solar: `${stage.solarTerms.filter((term) => term.isMajor).length}中气`,
    shichen: stage.shichen.items[stage.shichen.currentIndex]?.name || '',
    lunar: stage.lunarYear.isLeapYear ? '闰年' : '平年',
    sky: stage.dipper.season === 'spring' ? '春' : stage.dipper.season === 'summer' ? '夏' : stage.dipper.season === 'autumn' ? '秋' : '冬',
  };

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl border border-slate-200/80 bg-slate-50/70 px-4 py-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="inline-flex items-center gap-2 font-serif text-[16px] font-semibold tracking-wide text-slate-900 tabular-nums">
            <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-rose-700/80" />
            {stage.dateString}
          </span>
          <span aria-hidden className="hidden h-3.5 w-px bg-slate-200 sm:inline-block" />
          <span className="text-[13px] font-medium text-slate-700">
            {almanac.lunar.yearGanzhi}年 · 属{almanac.lunar.zodiac}
          </span>
          <span aria-hidden className="hidden h-3.5 w-px bg-slate-200 sm:inline-block" />
          <span className="inline-flex items-center rounded-full border border-slate-200/80 bg-white px-2.5 py-0.5 text-xs font-medium text-slate-700">
            太阳黄经
            <span className="ml-1 font-mono tabular-nums text-emerald-700">
              {stage.solarLongitude.toFixed(1)}°
            </span>
          </span>
        </div>
        <span className="shrink-0 text-[11px] leading-5 tracking-[0.06em] text-slate-400">
          天文历法内核实时推演
        </span>
      </div>

      <StageTabs active={tab} onChange={setTab} counts={counts} tourTarget="stage-tabs">
        {tab === 'moon' && (
          <MoonPhasePanel
            phaseAngle={stage.moon.phaseAngle}
            illumination={stage.moon.illumination}
            phaseName={stage.moon.phaseName}
            dateString={stage.dateString}
            lunarMonth={stage.lunarMonth}
            onScrubDate={onScrubDate}
            onScrubEnd={onScrubEnd}
          />
        )}

        {tab === 'tide' && (
          <TidePanel
            phaseAngle={stage.moon.phaseAngle}
            points={stage.tides.points}
            springNeap={stage.tides.springNeap}
            springNeapLabel={stage.tides.springNeapLabel}
            amplitude={stage.tides.amplitude}
            dateString={stage.dateString}
            onScrubDate={onScrubDate}
            onScrubEnd={onScrubEnd}
          />
        )}

        {tab === 'solar' && (
          <div className="space-y-4">
            <div className="mx-auto flex w-full max-w-[340px] justify-center">
              <SolarRing
                solarLongitude={stage.solarLongitude}
                currentTermName={stage.solarTerms.find((term) => term.isCurrent)?.name}
                nextTermName={stage.solarTerms.find((term) => term.isNext)?.name}
                nextTermDate={stage.solarTerms.find((term) => term.isNext)?.dateString}
                terms={stage.solarTerms}
                dateString={stage.dateString}
                onScrubDate={onScrubDate}
                onScrubEnd={onScrubEnd}
                size={300}
              />
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {stage.solarTerms
                .filter((term) => term.isCurrent || term.isNext)
                .map((term) => (
                  <div key={term.name} className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                      {term.isCurrent ? '当前节气' : '下一个节气'}
                    </p>
                    <p className="mt-1 text-[15px] font-semibold text-slate-900">
                      {term.name} <span className="text-[13px] font-normal text-slate-500">黄经 {term.angle}°</span>
                    </p>
                    <p className="mt-0.5 text-xs leading-5 text-slate-500">
                      {term.dateString} {term.timeString} · {term.isMajor ? '中气' : '节气'}
                    </p>
                  </div>
                ))}
            </div>
          </div>
        )}

        {tab === 'shichen' && (
          <div className="mx-auto w-full max-w-[340px]">
          <ShichenClock
            hour={stage.shichen.hour}
            currentIndex={stage.shichen.currentIndex}
            items={stage.shichen.items}
            watches={stage.shichen.watches}
            dayGanzhi={stage.shichen.dayGanzhi}
            dateString={stage.dateString}
            onScrubDate={onScrubDate}
            onScrubEnd={onScrubEnd}
            size={300}
          />
          </div>
        )}

        {tab === 'lunar' && (
          <LunarCalendarPanel
            lunarMonth={stage.lunarMonth}
            lunarYearLabel={`${almanac.lunar.displayName.split('年')[0]}年`}
            yearGanzhi={almanac.lunar.yearGanzhi}
            zodiac={almanac.lunar.zodiac}
            isLeapYear={stage.lunarYear.isLeapYear}
            dateString={stage.dateString}
            onScrubDate={onScrubDate}
            onScrubEnd={onScrubEnd}
          />
        )}

        {tab === 'sky' && (
          <div className="grid gap-5 lg:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-3">
              <Dipper
                seasonAngle={stage.dipper.seasonAngle}
                seasonLabel={stage.dipper.seasonLabel}
                season={stage.dipper.season}
                dateString={stage.dateString}
                onScrubAngle={scrubBySolarAngle}
                onScrubEnd={onScrubEnd}
                size={240}
              />
            </div>
            <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-3">
              <Gnomon
                noonShadowRatio={stage.gnomon.ratio}
                winterSolsticeDate={stage.gnomon.winterSolsticeDate}
                summerSolsticeDate={stage.gnomon.summerSolsticeDate}
                solarLongitude={stage.solarLongitude}
                dateString={stage.dateString}
                onScrubDayRatio={scrubByDayRatio}
                onScrubEnd={onScrubEnd}
                size={240}
              />
            </div>
          </div>
        )}
      </StageTabs>

      <motion.div
        key={`hint-${tab}`}
        initial={reduced ? false : { opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reduced ? { duration: 0 } : { duration: 0.25, ease: 'easeOut' }}
        className="mt-5 flex items-start gap-3 rounded-2xl border border-slate-200/80 border-l-2 border-l-rose-700/50 bg-slate-50/50 px-4 py-3.5"
      >
        <FaLightbulb className="mt-1 h-3.5 w-3.5 shrink-0 text-amber-600" />
        <div className="min-w-0">
          <p className="text-[11px] font-semibold tracking-[0.16em] text-rose-800/80">读图提要</p>
          <p className="mt-0.5 font-serif text-[13.5px] leading-7 text-slate-700">{TAB_HINT[tab]}</p>
        </div>
      </motion.div>
    </div>
  );
}

export default TianshiStagePanel;

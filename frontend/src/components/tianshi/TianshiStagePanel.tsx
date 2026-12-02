import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { FaLightbulb } from 'react-icons/fa';
import { InfoBadge } from '../studioTheme';
import type { TianshiAlmanac, TianshiStage } from '../../api/tianshi';
import { StageTabs, type StageTabId } from './StageTabs';
import { MoonPhasePanel } from './MoonPhasePanel';
import { TidePanel } from './TidePanel';
import { SolarRing } from './SolarRing';
import { ShichenClock } from './ShichenClock';
import { LunarCalendarPanel } from './LunarCalendarPanel';
import { Dipper } from './Dipper';
import { Gnomon } from './Gnomon';

/**
 * 六个知识域的动画剧场。
 *
 * 每套动画都直接消费 `stage` 里的内核参数：换日期 → 全部动画一起变。
 * 页签下方始终保留一行「这个动画在讲什么」，避免动画变成装饰。
 */
export interface TianshiStagePanelProps {
  almanac: TianshiAlmanac;
  stage: TianshiStage;
  initialTab?: StageTabId;
}

const TAB_HINT: Record<StageTabId, string> = {
  moon: '月相不是地球的影子，而是「被太阳照亮的那一半」朝向地球的角度在变。',
  tide: '潮差在朔望最大、上下弦最小——引潮力是日月叠加的结果。',
  solar: '节气是太阳黄经的刻度：春分 0°、夏至 90°、秋分 180°、冬至 270°。',
  shichen: '十二时辰各 2 小时，五更各约 2 小时；两套刻度并行，不是一回事。',
  lunar: '农历的月按朔望、年按回归年，用闰月把两者拉齐——这就是「阴阳合历」。',
  sky: '北斗的斗柄朝向随季节改变；圭表把太阳的高度变成一段可量的影子。',
};

export function TianshiStagePanel({ almanac, stage, initialTab = 'moon' }: TianshiStagePanelProps) {
  const [tab, setTab] = useState<StageTabId>(initialTab);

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
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <InfoBadge tone="sky">{stage.dateString}</InfoBadge>
        <InfoBadge tone="slate">
          {almanac.lunar.yearGanzhi}年 · 属{almanac.lunar.zodiac}
        </InfoBadge>
        <InfoBadge tone="emerald">太阳黄经 {stage.solarLongitude.toFixed(1)}°</InfoBadge>
        <span className="text-[11px] text-slate-400">全部参数由天文历法内核按该日期现算</span>
      </div>

      <StageTabs active={tab} onChange={setTab} counts={counts}>
        {tab === 'moon' && (
          <MoonPhasePanel
            phaseAngle={stage.moon.phaseAngle}
            illumination={stage.moon.illumination}
            phaseName={stage.moon.phaseName}
            dateString={stage.dateString}
            lunarMonth={stage.lunarMonth}
          />
        )}

        {tab === 'tide' && (
          <TidePanel
            phaseAngle={stage.moon.phaseAngle}
            points={stage.tides.points}
            springNeap={stage.tides.springNeap}
            springNeapLabel={stage.tides.springNeapLabel}
            amplitude={stage.tides.amplitude}
          />
        )}

        {tab === 'solar' && (
          <div className="space-y-4">
            <div className="flex justify-center">
              <SolarRing
                solarLongitude={stage.solarLongitude}
                currentTermName={stage.solarTerms.find((term) => term.isCurrent)?.name}
                nextTermName={stage.solarTerms.find((term) => term.isNext)?.name}
                nextTermDate={stage.solarTerms.find((term) => term.isNext)?.dateString}
                terms={stage.solarTerms}
                size={300}
              />
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {stage.solarTerms
                .filter((term) => term.isCurrent || term.isNext)
                .map((term) => (
                  <div key={term.name} className="rounded-2xl border border-slate-200 bg-white px-3 py-2">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">
                      {term.isCurrent ? '当前节气' : '下一个节气'}
                    </p>
                    <p className="mt-0.5 text-sm font-semibold text-slate-900">
                      {term.name} <span className="text-xs font-normal text-slate-500">黄经 {term.angle}°</span>
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {term.dateString} {term.timeString} · {term.isMajor ? '中气' : '节气'}
                    </p>
                  </div>
                ))}
            </div>
          </div>
        )}

        {tab === 'shichen' && (
          <ShichenClock
            hour={stage.shichen.hour}
            currentIndex={stage.shichen.currentIndex}
            items={stage.shichen.items}
            watches={stage.shichen.watches}
            dayGanzhi={stage.shichen.dayGanzhi}
            size={300}
          />
        )}

        {tab === 'lunar' && (
          <LunarCalendarPanel
            lunarMonth={stage.lunarMonth}
            lunarYearLabel={`${almanac.lunar.displayName.split('年')[0]}年`}
            yearGanzhi={almanac.lunar.yearGanzhi}
            zodiac={almanac.lunar.zodiac}
            isLeapYear={stage.lunarYear.isLeapYear}
          />
        )}

        {tab === 'sky' && (
          <div className="grid gap-5 lg:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-3">
              <Dipper seasonAngle={stage.dipper.seasonAngle} seasonLabel={stage.dipper.seasonLabel} season={stage.dipper.season} size={240} />
            </div>
            <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-3">
              <Gnomon
                noonShadowRatio={stage.gnomon.ratio}
                winterSolsticeDate={stage.gnomon.winterSolsticeDate}
                summerSolsticeDate={stage.gnomon.summerSolsticeDate}
                solarLongitude={stage.solarLongitude}
                size={240}
              />
            </div>
          </div>
        )}
      </StageTabs>

      <motion.div
        key={`hint-${tab}`}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        className="mt-4 flex items-start gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3"
      >
        <FaLightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
        <p className="min-w-0 text-xs leading-6 text-slate-600">{TAB_HINT[tab]}</p>
      </motion.div>
    </div>
  );
}

export default TianshiStagePanel;

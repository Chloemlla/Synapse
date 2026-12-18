import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import type { IconType } from 'react-icons';
import { FaArrowRight, FaLightbulb, FaMoon, FaPaperPlane, FaSun, FaSyncAlt } from 'react-icons/fa';
import { cn } from '../../utils/cn';
import { getBackendErrorMessage } from '../../utils/backendError';
import { InfoBadge, studioFieldClassName, studioPrimaryButtonClassName, studioSecondaryButtonClassName } from '../studioTheme';
import { StudioErrorNote, StudioLoadingState } from '../studioFeedback';
import { tianshiApi, type TianshiExplainResult, type TianshiRemedy } from '../../api/tianshi';
import { MoonPhasePanel } from './MoonPhasePanel';
import { TidePanel } from './TidePanel';
import { SolarRing } from './SolarRing';
import { ShichenClock } from './ShichenClock';
import { LunarCalendarPanel } from './LunarCalendarPanel';
import { Gnomon } from './Gnomon';
import { Dipper } from './Dipper';
import { TianshiChapter, TianshiRule, tianshiPaperClassName, tianshiSerifFont } from './theme';

export interface TianshiRemedyProps {
  cardId: string;
  date: string;
  misconceptionId?: string;
  onClose: () => void;
}

/**
 * 补救面板：知识卡 + 参数化动画 + 追问入口。
 *
 * 动画只读后端给的参数（`animation.params`），前端不做任何天文计算——
 * 这样「动画是算出来的」这件事可以在答辩现场用改日期验证。
 */
export function TianshiRemedy({ cardId, date, misconceptionId, onClose }: TianshiRemedyProps) {
  const [localDate, setLocalDate] = useState(date);
  const [remedy, setRemedy] = useState<TianshiRemedy | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [askError, setAskError] = useState<string | null>(null);

  // 理解回填：用自己的话解释，模型只判定不讲解。
  const [explainText, setExplainText] = useState('');
  const [explaining, setExplaining] = useState(false);
  const [explainResult, setExplainResult] = useState<TianshiExplainResult | null>(null);
  const [explainError, setExplainError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = await tianshiApi.getRemedy(cardId, { date: localDate, misconception: misconceptionId });
      setRemedy(payload);
      setAnswer(null);
      setAskError(null);
      setExplainText('');
      setExplainResult(null);
      setExplainError(null);
    } catch (err) {
      setError(getBackendErrorMessage(err, '知识卡加载失败'));
    } finally {
      setLoading(false);
    }
  }, [cardId, localDate, misconceptionId]);

  useEffect(() => {
    void load();
  }, [load]);

  // 知识卡面板里的动画也能拖：节流后再取一次，避免拖动时连续打接口。
  const scrubTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrubDate = useCallback((nextDate: string) => {
    if (scrubTimer.current) clearTimeout(scrubTimer.current);
    scrubTimer.current = setTimeout(() => setLocalDate(nextDate), 110);
  }, []);

  useEffect(
    () => () => {
      if (scrubTimer.current) clearTimeout(scrubTimer.current);
    },
    [],
  );

  const submitQuestion = useCallback(async () => {
    if (!remedy || !question.trim()) return;
    setAsking(true);
    setAskError(null);
    try {
      const result = await tianshiApi.ask({
        cardId: remedy.card.id,
        question: question.trim(),
        date: localDate,
        misconception: misconceptionId,
      });
      setAnswer(result.answer);
      setQuestion('');
    } catch (err) {
      setAskError(getBackendErrorMessage(err, 'AI 讲解暂时不可用，请稍后再试'));
    } finally {
      setAsking(false);
    }
  }, [remedy, question, localDate, misconceptionId]);

  const submitExplanation = useCallback(async () => {
    if (!remedy || explainText.trim().length < 8) return;
    setExplaining(true);
    setExplainError(null);
    setExplainResult(null);
    try {
      const result = await tianshiApi.explain({
        cardId: remedy.card.id,
        text: explainText.trim(),
        date,
        misconception: misconceptionId,
      });
      setExplainResult(result);
    } catch (err) {
      setExplainError(getBackendErrorMessage(err, '暂时无法判定这段解释，可以先看动画。'));
    } finally {
      setExplaining(false);
    }
  }, [remedy, explainText, date, misconceptionId]);

  const libreChatHref = useMemo(() => {
    if (!remedy) return '/librechat';
    const text = `我在学「${remedy.card.title}」。${question.trim() || remedy.card.summary} 请用大白话再讲一遍。`;
    return `/librechat?ask=${encodeURIComponent(text.slice(0, 300))}`;
  }, [remedy, question]);

  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="mt-6 scroll-mt-24">
      <section className={cn(tianshiPaperClassName, 'p-4 sm:p-6')}>
        <span className="pointer-events-none absolute inset-x-6 top-0 h-px bg-rose-700/20" aria-hidden />
        <TianshiChapter
          index="补"
          title={remedy?.card.title || '补救知识卡'}
          description={remedy?.card.summary || '正在按当前日期计算动画参数…'}
          icon={FaLightbulb}
          action={
            <div className="flex flex-wrap gap-2">
              <button type="button" className={studioSecondaryButtonClassName} onClick={() => void load()} disabled={loading}>
                <FaSyncAlt className="h-3 w-3" />
                换今天重算
              </button>
              <button type="button" className={studioSecondaryButtonClassName} onClick={onClose}>
                收起
              </button>
            </div>
          }
        />

        {error && <StudioErrorNote className="mb-4">{error}</StudioErrorNote>}
        {loading && !remedy && <StudioLoadingState text="正在计算动画参数…" minHeightClassName="min-h-[220px]" />}

        {remedy && (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,280px)_minmax(0,1fr)]">
            <div
              data-tianshi-tour="remedy-animation"
              className="flex flex-col items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50/60 p-3 sm:p-4"
            >
              <div className="w-full overflow-hidden">
                {remedy.animation.kind === 'moon' && (
                  <MoonPhasePanel
                    phaseAngle={remedy.stage.moon.phaseAngle}
                    illumination={remedy.stage.moon.illumination}
                    phaseName={remedy.stage.moon.phaseName}
                    dateString={remedy.stage.dateString}
                    lunarMonth={remedy.stage.lunarMonth}
                    withHalo={false}
                    onScrubDate={scrubDate}
                    onScrubEnd={() => void load()}
                  />
                )}
                {remedy.animation.kind === 'tides' && (
                  <TidePanel
                    phaseAngle={remedy.stage.moon.phaseAngle}
                    points={remedy.stage.tides.points}
                    springNeap={remedy.stage.tides.springNeap}
                    springNeapLabel={remedy.stage.tides.springNeapLabel}
                    amplitude={remedy.stage.tides.amplitude}
                    dateString={remedy.stage.dateString}
                    onScrubDate={scrubDate}
                    onScrubEnd={() => void load()}
                  />
                )}
                {remedy.animation.kind === 'solar-ring' && (
                  <SolarRing
                    solarLongitude={remedy.stage.solarLongitude}
                    currentTermName={remedy.stage.solarTerms.find((term) => term.isCurrent)?.name}
                    nextTermName={remedy.stage.solarTerms.find((term) => term.isNext)?.name}
                    nextTermDate={remedy.stage.solarTerms.find((term) => term.isNext)?.dateString}
                    terms={remedy.stage.solarTerms}
                    dateString={remedy.stage.dateString}
                    onScrubDate={scrubDate}
                    onScrubEnd={() => void load()}
                    size={280}
                  />
                )}
                {remedy.animation.kind === 'shichen' && (
                  <ShichenClock
                    hour={remedy.stage.shichen.hour}
                    currentIndex={remedy.stage.shichen.currentIndex}
                    items={remedy.stage.shichen.items}
                    watches={remedy.stage.shichen.watches}
                    dayGanzhi={remedy.stage.shichen.dayGanzhi}
                    dateString={remedy.stage.dateString}
                    onScrubDate={scrubDate}
                    onScrubEnd={() => void load()}
                    size={280}
                  />
                )}
                {remedy.animation.kind === 'lunar' && (
                  <LunarCalendarPanel
                    lunarMonth={remedy.stage.lunarMonth}
                    lunarYearLabel={`${remedy.almanac.lunar.displayName.split('年')[0]}年`}
                    yearGanzhi={remedy.almanac.lunar.yearGanzhi}
                    zodiac={remedy.almanac.lunar.zodiac}
                    isLeapYear={remedy.stage.lunarYear.isLeapYear}
                    dateString={remedy.stage.dateString}
                    onScrubDate={scrubDate}
                    onScrubEnd={() => void load()}
                  />
                )}
                {remedy.animation.kind === 'gnomon' && (
                  <Gnomon
                    noonShadowRatio={remedy.stage.gnomon.ratio}
                    winterSolsticeDate={remedy.stage.gnomon.winterSolsticeDate}
                    summerSolsticeDate={remedy.stage.gnomon.summerSolsticeDate}
                    solarLongitude={remedy.stage.solarLongitude}
                    dateString={remedy.stage.dateString}
                    onScrubDayRatio={(ratio) => {
                      const year = Number(remedy.stage.dateString.slice(0, 4));
                      const day = Math.min(365, Math.max(1, Math.round(ratio * 365 + 1)));
                      const date = new Date(Date.UTC(year, 0, day));
                      scrubDate(date.toISOString().slice(0, 10));
                    }}
                    onScrubEnd={() => void load()}
                    size={250}
                  />
                )}
                {remedy.animation.kind === 'dipper' && (
                  <Dipper
                    seasonAngle={remedy.stage.dipper.seasonAngle}
                    seasonLabel={remedy.stage.dipper.seasonLabel}
                    season={remedy.stage.dipper.season}
                    dateString={remedy.stage.dateString}
                    onScrubAngle={(angle) => {
                      const year = Number(remedy.stage.dateString.slice(0, 4));
                      const day = Math.min(365, Math.max(1, Math.round((angle / 360) * 365 + 79)));
                      const date = new Date(Date.UTC(year, 0, day));
                      scrubDate(date.toISOString().slice(0, 10));
                    }}
                    onScrubEnd={() => void load()}
                    size={250}
                  />
                )}
              </div>
              <p className="text-center text-xs leading-5 text-slate-500">
                动画参数由天文历法内核按 {remedy.almanac.dateString} 现算，换日期会重放。
              </p>
            </div>

            <div className="min-w-0 space-y-5">
              {remedy.misconception && (
                <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <InfoBadge tone="amber">你命中的误解</InfoBadge>
                    <span className="text-[11px] tracking-[0.12em] text-amber-700">{remedy.misconception.id}</span>
                  </div>
                  <p className="mt-2 break-words text-[15px] font-semibold text-amber-900">{remedy.misconception.label}</p>
                  <p className="mt-1 break-words text-[13px] leading-7 text-amber-800">{remedy.misconception.correction}</p>
                </div>
              )}

              <p
                className="break-words text-[15px] leading-8 text-slate-700"
                style={{ fontFamily: tianshiSerifFont }}
              >
                {remedy.card.body}
              </p>
              <p className="break-words text-xs leading-5 text-slate-400">出处：{remedy.card.sources.join('；')}</p>

              <TianshiRule />

              <div data-tianshi-tour="remedy-ask" className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
                <p className="flex items-center gap-2 text-[15px] font-semibold text-slate-900">
                  <FaPaperPlane className="h-3.5 w-3.5 shrink-0 text-sky-600" />
                  还不懂？就着这条知识卡问
                </p>
                <p className="text-xs leading-6 text-slate-500">
                  讲解里的日期、月相、节气数值全部来自内核，模型只负责解释。需要更长的对话，可以转到 LibreChat。
                </p>

                <div className="flex flex-col gap-2.5 sm:flex-row">
                  <input
                    value={question}
                    onChange={(event) => setQuestion(event.target.value.slice(0, 300))}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && !event.nativeEvent.isComposing) void submitQuestion();
                    }}
                    maxLength={300}
                    placeholder="例如：为什么闰月没有中气？"
                    className={studioFieldClassName}
                  />
                  <button
                    type="button"
                    className={cn(studioPrimaryButtonClassName, 'min-h-11 shrink-0')}
                    onClick={() => void submitQuestion()}
                    disabled={asking || !question.trim()}
                  >
                    {asking ? '讲解中…' : '追问'}
                  </button>
                </div>

                {askError && <StudioErrorNote>{askError}</StudioErrorNote>}

                {answer && (
                  <div className="rounded-2xl bg-slate-50 px-4 py-3.5 text-sm leading-7 text-slate-700">
                    <p className="whitespace-pre-wrap break-words">{answer}</p>
                  </div>
                )}

                <a href={libreChatHref} className={cn(studioSecondaryButtonClassName, 'inline-flex')}>
                  <FaArrowRight className="h-3 w-3" />
                  转到 LibreChat 继续问
                </a>
              </div>

              <div data-tianshi-tour="remedy-explain" className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
                <p className="flex items-center gap-2 text-[15px] font-semibold text-slate-900">
                  <FaSyncAlt className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  用自己的话讲一遍
                </p>
                <p className="text-xs leading-6 text-slate-500">
                  检验自己是不是真懂：模型只判定你讲对了没有，不替你讲。判定需要登录并同意相关条款。
                </p>
                <div className="flex flex-col gap-2.5">
                  <textarea
                    value={explainText}
                    onChange={(event) => setExplainText(event.target.value.slice(0, 300))}
                    maxLength={300}
                    rows={3}
                    placeholder="例如：农历的月跟着月亮走，年跟着太阳走，差的几天用闰月补上……"
                    className={studioFieldClassName}
                  />
                  <button
                    type="button"
                    className={studioSecondaryButtonClassName}
                    onClick={() => void submitExplanation()}
                    disabled={explaining || explainText.trim().length < 8}
                  >
                    {explaining ? '判定中…' : '看看我讲对了没有'}
                  </button>
                </div>

                {explainError && <StudioErrorNote>{explainError}</StudioErrorNote>}

                {explainResult && (
                  <div className="space-y-2.5">
                    <InfoBadge tone={explainResult.verdict === 'understood' ? 'emerald' : explainResult.verdict === 'partial' ? 'amber' : 'rose'}>
                      {explainResult.verdict === 'understood'
                        ? '抓到了核心机制'
                        : explainResult.verdict === 'partial'
                          ? '讲对了一部分'
                          : '仍然带着那条误解'}
                    </InfoBadge>
                    <p className="text-sm leading-7 text-slate-700">{explainResult.note}</p>
                    {explainResult.missing.length > 0 && (
                      <div>
                        <p className="text-xs font-semibold text-slate-500">还没讲到的环节</p>
                        <ul className="mt-1.5 space-y-1.5">
                          {explainResult.missing.map((item) => (
                            <li key={item} className="flex gap-2 text-[13px] leading-6 text-slate-600">
                              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                              <span className="min-w-0 break-words">{item}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="grid gap-2.5 sm:grid-cols-3">
                <MiniStat icon={FaSun} label="节气" value={remedy.animation.params.currentTermName} />
                <MiniStat icon={FaMoon} label="农历" value={remedy.almanac.lunar.displayName} />
                <MiniStat icon={FaLightbulb} label="干支" value={`${remedy.animation.params.dayGanzhi}日`} />
              </div>
            </div>
          </div>
        )}
      </section>
    </motion.div>
  );
}

function MiniStat({ icon: Icon, label, value }: { icon: IconType; label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white px-3.5 py-3">
      <p className="flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.14em] text-slate-500">
        <Icon className="h-3 w-3 shrink-0" />
        {label}
      </p>
      <p className="mt-1.5 break-words text-[13px] text-slate-700" style={{ fontFamily: tianshiSerifFont }}>
        {value}
      </p>
    </div>
  );
}

/**
 * 太阳黄经 270° = 冬至（影最长，比值大），90° = 夏至（影最短）。
 * 这里只把黄经映射成一个用于绘图的示意比值，不承担任何天文结论。
 */
function shadowRatioFromSunLongitude(solarLongitude: number): number {
  const normalized = ((solarLongitude % 360) + 360) % 360;
  const distanceFromSummer = Math.min(Math.abs(normalized - 90), 360 - Math.abs(normalized - 90));
  const t = Math.min(distanceFromSummer / 180, 1);
  // 0.45（夏至）→ 2.4（冬至）
  return 0.45 + t * 1.95;
}

/** 斗柄朝向：春分（0°）对应“东”，按黄经落到的象限命名季节。 */
function seasonNameFromSolarLongitude(solarLongitude: number): string {
  const normalized = ((solarLongitude % 360) + 360) % 360;
  if (normalized < 90) return '春季（斗柄指东）';
  if (normalized < 180) return '夏季（斗柄指南）';
  if (normalized < 270) return '秋季（斗柄指西）';
  return '冬季（斗柄指北）';
}

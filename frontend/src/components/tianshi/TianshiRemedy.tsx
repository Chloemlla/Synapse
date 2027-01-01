import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import type { IconType } from 'react-icons';
import {
  FaArrowRight,
  FaChevronDown,
  FaChevronLeft,
  FaChevronRight,
  FaLightbulb,
  FaMoon,
  FaPaperPlane,
  FaSun,
  FaSyncAlt,
} from 'react-icons/fa';
import { cn } from '../../utils/cn';
import { getBackendErrorMessage } from '../../utils/backendError';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { InfoBadge, studioFieldClassName, studioPrimaryButtonClassName, studioSecondaryButtonClassName } from '../studioTheme';
import { StudioErrorNote, StudioLoadingState } from '../studioFeedback';
import { tianshiApi, type TianshiExplainResult, type TianshiRemedy } from '../../api/tianshi';
import { addDays } from './scrub';
import { MoonPhasePanel } from './MoonPhasePanel';
import { TidePanel } from './TidePanel';
import { SolarRing } from './SolarRing';
import { ShichenClock } from './ShichenClock';
import { LunarCalendarPanel } from './LunarCalendarPanel';
import { Gnomon } from './Gnomon';
import { Dipper } from './Dipper';
import {
  TianshiChapter,
  TianshiRule,
  tianshiChipClassName,
  tianshiChipIdleClassName,
  tianshiPaperClassName,
  tianshiSerifFont,
} from './theme';

const QUICK_QUESTIONS = [
  '用大白话再讲一遍',
  '最容易混淆的地方是什么？',
  '和今天的节气有什么关系？',
];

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
  const reduced = useReducedMotion();
  const [localDate, setLocalDate] = useState(date);
  const [remedy, setRemedy] = useState<TianshiRemedy | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTool, setActiveTool] = useState<'ask' | 'explain'>('ask');

  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [askError, setAskError] = useState<string | null>(null);

  // 理解回填：用自己的话解释，模型只判定不讲解。
  const [explainText, setExplainText] = useState('');
  const [explaining, setExplaining] = useState(false);
  const [explainResult, setExplainResult] = useState<TianshiExplainResult | null>(null);
  const [explainError, setExplainError] = useState<string | null>(null);

  // 外部日期变化时同步补救面板内部日期，避免停留在旧日期。
  useEffect(() => {
    setLocalDate(date);
  }, [date]);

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
        date: localDate,
        misconception: misconceptionId,
      });
      setExplainResult(result);
    } catch (err) {
      setExplainError(getBackendErrorMessage(err, '暂时无法判定这段解释，可以先看动画。'));
    } finally {
      setExplaining(false);
    }
  }, [remedy, explainText, localDate, misconceptionId]);

  const libreChatHref = useMemo(() => {
    if (!remedy) return '/librechat';
    const text = `我在学「${remedy.card.title}」。${question.trim() || remedy.card.summary} 请用大白话再讲一遍。`;
    return `/librechat?ask=${encodeURIComponent(text.slice(0, 300))}`;
  }, [remedy, question]);

  const explainLen = explainText.trim().length;

  return (
    <motion.div
      initial={reduced ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduced ? 0 : 0.25 }}
      className="mt-6 scroll-mt-24"
    >
      <section className={cn(tianshiPaperClassName, 'p-4 sm:p-6')}>
        <span className="pointer-events-none absolute inset-x-6 top-0 h-px bg-rose-700/20" aria-hidden />
        <TianshiChapter
          index="补"
          title={remedy?.card.title || '补救知识卡'}
          description={remedy?.card.summary || '正在按当前日期计算动画参数…'}
          icon={FaLightbulb}
          action={
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1 rounded-2xl border border-slate-200 bg-slate-50/80 p-1">
                <button
                  type="button"
                  onClick={() => setLocalDate((prev) => addDays(prev, -1))}
                  aria-label="前一日"
                  title="前一日"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-2xl text-slate-600 transition hover:bg-white hover:text-slate-900"
                >
                  <FaChevronLeft className="h-3 w-3 shrink-0" aria-hidden />
                </button>
                <span className="px-2 text-xs font-semibold text-slate-700 tabular-nums">{localDate}</span>
                <button
                  type="button"
                  onClick={() => setLocalDate((prev) => addDays(prev, 1))}
                  aria-label="后一日"
                  title="后一日"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-2xl text-slate-600 transition hover:bg-white hover:text-slate-900"
                >
                  <FaChevronRight className="h-3 w-3 shrink-0" aria-hidden />
                </button>
              </div>
              <button
                type="button"
                className={studioSecondaryButtonClassName}
                onClick={() => setLocalDate(date)}
                disabled={localDate === date || loading}
              >
                回到原日期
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
              {loading && (
                <div className="flex w-full items-center justify-center gap-2 rounded-full border border-rose-200 bg-rose-50/90 px-3 py-1 text-[11px] font-medium text-rose-700">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-rose-600 animate-pulse motion-reduce:animate-none" aria-hidden />
                  正在重算…
                </div>
              )}
              <div className={cn('w-full overflow-hidden transition-opacity', loading && 'opacity-70')}>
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
                      const targetDate = new Date(Date.UTC(year, 0, day));
                      scrubDate(targetDate.toISOString().slice(0, 10));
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
                      const targetDate = new Date(Date.UTC(year, 0, day));
                      scrubDate(targetDate.toISOString().slice(0, 10));
                    }}
                    onScrubEnd={() => void load()}
                    size={250}
                  />
                )}
              </div>
              <p className="text-center text-xs leading-5 text-slate-500 tabular-nums">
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

              <div
                className="inline-flex w-full gap-1 rounded-2xl border border-slate-200 bg-slate-50/80 p-1 sm:w-auto"
                role="tablist"
                aria-label="补救互动工具"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTool === 'ask'}
                  onClick={() => setActiveTool('ask')}
                  className={cn(
                    'inline-flex flex-1 items-center justify-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold transition sm:flex-initial',
                    activeTool === 'ask'
                      ? 'bg-slate-900 text-white shadow-sm'
                      : 'text-slate-600 hover:bg-white hover:text-slate-900',
                  )}
                >
                  <FaPaperPlane className="h-3 w-3 shrink-0" aria-hidden />
                  AI 追问
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTool === 'explain'}
                  onClick={() => setActiveTool('explain')}
                  className={cn(
                    'inline-flex flex-1 items-center justify-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold transition sm:flex-initial',
                    activeTool === 'explain'
                      ? 'bg-slate-900 text-white shadow-sm'
                      : 'text-slate-600 hover:bg-white hover:text-slate-900',
                  )}
                >
                  <FaSyncAlt className="h-3 w-3 shrink-0" aria-hidden />
                  用自己的话讲一遍
                </button>
              </div>

              {/* 两个锚点始终挂载并保留可见标题栏，确保新手引导（TianshiTour）能始终定位到它们。 */}
              <div className="space-y-3">
                <div
                  data-tianshi-tour="remedy-ask"
                  className={cn(
                    'rounded-2xl border bg-white transition',
                    activeTool === 'ask' ? 'border-slate-300 shadow-sm' : 'border-slate-200 hover:border-slate-300',
                  )}
                >
                  <button
                    type="button"
                    aria-expanded={activeTool === 'ask'}
                    onClick={() => setActiveTool('ask')}
                    className="flex w-full items-center justify-between gap-3 p-4 text-left"
                  >
                    <span className="min-w-0">
                      <span className="flex items-center gap-2 text-[15px] font-semibold text-slate-900">
                        <FaPaperPlane className="h-3.5 w-3.5 shrink-0 text-sky-600" aria-hidden />
                        还不懂？就着这条知识卡问
                      </span>
                      <span className="mt-1 block text-xs leading-5 text-slate-500">
                        讲解里的日期、月相、节气数值全部来自内核，模型只负责解释。
                      </span>
                    </span>
                    <FaChevronDown
                      className={cn(
                        'h-3 w-3 shrink-0 text-slate-400 transition-transform duration-200',
                        activeTool === 'ask' && 'rotate-180',
                      )}
                      aria-hidden
                    />
                  </button>

                  {activeTool === 'ask' && (
                    <div className="space-y-3 border-t border-slate-100 px-4 pb-4 pt-3 sm:px-5 sm:pb-5">
                      <div className="flex flex-wrap gap-2">
                        {QUICK_QUESTIONS.map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setQuestion(preset)}
                            className={cn(tianshiChipClassName, tianshiChipIdleClassName, 'min-h-8 px-3 py-1 text-xs')}
                          >
                            {preset}
                          </button>
                        ))}
                      </div>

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
                        <FaArrowRight className="h-3 w-3 shrink-0" />
                        转到 LibreChat 继续问
                      </a>
                    </div>
                  )}
                </div>

                <div
                  data-tianshi-tour="remedy-explain"
                  className={cn(
                    'rounded-2xl border bg-white transition',
                    activeTool === 'explain' ? 'border-slate-300 shadow-sm' : 'border-slate-200 hover:border-slate-300',
                  )}
                >
                  <button
                    type="button"
                    aria-expanded={activeTool === 'explain'}
                    onClick={() => setActiveTool('explain')}
                    className="flex w-full items-center justify-between gap-3 p-4 text-left"
                  >
                    <span className="min-w-0">
                      <span className="flex items-center gap-2 text-[15px] font-semibold text-slate-900">
                        <FaSyncAlt className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden />
                        用自己的话讲一遍
                      </span>
                      <span className="mt-1 block text-xs leading-5 text-slate-500">
                        检验自己是不是真懂：模型只判定你讲对了没有，不替你讲。判定需要登录并同意相关条款。
                      </span>
                    </span>
                    <FaChevronDown
                      className={cn(
                        'h-3 w-3 shrink-0 text-slate-400 transition-transform duration-200',
                        activeTool === 'explain' && 'rotate-180',
                      )}
                      aria-hidden
                    />
                  </button>

                  {activeTool === 'explain' && (
                    <div className="space-y-3 border-t border-slate-100 px-4 pb-4 pt-3 sm:px-5 sm:pb-5">
                      <div className="flex flex-col gap-2.5">
                        <textarea
                          value={explainText}
                          onChange={(event) => setExplainText(event.target.value.slice(0, 300))}
                          maxLength={300}
                          rows={3}
                          placeholder="例如：农历的月跟着月亮走，年跟着太阳走，差的几天用闰月补上……"
                          className={studioFieldClassName}
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="text-slate-500 tabular-nums">当前 {explainLen} / 300 字</span>
                          {explainLen < 8 ? (
                            <span className="font-medium text-amber-700 tabular-nums">还差 {8 - explainLen} 字</span>
                          ) : (
                            <span className="font-medium text-emerald-700">可以判定</span>
                          )}
                        </div>
                        <button
                          type="button"
                          className={studioSecondaryButtonClassName}
                          onClick={() => void submitExplanation()}
                          disabled={explaining || explainLen < 8}
                        >
                          {explaining ? '判定中…' : '看看我讲对了没有'}
                        </button>
                      </div>

                      {explainError && <StudioErrorNote>{explainError}</StudioErrorNote>}

                      {explainResult && (
                        <div className="space-y-2.5">
                          <InfoBadge
                            tone={
                              explainResult.verdict === 'understood'
                                ? 'emerald'
                                : explainResult.verdict === 'partial'
                                  ? 'amber'
                                  : 'rose'
                            }
                          >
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
                  )}
                </div>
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

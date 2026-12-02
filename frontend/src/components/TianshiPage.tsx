import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  FaCalendarAlt,
  FaCheckCircle,
  FaChevronLeft,
  FaChevronRight,
  FaCompass,
  FaLightbulb,
  FaMoon,
  FaPlay,
  FaRedo,
  FaStar,
  FaTimesCircle,
} from 'react-icons/fa';
import { cn } from '../utils/cn';
import { getBackendErrorMessage } from '../utils/backendError';
import {
  InfoBadge,
  InfoMetricCard,
  InfoPanel,
  InfoQueryHero,
  InfoQueryShell,
  InfoSectionTitle,
  studioFieldClassName,
  studioPrimaryButtonClassName,
  studioSecondaryButtonClassName,
  studioTileClassName,
} from './studioTheme';
import { StudioErrorNote, StudioLoadingState } from './studioFeedback';
import {
  tianshiApi,
  type PublicTianshiItem,
  type TianshiAlmanac,
  type TianshiKnowledgeCard,
  type TianshiReport,
} from '../api/tianshi';
import { MoonPhase } from './tianshi/MoonPhase';
import { SolarRing } from './tianshi/SolarRing';

type QuizPhase = 'idle' | 'quiz' | 'report';

const DOMAIN_TONE: Record<string, 'slate' | 'sky' | 'emerald' | 'amber' | 'rose'> = {
  D1: 'sky',
  D2: 'emerald',
  D3: 'slate',
  D4: 'amber',
  D5: 'rose',
};

export const TianshiPage: React.FC = () => {
  const [almanac, setAlmanac] = useState<TianshiAlmanac | null>(null);
  const [almanacDate, setAlmanacDate] = useState('');
  const [almanacLoading, setAlmanacLoading] = useState(true);
  const [almanacError, setAlmanacError] = useState<string | null>(null);

  const [phase, setPhase] = useState<QuizPhase>('idle');
  const [items, setItems] = useState<PublicTianshiItem[]>([]);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [report, setReport] = useState<TianshiReport | null>(null);
  const [quizLoading, setQuizLoading] = useState(false);
  const [quizError, setQuizError] = useState<string | null>(null);

  const [activeCard, setActiveCard] = useState<TianshiKnowledgeCard | null>(null);
  const [cardLoading, setCardLoading] = useState(false);

  const loadAlmanac = useCallback(async (date?: string) => {
    setAlmanacLoading(true);
    setAlmanacError(null);
    try {
      const result = await tianshiApi.getAlmanac(date);
      setAlmanac(result);
      setAlmanacDate(result.dateString);
    } catch (error) {
      setAlmanacError(getBackendErrorMessage(error, '无法读取这一天的天象'));
    } finally {
      setAlmanacLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAlmanac();
  }, [loadAlmanac]);

  const startQuiz = useCallback(async () => {
    setQuizLoading(true);
    setQuizError(null);
    try {
      const session = await tianshiApi.getSession();
      setItems(session.items);
      setAnswers({});
      setIndex(0);
      setReport(null);
      setActiveCard(null);
      setPhase('quiz');
    } catch (error) {
      setQuizError(getBackendErrorMessage(error, '组卷失败，请稍后再试'));
    } finally {
      setQuizLoading(false);
    }
  }, []);

  const currentItem = items[index];
  const currentAnswer = currentItem ? answers[currentItem.id] : undefined;
  const answeredCount = Object.keys(answers).length;

  const selectOption = useCallback(
    (itemId: string, optionId: string) => {
      setAnswers((previous) => ({ ...previous, [itemId]: optionId }));
    },
    [],
  );

  const submitQuiz = useCallback(async () => {
    setQuizLoading(true);
    setQuizError(null);
    try {
      const payload = items
        .filter((item) => answers[item.id])
        .map((item) => ({ itemId: item.id, optionId: answers[item.id] }));
      const result = await tianshiApi.submitAnswers(payload);
      setReport(result);
      setPhase('report');
      if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (error) {
      setQuizError(getBackendErrorMessage(error, '提交失败，请稍后再试'));
    } finally {
      setQuizLoading(false);
    }
  }, [answers, items]);

  const nextQuestion = useCallback(() => {
    if (index < items.length - 1) {
      setIndex(index + 1);
      return;
    }
    void submitQuiz();
  }, [index, items.length, submitQuiz]);

  const openCard = useCallback(async (cardId: string) => {
    setCardLoading(true);
    try {
      const card = await tianshiApi.getCard(cardId);
      setActiveCard(card);
    } catch (error) {
      setQuizError(getBackendErrorMessage(error, '知识卡加载失败'));
    } finally {
      setCardLoading(false);
    }
  }, []);

  const resetQuiz = useCallback(() => {
    setPhase('idle');
    setItems([]);
    setIndex(0);
    setAnswers({});
    setReport(null);
    setActiveCard(null);
    setQuizError(null);
  }, []);

  const progress = items.length ? Math.round((answeredCount / items.length) * 100) : 0;
  const confirmedCount = useMemo(
    () => report?.misconceptions.filter((finding) => finding.status === 'confirmed').length ?? 0,
    [report],
  );
  const suspectedCount = useMemo(
    () => report?.misconceptions.filter((finding) => finding.status === 'suspected').length ?? 0,
    [report],
  );

  return (
    <InfoQueryShell maxWidthClassName="max-w-6xl">
      <InfoQueryHero
        eyebrow="天时 · 中国传统时间认知"
        title="你以为你懂二十四节气？"
        description="20 道题不是打分，是诊断：每答错一题，系统会告诉你错在脑子里哪一条误解，并给出一条能看动画、能追问的补救路径。所有天象都由天文历法内核现算，不查表。"
        icon={FaMoon}
        tone="sky"
        meta={
          <>
            <InfoBadge tone="sky">20 题 · 约 5 分钟</InfoBadge>
            <InfoBadge tone="slate">免登录</InfoBadge>
            <InfoBadge tone="emerald">内核实时计算</InfoBadge>
          </>
        }
        actions={
          phase === 'idle' ? (
            <button type="button" className={studioPrimaryButtonClassName} onClick={() => void startQuiz()} disabled={quizLoading}>
              <FaPlay className="h-3.5 w-3.5" />
              {quizLoading ? '正在组卷…' : '开始诊断'}
            </button>
          ) : (
            <button type="button" className={studioSecondaryButtonClassName} onClick={resetQuiz}>
              <FaRedo className="h-3.5 w-3.5" />
              重新开始
            </button>
          )
        }
      />

      <div className="mt-8 grid gap-6 lg:grid-cols-[1.05fr_0.95fr]">
        {/* ————— 今日天象 / 任意日期 ————— */}
        <InfoPanel>
          <InfoSectionTitle
            title="任意一天的天象"
            description="换一个日期，月相、节气、农历、干支全部重算。可以试试你的生日，或者苏轼写《赤壁赋》的那一年。"
            icon={FaCalendarAlt}
            tone="sky"
          />

          <div className="flex flex-wrap items-end gap-3">
            <label className="flex min-w-0 flex-1 flex-col gap-1.5">
              <span className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">日期</span>
              <input
                type="date"
                min="1900-01-01"
                max="2100-12-31"
                value={almanacDate}
                onChange={(event) => setAlmanacDate(event.target.value)}
                className={studioFieldClassName}
              />
            </label>
            <button
              type="button"
              className={studioPrimaryButtonClassName}
              onClick={() => void loadAlmanac(almanacDate || undefined)}
              disabled={almanacLoading}
            >
              查看这天
            </button>
          </div>

          {almanacError && <StudioErrorNote className="mt-4">{almanacError}</StudioErrorNote>}

          {almanacLoading && !almanac && (
            <div className="mt-6">
              <StudioLoadingState text="正在计算天象…" minHeightClassName="min-h-[160px]" />
            </div>
          )}

          {almanac && (
            <div className="mt-6 grid items-start gap-6 sm:grid-cols-[minmax(0,220px)_minmax(0,1fr)]">
              <MoonPhase
                phaseAngle={almanac.moon.phaseAngle}
                illumination={almanac.moon.illumination}
                label={almanac.moon.phaseName}
                size={200}
              />
              <div className="space-y-3">
                <div className={cn(studioTileClassName, 'p-4')}>
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">农历</p>
                  <p className="mt-1 break-words text-xl font-semibold text-slate-950">{almanac.lunar.displayName}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    {almanac.lunar.yearGanzhi}年 · 属{almanac.lunar.zodiac}
                  </p>
                </div>
                <div className={cn(studioTileClassName, 'p-4')}>
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">节气</p>
                  <p className="mt-1 break-words text-sm text-slate-900">
                    当前：{almanac.solarTerm.current.term.name}（{almanac.solarTerm.current.dateString}{' '}
                    {almanac.solarTerm.current.timeString}）
                  </p>
                  <p className="mt-1 break-words text-xs text-slate-500">
                    下一个：{almanac.solarTerm.next.term.name} · {almanac.solarTerm.next.dateString}
                  </p>
                </div>
                <div className={cn(studioTileClassName, 'p-4')}>
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">干支与时辰</p>
                  <p className="mt-1 text-sm text-slate-900">
                    {almanac.ganzhi.day}日 · {almanac.ganzhi.shichen}（{almanac.ganzhi.shichenRange}）·{' '}
                    {almanac.ganzhi.watch}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    下次朔 {almanac.moon.nextNewMoon.dateString} · 下次望 {almanac.moon.nextFullMoon.dateString}
                  </p>
                </div>
              </div>
            </div>
          )}

          {almanac && (
            <div className="mt-6 flex justify-center rounded-2xl border border-slate-200 bg-slate-50/60 p-4">
              <SolarRing
                solarLongitude={almanac.solarLongitude}
                currentTermName={`${almanac.solarTerm.current.term.name} · 太阳黄经 ${almanac.solarLongitude.toFixed(1)}°`}
                size={200}
              />
            </div>
          )}
        </InfoPanel>

        {/* ————— 测评 ————— */}
        <InfoPanel>
          <InfoSectionTitle
            title={phase === 'report' ? '诊断报告' : '误概念诊断'}
            description={
              phase === 'report'
                ? '不是分数，是「错在哪一条」。同一误解被两个题面都命中才记为确认，只命中一次记为疑似。'
                : '每题只有一个正确项，三个干扰项各对应一条真实误解。选错不等于笨，只说明那一条需要补。'
            }
            icon={phase === 'report' ? FaCompass : FaLightbulb}
            tone={phase === 'report' ? 'amber' : 'emerald'}
            action={
              phase === 'quiz' ? (
                <span className="text-xs font-semibold text-slate-500">
                  {answeredCount} / {items.length}
                </span>
              ) : undefined
            }
          />

          {quizError && <StudioErrorNote className="mb-4">{quizError}</StudioErrorNote>}

          <AnimatePresence mode="wait">
            {phase === 'idle' && (
              <motion.div
                key="idle"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="space-y-4"
              >
                <div className={cn(studioTileClassName, 'p-5')}>
                  <p className="text-sm leading-7 text-slate-700">
                    共 20 题，覆盖历法、节气、月相、时辰、观象五个知识域。作答时不会立刻告诉你对错，交卷后统一诊断，
                    避免「边做边学」干扰真实认知的测量。
                  </p>
                </div>
                <ul className="space-y-2 text-sm text-slate-600">
                  <li className="flex gap-2">
                    <FaCheckCircle className="mt-1 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    答错会定位到具体误解，而不是只给一个红叉。
                  </li>
                  <li className="flex gap-2">
                    <FaCheckCircle className="mt-1 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    报告按影响面排序，直接给「先补这三条」。
                  </li>
                  <li className="flex gap-2">
                    <FaCheckCircle className="mt-1 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    不收集姓名、学校等身份信息，刷新即重来。
                  </li>
                </ul>
                <button
                  type="button"
                  className={studioPrimaryButtonClassName}
                  onClick={() => void startQuiz()}
                  disabled={quizLoading}
                >
                  <FaPlay className="h-3.5 w-3.5" />
                  {quizLoading ? '正在组卷…' : '开始 20 题诊断'}
                </button>
              </motion.div>
            )}

            {phase === 'quiz' && currentItem && (
              <motion.div
                key={`question-${currentItem.id}`}
                initial={{ opacity: 0, x: 12 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -12 }}
                className="space-y-5"
              >
                <div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-slate-900 transition-all"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <InfoBadge tone={DOMAIN_TONE[currentItem.domain] || 'slate'}>
                      {domainLabel(currentItem.domain)}
                    </InfoBadge>
                    <span className="text-xs text-slate-500">
                      第 {index + 1} / {items.length} 题
                    </span>
                  </div>
                </div>

                <h4 className="break-words text-lg font-semibold leading-8 text-slate-900">{currentItem.stem}</h4>

                <div className="space-y-2.5">
                  {currentItem.options.map((option) => {
                    const selected = currentAnswer === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => selectOption(currentItem.id, option.id)}
                        className={cn(
                          'flex w-full items-start gap-3 rounded-2xl border px-4 py-3 text-left text-sm transition',
                          selected
                            ? 'border-slate-900 bg-slate-900 text-white'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400 hover:bg-slate-50',
                        )}
                      >
                        <span
                          className={cn(
                            'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-semibold',
                            selected ? 'border-white/60 text-white' : 'border-slate-300 text-slate-500',
                          )}
                        >
                          {option.id}
                        </span>
                        <span className="min-w-0 break-words leading-6">{option.text}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    className={studioSecondaryButtonClassName}
                    onClick={() => setIndex(Math.max(0, index - 1))}
                    disabled={index === 0 || quizLoading}
                  >
                    <FaChevronLeft className="h-3 w-3" />
                    上一题
                  </button>
                  <button
                    type="button"
                    className={studioPrimaryButtonClassName}
                    onClick={nextQuestion}
                    disabled={!currentAnswer || quizLoading}
                  >
                    {index === items.length - 1
                      ? quizLoading
                        ? '正在诊断…'
                        : '提交诊断'
                      : '下一题'}
                    {index === items.length - 1 ? <FaCompass className="h-3.5 w-3.5" /> : <FaChevronRight className="h-3 w-3" />}
                  </button>
                </div>
              </motion.div>
            )}

            {phase === 'report' && report && (
              <motion.div
                key="report"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="space-y-5"
              >
                <div className="grid gap-3 sm:grid-cols-3">
                  <InfoMetricCard
                    label="正确率"
                    value={`${Math.round(report.accuracy * 100)}%`}
                    detail={`${report.correct} / ${report.total} 题`}
                    icon={FaStar}
                    tone="sky"
                  />
                  <InfoMetricCard
                    label="确认误解"
                    value={confirmedCount}
                    detail="两个题面都命中"
                    icon={FaTimesCircle}
                    tone="rose"
                  />
                  <InfoMetricCard
                    label="疑似误解"
                    value={suspectedCount}
                    detail="只命中一次"
                    icon={FaLightbulb}
                    tone="amber"
                  />
                </div>

                <div className={cn(studioTileClassName, 'space-y-3 p-4')}>
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">分域表现</p>
                  {report.byDomain.map((domain) => {
                    const ratio = domain.total ? domain.correct / domain.total : 0;
                    return (
                      <div key={domain.domain} className="space-y-1">
                        <div className="flex items-center justify-between text-xs text-slate-600">
                          <span>{domain.label}</span>
                          <span>
                            {domain.correct} / {domain.total}
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                          <div className="h-full rounded-full bg-sky-500" style={{ width: `${ratio * 100}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="space-y-2.5">
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">误概念画像</p>
                  {report.misconceptions.length === 0 && (
                    <div className={cn(studioTileClassName, 'p-4 text-sm text-slate-600')}>
                      这一轮没有命中已登记的误概念。可以再做一遍，或者直接看下面的逐题解析。
                    </div>
                  )}
                  {report.misconceptions.map((finding) => (
                    <div key={finding.id} className={cn(studioTileClassName, 'p-4')}>
                      <div className="flex flex-wrap items-center gap-2">
                        <InfoBadge tone={finding.status === 'confirmed' ? 'rose' : 'amber'}>
                          {finding.status === 'confirmed' ? '确认' : '疑似'}
                        </InfoBadge>
                        <span className="text-xs text-slate-500">{finding.id}</span>
                      </div>
                      <p className="mt-2 break-words text-sm font-semibold text-slate-900">{finding.label}</p>
                      <p className="mt-1 break-words text-xs leading-6 text-slate-600">{finding.correction}</p>
                      <button
                        type="button"
                        className={cn(studioSecondaryButtonClassName, 'mt-3')}
                        onClick={() => void openCard(finding.knowledgeCardId)}
                        disabled={cardLoading}
                      >
                        <FaLightbulb className="h-3 w-3" />
                        去补这一条
                      </button>
                    </div>
                  ))}
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">逐题回顾</p>
                  {report.results.map((result) => (
                    <details key={result.itemId} className={cn(studioTileClassName, 'p-4')}>
                      <summary className="flex cursor-pointer list-none items-start gap-2 text-sm font-medium text-slate-800">
                        {result.correct ? (
                          <FaCheckCircle className="mt-1 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                        ) : (
                          <FaTimesCircle className="mt-1 h-3.5 w-3.5 shrink-0 text-rose-600" />
                        )}
                        <span className="min-w-0 break-words">{result.stem}</span>
                      </summary>
                      <p className="mt-3 break-words text-xs leading-6 text-slate-600">{result.explain}</p>
                      <p className="mt-2 break-words text-[11px] text-slate-400">出处：{result.sources.join('；')}</p>
                    </details>
                  ))}
                </div>

                <button type="button" className={studioPrimaryButtonClassName} onClick={resetQuiz}>
                  <FaRedo className="h-3.5 w-3.5" />
                  再测一次
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </InfoPanel>
      </div>

      {/* ————— 补救知识卡 ————— */}
      <AnimatePresence>
        {activeCard && (
          <motion.div
            key={activeCard.id}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            className="mt-6"
          >
            <InfoPanel>
              <InfoSectionTitle
                title={activeCard.title}
                description={activeCard.summary}
                icon={FaLightbulb}
                tone="emerald"
                action={
                  <button type="button" className={studioSecondaryButtonClassName} onClick={() => setActiveCard(null)}>
                    收起
                  </button>
                }
              />

              <div className="grid gap-6 lg:grid-cols-[minmax(0,240px)_minmax(0,1fr)]">
                <div className="flex items-start justify-center rounded-2xl border border-slate-200 bg-slate-50/60 p-4">
                  {activeCard.animation === 'moon' && almanac ? (
                    <MoonPhase
                      phaseAngle={almanac.moon.phaseAngle}
                      illumination={almanac.moon.illumination}
                      label={almanac.moon.phaseName}
                      size={200}
                    />
                  ) : almanac ? (
                    <SolarRing
                      solarLongitude={almanac.solarLongitude}
                      currentTermName={almanac.solarTerm.current.term.name}
                      size={200}
                    />
                  ) : (
                    <StudioLoadingState text="动画参数准备中…" minHeightClassName="min-h-[160px]" />
                  )}
                </div>

                <div className="space-y-3">
                  <p className="break-words text-sm leading-7 text-slate-700">{activeCard.body}</p>
                  <p className="break-words text-xs text-slate-500">出处：{activeCard.sources.join('；')}</p>
                  <p className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs leading-6 text-slate-500">
                    动画里的数值来自「任意一天的天象」面板当前选中的日期。换一个日期再打开知识卡，动画会按新的真实天象重放。
                  </p>
                </div>
              </div>
            </InfoPanel>
          </motion.div>
        )}
      </AnimatePresence>
    </InfoQueryShell>
  );
};

function domainLabel(domain: string): string {
  switch (domain) {
    case 'D1':
      return '历法之基';
    case 'D2':
      return '二十四节气';
    case 'D3':
      return '月相与潮汐';
    case 'D4':
      return '时辰与纪年';
    case 'D5':
      return '观象与生活';
    default:
      return domain;
  }
}

export default TianshiPage;

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  FaCalendarAlt,
  FaChevronLeft,
  FaChevronRight,
  FaCompass,
  FaLightbulb,
  FaMoon,
  FaPlay,
  FaRedo,
  FaSeedling,
} from 'react-icons/fa';
import { cn } from '../utils/cn';
import { getBackendErrorMessage } from '../utils/backendError';
import {
  InfoBadge,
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
  type TianshiReport,
  type TianshiSessionCreated,
  type TianshiStage,
} from '../api/tianshi';
import { TianshiStagePanel } from './tianshi/TianshiStagePanel';
import { TianshiReportView } from './tianshi/TianshiReportView';
import { TianshiRemedy } from './tianshi/TianshiRemedy';

const STORAGE_KEY = 'tianshi.session.v1';
const BATCH_SIZE = 10;

type Phase = 'idle' | 'quiz' | 'report';

interface StoredSession {
  sessionId: string;
  token: string;
  answers: Record<string, string>;
  index: number;
  submitted?: boolean;
}

const DOMAIN_LABEL: Record<string, string> = {
  D1: '历法之基',
  D2: '二十四节气',
  D3: '月相与潮汐',
  D4: '时辰与纪年',
  D5: '观象与生活',
};

const DOMAIN_TONE: Record<string, 'slate' | 'sky' | 'emerald' | 'amber' | 'rose'> = {
  D1: 'sky',
  D2: 'emerald',
  D3: 'slate',
  D4: 'amber',
  D5: 'rose',
};

function readStored(): StoredSession | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSession;
    if (!parsed?.sessionId || !parsed?.token) return null;
    return { ...parsed, answers: parsed.answers || {}, index: Number(parsed.index) || 0 };
  } catch {
    return null;
  }
}

function writeStored(value: StoredSession | null): void {
  try {
    if (!value) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // 隐私模式下 localStorage 可能不可用：本轮照常进行，只是不能续做。
  }
}

export const TianshiPage: React.FC = () => {
  // —— 天象面板 ——
  const [almanac, setAlmanac] = useState<TianshiAlmanac | null>(null);
  const [stage, setStage] = useState<TianshiStage | null>(null);
  const [almanacDate, setAlmanacDate] = useState('');
  const [almanacLoading, setAlmanacLoading] = useState(true);
  const [almanacError, setAlmanacError] = useState<string | null>(null);

  // —— 测评 ——
  const [phase, setPhase] = useState<Phase>('idle');
  const [session, setSession] = useState<TianshiSessionCreated | null>(null);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [report, setReport] = useState<TianshiReport | null>(null);
  const [mastery, setMastery] = useState<Record<string, { confirmed: number; suspected: number }> | null>(null);
  const [quizError, setQuizError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resumeHint, setResumeHint] = useState(false);

  // —— 补救 ——
  const [remedyTarget, setRemedyTarget] = useState<{ cardId: string; date: string; misconceptionId?: string } | null>(null);

  const loadAlmanac = useCallback(async (date?: string) => {
    setAlmanacLoading(true);
    setAlmanacError(null);
    try {
      const result = await tianshiApi.getStage(date);
      setAlmanac(result.almanac);
      setStage(result.stage);
      setAlmanacDate(result.almanac.dateString);
    } catch (error) {
      setAlmanacError(getBackendErrorMessage(error, '无法读取这一天的天象'));
    } finally {
      setAlmanacLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAlmanac();
  }, [loadAlmanac]);

  // 续做：本地有会话就恢复。未提交的回到答题位置；已提交的直接重放报告。
  // 凭证失效时静默清掉本地记录，不弹错误——用户看到「继续答题」比看到「凭证失效」有用。
  useEffect(() => {
    const stored = readStored();
    if (!stored) return;
    if (!Object.keys(stored.answers).length && !stored.submitted) {
      writeStored(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        if (stored.submitted) {
          const restored = await tianshiApi.getReport(stored.sessionId, stored.token);
          if (cancelled) return;
          setReport(restored);
          setPhase('report');
          return;
        }
        const view = await tianshiApi.getSession(stored.sessionId, stored.token);
        if (cancelled) return;
        if (view.submitted) {
          const restored = await tianshiApi.getReport(stored.sessionId, stored.token);
          if (cancelled) return;
          setReport(restored);
          setPhase('report');
          return;
        }
        setSession({
          sessionId: stored.sessionId,
          token: stored.token,
          total: view.total,
          domains: [],
          items: view.items,
        });
        setAnswers(stored.answers);
        setIndex(Math.min(stored.index, Math.max(0, view.total - 1)));
        setPhase('quiz');
        setResumeHint(true);
      } catch {
        writeStored(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const startQuiz = useCallback(async () => {
    setBusy(true);
    setQuizError(null);
    try {
      const created = await tianshiApi.createSession();
      setSession(created);
      setAnswers({});
      setIndex(0);
      setReport(null);
      setMastery(null);
      setRemedyTarget(null);
      setPhase('quiz');
      setResumeHint(false);
      writeStored({ sessionId: created.sessionId, token: created.token, answers: {}, index: 0 });
      if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (error) {
      setQuizError(getBackendErrorMessage(error, '组卷失败，请稍后再试'));
    } finally {
      setBusy(false);
    }
  }, []);

  const selectOption = useCallback(
    (itemId: string, optionId: string) => {
      setAnswers((previous) => {
        const next = { ...previous, [itemId]: optionId };
        if (session) writeStored({ sessionId: session.sessionId, token: session.token, answers: next, index });
        return next;
      });
    },
    [session, index],
  );

  const goTo = useCallback(
    (nextIndex: number) => {
      setIndex(nextIndex);
      if (session) writeStored({ sessionId: session.sessionId, token: session.token, answers, index: nextIndex });
    },
    [session, answers],
  );

  const submitQuiz = useCallback(async () => {
    if (!session) return;
    const payload = session.items
      .filter((item) => answers[item.id])
      .map((item) => ({ itemId: item.id, optionId: answers[item.id] }));
    if (!payload.length) {
      setQuizError('至少作答一题再提交。');
      return;
    }
    setBusy(true);
    setQuizError(null);
    try {
      const result = await tianshiApi.submitAnswers(session.sessionId, session.token, payload);
      setReport(result.report);
      setMastery(result.mastery);
      setPhase('report');
      // 保留会话与作答：刷新后可以按会话凭证重放报告（7 天内有效）。
      writeStored({
        sessionId: session.sessionId,
        token: session.token,
        answers,
        index,
        submitted: true,
      });
      if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (error) {
      setQuizError(getBackendErrorMessage(error, '提交失败，请稍后再试'));
    } finally {
      setBusy(false);
    }
  }, [session, answers]);

  const restart = useCallback(() => {
    writeStored(null);
    setPhase('idle');
    setSession(null);
    setIndex(0);
    setAnswers({});
    setReport(null);
    setMastery(null);
    setRemedyTarget(null);
    setQuizError(null);
    setResumeHint(false);
  }, []);

  const openRemedy = useCallback(
    (cardId: string, misconceptionId?: string) => {
      setRemedyTarget({ cardId, date: almanacDate || almanac?.dateString || '', misconceptionId });
    },
    [almanacDate, almanac],
  );

  const items = session?.items || [];
  const currentItem: PublicTianshiItem | undefined = items[index];
  const answeredCount = Object.keys(answers).length;
  const progress = items.length ? Math.round((answeredCount / items.length) * 100) : 0;
  const batchIndex = Math.floor(index / BATCH_SIZE);
  const batchCount = Math.max(1, Math.ceil(items.length / BATCH_SIZE));
  const currentAnswer = currentItem ? answers[currentItem.id] : undefined;

  const domainSummary = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of items) map.set(item.domain, (map.get(item.domain) || 0) + 1);
    return [...map.entries()];
  }, [items]);

  return (
    <InfoQueryShell maxWidthClassName="max-w-6xl">
      <InfoQueryHero
        eyebrow="天时 · 中国传统时间认知"
        title="你以为你懂二十四节气？"
        description="50 道题不是打分，是诊断：每答错一题，系统会定位到脑子里哪一条误解被命中，并给出一条能看动画、能追问的补救路径。所有天象都由天文历法内核现算，不查表、不预录。"
        icon={FaMoon}
        tone="sky"
        meta={
          <>
            <InfoBadge tone="sky">50 题 · 约 8 分钟</InfoBadge>
            <InfoBadge tone="slate">免登录可玩</InfoBadge>
            <InfoBadge tone="emerald">内核实时计算</InfoBadge>
          </>
        }
        actions={
          phase === 'idle' ? (
            <button type="button" className={studioPrimaryButtonClassName} onClick={() => void startQuiz()} disabled={busy}>
              <FaPlay className="h-3.5 w-3.5" />
              {busy ? '正在组卷…' : '开始诊断'}
            </button>
          ) : (
            <button type="button" className={studioSecondaryButtonClassName} onClick={restart}>
              <FaRedo className="h-3.5 w-3.5" />
              重新开始
            </button>
          )
        }
      />

      <div className="mt-8 space-y-6">
        {/* ————— 动画剧场：六个知识域 ————— */}
        <InfoPanel>
          <InfoSectionTitle
            title="任意一天的天象"
            description="六个知识域各一套动画：月相、潮汐、节气、时辰、历法、观象。换一个日期，全部参数重算——可以试试你的生日，或者苏轼写《赤壁赋》的那一年。"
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

          {almanac && stage && (
            <div className="mt-6">
              <TianshiStagePanel almanac={almanac} stage={stage} />
            </div>
          )}
        </InfoPanel>

        {/* ————— 测评 / 报告 ————— */}
        <InfoPanel>
          {phase !== 'report' && (
            <InfoSectionTitle
              title={phase === 'quiz' ? `第 ${batchIndex + 1} / ${batchCount} 批` : '误概念诊断'}
              description={
                phase === 'quiz'
                  ? '分 5 批、每批 10 题。可以随时暂停，下次打开会自动回到上次的位置。作答时不会立刻判对错，交卷后统一诊断。'
                  : '每题只有一个正确项，三个干扰项各对应一条真实误解。选错不等于笨，只说明那一条需要补。'
              }
              icon={phase === 'quiz' ? FaCompass : FaLightbulb}
              tone={phase === 'quiz' ? 'emerald' : 'amber'}
              action={
                phase === 'quiz' ? (
                  <span className="text-xs font-semibold text-slate-500">
                    {answeredCount} / {items.length}
                  </span>
                ) : undefined
              }
            />
          )}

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
                    50 道题覆盖历法、节气、月相、时辰、观象五个知识域，每个干扰项都绑定一条真实存在的误解。
                    报告会告诉你「错在哪一条」，而不是只给一个分数。
                  </p>
                </div>
                <ul className="space-y-2 text-sm text-slate-600">
                  <li className="flex gap-2">
                    <FaSeedling className="mt-1 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    同一误解被两个题面都命中才判「确认」，只错一次记「疑似」。
                  </li>
                  <li className="flex gap-2">
                    <FaSeedling className="mt-1 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    报告按影响面排序，直接给「先补这三条」。
                  </li>
                  <li className="flex gap-2">
                    <FaSeedling className="mt-1 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    不收集姓名、学校等身份信息；匿名会话 7 天后自动清除。
                  </li>
                </ul>
                <button
                  type="button"
                  className={studioPrimaryButtonClassName}
                  onClick={() => void startQuiz()}
                  disabled={busy}
                >
                  <FaPlay className="h-3.5 w-3.5" />
                  {busy ? '正在组卷…' : `开始 ${50} 题诊断`}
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
                {resumeHint && (
                  <div className="rounded-2xl border border-sky-200 bg-sky-50 px-4 py-2 text-xs text-sky-700">
                    已恢复到上次作答的位置。
                  </div>
                )}

                <div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full rounded-full bg-slate-900 transition-all" style={{ width: `${progress}%` }} />
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <InfoBadge tone={DOMAIN_TONE[currentItem.domain] || 'slate'}>
                      {DOMAIN_LABEL[currentItem.domain] || currentItem.domain}
                    </InfoBadge>
                    <span className="text-xs text-slate-500">
                      第 {index + 1} / {items.length} 题
                    </span>
                    {domainSummary.length > 0 && batchIndex === 0 && index === 0 && (
                      <span className="text-xs text-slate-400">
                        {domainSummary.map(([domain, count]) => `${DOMAIN_LABEL[domain]} ${count}`).join(' · ')}
                      </span>
                    )}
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
                    onClick={() => goTo(Math.max(0, index - 1))}
                    disabled={index === 0 || busy}
                  >
                    <FaChevronLeft className="h-3 w-3" />
                    上一题
                  </button>
                  <div className="flex flex-wrap gap-2">
                    {index < items.length - 1 ? (
                      <>
                        <button
                          type="button"
                          className={studioSecondaryButtonClassName}
                          onClick={() => void submitQuiz()}
                          disabled={busy || answeredCount === 0}
                        >
                          提前交卷
                        </button>
                        <button
                          type="button"
                          className={studioPrimaryButtonClassName}
                          onClick={() => goTo(Math.min(items.length - 1, index + 1))}
                          disabled={!currentAnswer || busy}
                        >
                          下一题
                          <FaChevronRight className="h-3 w-3" />
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className={studioPrimaryButtonClassName}
                        onClick={() => void submitQuiz()}
                        disabled={!currentAnswer || busy}
                      >
                        {busy ? '正在诊断…' : '提交诊断'}
                        <FaCompass className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </motion.div>
            )}

            {phase === 'report' && report && (
              <TianshiReportView
                report={report}
                almanac={almanac}
                mastery={mastery}
                onRemedy={openRemedy}
                onRestart={restart}
              />
            )}
          </AnimatePresence>
        </InfoPanel>
      </div>

      <AnimatePresence>
        {remedyTarget && (
          <TianshiRemedy
            key={`${remedyTarget.cardId}-${remedyTarget.date}-${remedyTarget.misconceptionId || ''}`}
            cardId={remedyTarget.cardId}
            date={remedyTarget.date}
            misconceptionId={remedyTarget.misconceptionId}
            onClose={() => setRemedyTarget(null)}
          />
        )}
      </AnimatePresence>
    </InfoQueryShell>
  );
};

export default TianshiPage;

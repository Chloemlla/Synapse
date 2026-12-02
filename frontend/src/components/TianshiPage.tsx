import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  type TianshiDomain,
  type TianshiMasteryItem,
  type TianshiMode,
  type TianshiReport,
  type TianshiSessionCreated,
  type TianshiStage,
} from '../api/tianshi';
import { useAuth } from '../hooks/useAuth';
import { TianshiStagePanel } from './tianshi/TianshiStagePanel';
import { clampDateString } from './tianshi/scrub';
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
  repeatItemIds?: string[];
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
  const [mode, setMode] = useState<TianshiMode>('standard');
  const [modeDomain, setModeDomain] = useState<TianshiDomain>('D1');
  const [retestInfo, setRetestInfo] = useState<{ targets: string[]; repeatItemIds: string[] } | null>(null);

  // —— 掌握度（登录用户才有跨会话记录） ——
  const { isAuthenticated } = useAuth();
  const [masteryHistory, setMasteryHistory] = useState<TianshiMasteryItem[] | null>(null);

  // —— 补救 ——
  const [remedyTarget, setRemedyTarget] = useState<{ cardId: string; date: string; misconceptionId?: string } | null>(null);

  const loadAlmanac = useCallback(async (date?: string, options?: { syncInput?: boolean; silent?: boolean }) => {
    if (!options?.silent) setAlmanacLoading(true);
    setAlmanacError(null);
    try {
      const result = await tianshiApi.getStage(date);
      setAlmanac(result.almanac);
      setStage(result.stage);
      // 拖动过程中不要回写输入框：响应可能晚于用户的下一次拖动，会看到日期来回跳。
      if (options?.syncInput !== false) setAlmanacDate(result.almanac.dateString);
    } catch (error) {
      if (!options?.silent) setAlmanacError(getBackendErrorMessage(error, '无法读取这一天的天象'));
    } finally {
      if (!options?.silent) setAlmanacLoading(false);
    }
  }, []);

  /**
   * 拖动擦洗：日期先即时更新（输入框立刻跟着走），数据请求按 ~110ms 节流并保留尾调用。
   * 松手时再取一次权威值，保证最终显示的一定是服务端内核的结果。
   */
  const scrubRef = useRef<{ timer: ReturnType<typeof setTimeout> | null; pending: string | null; lastAt: number }>({
    timer: null,
    pending: null,
    lastAt: 0,
  });

  const scrubTo = useCallback(
    (dateString: string) => {
      const clamped = clampDateString(dateString);
      setAlmanacDate(clamped);
      scrubRef.current.pending = clamped;
      const now = Date.now();
      const flush = () => {
        scrubRef.current.timer = null;
        scrubRef.current.lastAt = Date.now();
        const pending = scrubRef.current.pending;
        if (pending) void loadAlmanac(pending, { syncInput: false, silent: true });
      };
      if (now - scrubRef.current.lastAt > 110) {
        if (scrubRef.current.timer) clearTimeout(scrubRef.current.timer);
        flush();
      } else {
        if (scrubRef.current.timer) clearTimeout(scrubRef.current.timer);
        scrubRef.current.timer = setTimeout(flush, 110);
      }
    },
    [loadAlmanac],
  );

  const scrubEnd = useCallback(() => {
    const pending = scrubRef.current.pending;
    if (scrubRef.current.timer) {
      clearTimeout(scrubRef.current.timer);
      scrubRef.current.timer = null;
    }
    if (pending) void loadAlmanac(pending, { syncInput: false, silent: true });
  }, [loadAlmanac]);

  useEffect(
    () => () => {
      if (scrubRef.current.timer) clearTimeout(scrubRef.current.timer);
    },
    [],
  );

  useEffect(() => {
    void loadAlmanac();
  }, [loadAlmanac]);

  // 登录用户的跨会话掌握度：匿名时静默跳过（接口会 401，不必打扰）。
  useEffect(() => {
    if (!isAuthenticated) {
      setMasteryHistory(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const items = await tianshiApi.getMastery();
        if (!cancelled) setMasteryHistory(items);
      } catch {
        if (!cancelled) setMasteryHistory(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, phase]);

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
          mode: view.mode,
          total: view.total,
          domains: [],
          items: view.items,
          targets: view.targets,
        });
        if (view.mode === 'retest') {
          setRetestInfo({ targets: view.targets, repeatItemIds: stored.repeatItemIds || [] });
        }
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

  const startQuiz = useCallback(async (nextMode: TianshiMode = mode, nextDomain: TianshiDomain = modeDomain) => {
    setBusy(true);
    setQuizError(null);
    try {
      const created = await tianshiApi.createSession({
        mode: nextMode,
        ...(nextMode === 'domain' ? { domain: nextDomain } : {}),
      });
      setSession(created);
      setAnswers({});
      setIndex(0);
      setReport(null);
      setMastery(null);
      setRemedyTarget(null);
      setRetestInfo(null);
      setPhase('quiz');
      setResumeHint(false);
      writeStored({ sessionId: created.sessionId, token: created.token, answers: {}, index: 0 });
      if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (error) {
      setQuizError(getBackendErrorMessage(error, '组卷失败，请稍后再试'));
    } finally {
      setBusy(false);
    }
  }, [mode, modeDomain]);

  /** 变式复测：按上一份卷子命中的误概念重新组卷。 */
  const startRetest = useCallback(async () => {
    if (!session) return;
    setBusy(true);
    setQuizError(null);
    try {
      const created = await tianshiApi.createRetest(session.sessionId, session.token);
      if (!created.total) {
        setQuizError('这份卷子没有命中可复测的误解，先看报告里的逐题回顾。');
        return;
      }
      setSession(created);
      setAnswers({});
      setIndex(0);
      setReport(null);
      setMastery(null);
      setRemedyTarget(null);
      setRetestInfo({ targets: created.targets || [], repeatItemIds: created.repeatItemIds || [] });
      setPhase('quiz');
      writeStored({
        sessionId: created.sessionId,
        token: created.token,
        answers: {},
        index: 0,
        repeatItemIds: created.repeatItemIds || [],
      });
      if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (error) {
      setQuizError(getBackendErrorMessage(error, '复测组卷失败'));
    } finally {
      setBusy(false);
    }
  }, [session]);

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
    setRetestInfo(null);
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
        description="月相、潮汐、节气、时辰、历法、观象综合。"
        icon={FaMoon}
        tone="sky"
        meta={
          <>
            <InfoBadge tone="sky">50 题 · 约 8 分钟</InfoBadge>
            <InfoBadge tone="slate">可免登录使用</InfoBadge>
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
            description="换一个日期，全部参数重算——可以试试你的生日，或者苏轼写《赤壁赋》的那一年。"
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
              onClick={() => void loadAlmanac(almanacDate || undefined, { syncInput: true })}
              disabled={almanacLoading}
            >
              查看这天
            </button>
            <button
              type="button"
              className={studioSecondaryButtonClassName}
              onClick={() => void loadAlmanac(undefined, { syncInput: true })}
              disabled={almanacLoading}
            >
              回到今天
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
              <TianshiStagePanel
                almanac={almanac}
                stage={stage}
                onScrubDate={scrubTo}
                onScrubEnd={scrubEnd}
              />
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
                    每个干扰项都绑定一条真实存在的误解。报告会告诉你「错在哪一条」。
                    先选一种进入方式：
                  </p>
                </div>

                <div className="grid gap-2 sm:grid-cols-3">
                  {[
                    { key: 'quick' as const, title: '快测', detail: '10 题 · 约 3 分钟', hint: '五域各 2 题，先看看问题在哪' },
                    { key: 'standard' as const, title: '标准诊断', detail: '50 题 · 约 8 分钟', hint: '完整误概念画像，推荐' },
                    { key: 'domain' as const, title: '主题闯关', detail: '10 题 · 单域深入', hint: '只考一个知识域' },
                  ].map((option) => {
                    const active = mode === option.key;
                    return (
                      <button
                        key={option.key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setMode(option.key)}
                        className={cn(
                          'flex flex-col items-start gap-1 rounded-2xl border px-4 py-3 text-left transition',
                          active
                            ? 'border-slate-900 bg-slate-900 text-white'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400',
                        )}
                      >
                        <span className="text-sm font-semibold">{option.title}</span>
                        <span className={active ? 'text-[11px] text-slate-300' : 'text-[11px] text-slate-500'}>
                          {option.detail}
                        </span>
                        <span className="text-[11px] text-slate-400">{option.hint}</span>
                      </button>
                    );
                  })}
                </div>

                {mode === 'domain' && (
                  <div className="flex flex-wrap gap-1.5">
                    {(Object.keys(DOMAIN_LABEL) as TianshiDomain[]).map((domain) => {
                      const active = modeDomain === domain;
                      return (
                        <button
                          key={domain}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setModeDomain(domain)}
                          className={
                            active
                              ? 'rounded-full bg-sky-600 px-3 py-1 text-xs font-semibold text-white'
                              : 'rounded-full border border-slate-200 bg-white px-3 py-1 text-xs text-slate-600 hover:border-slate-400'
                          }
                        >
                          {DOMAIN_LABEL[domain]}
                        </button>
                      );
                    })}
                  </div>
                )}

                <ul className="space-y-2 text-sm text-slate-600">
                  <li className="flex gap-2">
                    <FaSeedling className="mt-1 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    同一误解被两个题面都命中才判「确认」，只错一次记「疑似」。
                  </li>
                  <li className="flex gap-2">
                    <FaSeedling className="mt-1 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    交卷后可以针对命中的误解做 10 道变式复测，当场看正确率变化。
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
                  {busy
                    ? '正在组卷…'
                    : mode === 'standard'
                      ? '开始 50 题诊断'
                      : mode === 'quick'
                        ? '开始 10 题快测'
                        : '开始「' + DOMAIN_LABEL[modeDomain] + '」闯关'}
                </button>

                {masteryHistory && masteryHistory.length > 0 && (
                  <div className={cn(studioTileClassName, 'p-4')}>
                    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
                      你的历史误解（累计 {masteryHistory.length} 条）
                    </p>
                    <ul className="mt-2 space-y-1.5">
                      {masteryHistory.slice(0, 5).map((item) => (
                        <li key={item.id} className="flex items-start gap-2 text-xs leading-5 text-slate-600">
                          <span
                            className={
                              item.confirmed > 0
                                ? 'mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-rose-500'
                                : 'mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500'
                            }
                          />
                          <span className="min-w-0 break-words">
                            {item.label}
                            <span className="ml-1 text-slate-400">
                              （确认 {item.confirmed} / 疑似 {item.suspected}）
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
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
                {session?.mode === 'retest' && (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2 text-xs leading-5 text-amber-800">
                    变式复测：针对上一份卷子命中的 {retestInfo?.targets.length || 0} 条误解重新出题。
                    {(retestInfo?.repeatItemIds.length || 0) > 0 &&
                      `其中 ${retestInfo?.repeatItemIds.length} 道因暂无变式题而沿用原题，已在报告里标注。`}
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
                onRetest={() => void startRetest()}
                retestBusy={busy}
                isRetest={session?.mode === 'retest'}
                repeatItemIds={retestInfo?.repeatItemIds || []}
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

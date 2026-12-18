import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  FaBookOpen,
  FaCalendarAlt,
  FaChevronRight,
  FaCompass,
  FaGraduationCap,
  FaPenNib,
  FaPlay,
  FaRedo,
  FaSeedling,
  FaShieldAlt,
  FaSnowflake,
  FaSun,
} from 'react-icons/fa';
import { cn } from '../utils/cn';
import { getBackendErrorMessage } from '../utils/backendError';
import { InfoBadge, studioFieldClassName, studioPrimaryButtonClassName, studioSecondaryButtonClassName } from './studioTheme';
import { StudioErrorNote, StudioLoadingState } from './studioFeedback';
import {
  tianshiApi,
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
import { addDays, clampDateString } from './tianshi/scrub';
import { TianshiReportView } from './tianshi/TianshiReportView';
import { TianshiRemedy } from './tianshi/TianshiRemedy';
import { TodayPanel } from './tianshi/TodayPanel';
import { TianshiQuiz } from './tianshi/TianshiQuiz';
import { KnowledgeLibrary } from './tianshi/KnowledgeLibrary';
import { TermCalendar } from './tianshi/TermCalendar';
import { TianshiTour } from './tianshi/TianshiTour';
import {
  TIANSHI_TOUR_STEPS,
  type TianshiTourStageTab,
  type TianshiTourStep,
} from './tianshi/tourSteps';
import { readTourRecord, tourIdentityKey, writeTourRecord } from './tianshi/tourStorage';
import {
  TianshiBackdrop,
  TianshiChapter,
  TianshiRule,
  TianshiSeal,
  TianshiSheet,
  TianshiTabs,
  tianshiChipActiveClassName,
  tianshiChipClassName,
  tianshiChipIdleClassName,
  tianshiGhostButtonClassName,
  tianshiLabelClassName,
  tianshiNumeralClassName,
  tianshiPageClassName,
  tianshiPaperClassName,
  tianshiSerifFont,
  tianshiSunkClassName,
} from './tianshi/theme';

const STORAGE_KEY = 'tianshi.session.v1';

type Phase = 'idle' | 'quiz' | 'report';
type TabId = 'sky' | 'quiz' | 'learn';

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

const TABS: Array<{ id: TabId; label: string; icon: typeof FaCompass; hint?: string; mark: string }> = [
  { id: 'sky', label: '观天象', icon: FaCompass, hint: '任意一天', mark: '卷上' },
  { id: 'quiz', label: '试所学', icon: FaPenNib, hint: '误概念诊断', mark: '卷中' },
  { id: 'learn', label: '补学识', icon: FaBookOpen, hint: '知识库', mark: '卷下' },
];

const MODE_OPTIONS: Array<{ key: TianshiMode; title: string; detail: string; hint: string; mark: string }> = [
  { key: 'quick', title: '快测', detail: '10 题 · 约 3 分钟', hint: '五域各两题，先看看问题在哪', mark: '一' },
  { key: 'standard', title: '标准诊断', detail: '50 题 · 约 8 分钟', hint: '完整误概念画像，推荐', mark: '二' },
  { key: 'domain', title: '主题闯关', detail: '10 题 · 单域深入', hint: '只考一个知识域', mark: '三' },
];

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

function ScrollHint({ children }: { children: React.ReactNode }) {
  return <p className="mt-3 text-[10px] leading-4 text-slate-400">{children}</p>;
}

export const TianshiPage: React.FC = () => {
  // —— 天象面板 ——
  const [almanac, setAlmanac] = useState<TianshiAlmanac | null>(null);
  const [stage, setStage] = useState<TianshiStage | null>(null);
  const [almanacDate, setAlmanacDate] = useState('');
  // 服务端认定的「今天」：客户端时区可能已经是另一天，不能拿本地 Date 判。
  const [todayString, setTodayString] = useState('');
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

  // —— 视图 ——
  const [tab, setTab] = useState<TabId>('sky');

  // —— 新手引导 ——
  // 登录用户与游客各记各的：同一个浏览器换一个新账号登录，这个账号的首次引导仍会自动出现。
  const { isAuthenticated, user, loading: authLoading } = useAuth();
  const [tourOpen, setTourOpen] = useState(false);
  // 从上次停下的位置继续（缺省从头开始）：给游客留一个「二次打开」的落点。
  const [tourInitialIndex, setTourInitialIndex] = useState(0);
  const [tourProgress, setTourProgress] = useState<{ lastStep: number; completed: boolean } | null>(null);
  const [stageTab, setStageTab] = useState<TianshiTourStageTab>('moon');
  const tourStorageIdentityRef = useRef(tourIdentityKey(isAuthenticated ? user?.id : null));
  const tourStepIndexRef = useRef(0);
  const tourOpenedCardRef = useRef<string | null>(null);

  // —— 掌握度（登录用户才有跨会话记录） ——
  const [masteryHistory, setMasteryHistory] = useState<TianshiMasteryItem[] | null>(null);

  // —— 补救 ——
  const [remedyTarget, setRemedyTarget] = useState<{ cardId: string; date: string; misconceptionId?: string } | null>(null);
  const remedyRef = useRef<HTMLDivElement | null>(null);

  const loadAlmanac = useCallback(async (date?: string, options?: { syncInput?: boolean; silent?: boolean }) => {
    if (!options?.silent) setAlmanacLoading(true);
    setAlmanacError(null);
    try {
      const result = await tianshiApi.getStage(date);
      setAlmanac(result.almanac);
      setStage(result.stage);
      if (!date) setTodayString(result.almanac.dateString);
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
          setTab('quiz');
          return;
        }
        const view = await tianshiApi.getSession(stored.sessionId, stored.token);
        if (cancelled) return;
        if (view.submitted) {
          const restored = await tianshiApi.getReport(stored.sessionId, stored.token);
          if (cancelled) return;
          setReport(restored);
          setPhase('report');
          setTab('quiz');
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
        setTab('quiz');
        setResumeHint(true);
      } catch {
        writeStored(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const startQuiz = useCallback(
    async (nextMode: TianshiMode = mode, nextDomain: TianshiDomain = modeDomain) => {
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
        setTab('quiz');
        setResumeHint(false);
        writeStored({ sessionId: created.sessionId, token: created.token, answers: {}, index: 0 });
        if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch (error) {
        setQuizError(getBackendErrorMessage(error, '组卷失败，请稍后再试'));
      } finally {
        setBusy(false);
      }
    },
    [mode, modeDomain],
  );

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
      setTab('quiz');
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
      writeStored({ sessionId: session.sessionId, token: session.token, answers, index, submitted: true });
      if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (error) {
      setQuizError(getBackendErrorMessage(error, '提交失败，请稍后再试'));
    } finally {
      setBusy(false);
    }
  }, [session, answers, index]);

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

  // 从报告或知识库打开补救时，把它带到视线里；滚动行为尊重系统设置。
  useEffect(() => {
    if (!remedyTarget) return;
    const timer = window.setTimeout(() => {
      remedyRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [remedyTarget]);

  /**
   * 新手引导入口：
   * - `startTour()`：有未走完的记录就从上次停下的步骤继续，否则从头开始；
   * - `startTourFromStart()`：始终从第一步重新看；
   * - 首次进入自动打开一次；关闭后只保留入口，不再自动打扰。
   */
  const startTour = useCallback(() => {
    const identity = tourIdentityKey(isAuthenticated ? user?.id : null);
    const record = readTourRecord(identity);
    tourStepIndexRef.current = 0;
    tourStorageIdentityRef.current = identity;
    if (!record) writeTourRecord(identity, { autoSeen: true, lastStep: 0 });
    setTourInitialIndex(record && !record.completed && record.lastStep > 0 ? record.lastStep : 0);
    setTourOpen(true);
  }, [isAuthenticated, user?.id]);

  const startTourFromStart = useCallback(() => {
    const identity = tourIdentityKey(isAuthenticated ? user?.id : null);
    tourStorageIdentityRef.current = identity;
    if (!readTourRecord(identity)) writeTourRecord(identity, { autoSeen: true, lastStep: 0 });
    tourStepIndexRef.current = 0;
    setTourInitialIndex(0);
    setTourOpen(true);
  }, [isAuthenticated, user?.id]);

  const closeTour = useCallback((completed: boolean) => {
    const identity = tourStorageIdentityRef.current;
    writeTourRecord(identity, {
      autoSeen: true,
      lastStep: tourStepIndexRef.current,
      completed,
    });
    setTourOpen(false);
    setTourProgress({ lastStep: tourStepIndexRef.current, completed });
    // 引导演示过知识卡后收起它，回到普通页面。
    if (tourOpenedCardRef.current) {
      const opened = tourOpenedCardRef.current;
      tourOpenedCardRef.current = null;
      setRemedyTarget((current) => (current?.cardId === opened ? null : current));
    }
  }, []);

  /** 引导步骤切换：把页面切到该步骤需要的卷签/动画页签，并打开/收起演示知识卡。 */
  const handleTourStepChange = useCallback(
    (step: TianshiTourStep, stepIndex: number) => {
      tourStepIndexRef.current = stepIndex;
      // 每切一步就落盘，刷新或关页后能从这一步接着走。
      writeTourRecord(tourStorageIdentityRef.current, { autoSeen: true, lastStep: stepIndex });
      if (step.tab) setTab(step.tab);
      setStageTab(step.stageTab || 'moon');
      if (step.openCardId && step.tab === 'learn') {
        const cardId = step.openCardId;
        tourOpenedCardRef.current = cardId;
        setRemedyTarget((current) =>
          current?.cardId === cardId
            ? current
            : { cardId, date: almanacDate || almanac?.dateString || '' },
        );
      } else if (tourOpenedCardRef.current) {
        const opened = tourOpenedCardRef.current;
        tourOpenedCardRef.current = null;
        setRemedyTarget((current) => (current?.cardId === opened ? null : current));
      }
    },
    [almanac, almanacDate],
  );

  // 首次进入自动打开：等登录态稳定后再开，避免和「继续答题」的恢复同时弹。
  // 每个身份只自动弹一次；之后靠页面顶部的「新手引导」入口二次打开（未走完会接着上次的步骤）。
  // 判据直接读本地记录（而不是 React ref）：StrictMode 下 effect 会跑两遍，ref 会把第二遍挡掉。
  useEffect(() => {
    if (authLoading || tourOpen) return undefined;
    const identity = tourIdentityKey(isAuthenticated ? user?.id : null);
    const record = readTourRecord(identity);
    tourStorageIdentityRef.current = identity;
    if (record) {
      setTourProgress({ lastStep: record.lastStep, completed: record.completed });
      return undefined;
    }
    const timer = window.setTimeout(() => {
      if (readTourRecord(identity)) return;
      writeTourRecord(identity, { autoSeen: true, lastStep: 0 });
      setTourInitialIndex(0);
      setTourOpen(true);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [authLoading, isAuthenticated, user?.id, tourOpen]);

  // 引导打开时不锁页面滚动：TianshiTour 要靠 scrollIntoView 把目标滚进视线，
  // 锁住正文滚动反而会让目标停在屏幕外。
  const items = session?.items || [];
  const isToday = Boolean(almanac && todayString && almanac.dateString === todayString);

  const quickDates = useMemo(() => {
    if (!stage) return [] as Array<{ label: string; icon: typeof FaSun; date?: string }>;
    return [
      { label: '今天', icon: FaSun, date: undefined },
      { label: '下一个节气', icon: FaSeedling, date: stage.solarTerms.find((term) => term.isNext)?.dateString },
      { label: '冬至', icon: FaSnowflake, date: stage.solarTerms.find((term) => term.name === '冬至')?.dateString },
      { label: '夏至', icon: FaSun, date: stage.solarTerms.find((term) => term.name === '夏至')?.dateString },
    ];
  }, [stage]);

  /** 前后各翻一天：比来回点日历快，且不会越过内核支持的范围。 */
  const shiftDay = useCallback(
    (delta: number) => {
      const base = almanacDate || todayString;
      if (!base) return;
      void loadAlmanac(addDays(base, delta), { syncInput: true });
    },
    [almanacDate, todayString, loadAlmanac],
  );

  const heroSummary = almanac
    ? `${almanac.lunar.displayName} · ${almanac.solarTerm.current.term.name}`
    : '正在读取今日天象…';

  const heroCta = (() => {
    if (phase === 'quiz') return { label: '继续作答', action: () => setTab('quiz') };
    if (phase === 'report') return { label: '查看诊断报告', action: () => setTab('quiz') };
    return { label: '开始诊断', action: () => setTab('quiz') };
  })();

  /** 卷首历表：六栏只读服务端内核的结果，前端不另算天文量。 */
  const almanacColumns = useMemo(() => {
    if (!almanac) return [] as Array<{ label: string; value: string; note: string }>;
    return [
      {
        label: '农历',
        value: almanac.lunar.displayName,
        note: `${almanac.lunar.yearGanzhi}年 · 属${almanac.lunar.zodiac}`,
      },
      {
        label: '节气',
        value: almanac.solarTerm.current.term.name,
        note: `已过 ${Math.floor(almanac.solarTerm.daysSinceCurrent)} 天`,
      },
      {
        label: '月相',
        value: almanac.moon.phaseName,
        note: `照亮 ${Math.round(almanac.moon.illumination * 100)}%`,
      },
      {
        label: '时辰',
        value: almanac.ganzhi.shichen,
        note: `${almanac.ganzhi.shichenRange} · ${almanac.ganzhi.watch}`,
      },
      {
        label: '干支',
        value: `${almanac.ganzhi.day}日`,
        note: '六十日一转',
      },
      {
        label: '黄经',
        value: `${almanac.solarLongitude.toFixed(1)}°`,
        note: `下一个：${almanac.solarTerm.next.term.name}`,
      },
    ];
  }, [almanac]);

  return (
    <section className={tianshiPageClassName}>
      <TianshiBackdrop />

      {(tab === 'quiz' || tab === 'learn') && almanac && stage && (
        <div className="mb-7 lg:hidden">
          <TodayPanel almanac={almanac} isToday={isToday} />
        </div>
      )}

      <div className="relative">
        {/* ————— 卷首 ————— */}
        <header className="pt-6 sm:pt-10">
          <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
            <div className="min-w-0" data-tianshi-tour="hero-title">
              <div className="flex items-center gap-3">
                <span className="h-px w-10 shrink-0 bg-rose-700/60" aria-hidden />
                <p className="text-[11px] font-semibold tracking-[0.42em] text-slate-500">天时 · 中国传统时间认知</p>
              </div>

              <div className="mt-6 flex flex-wrap items-end gap-x-6 gap-y-2">
                <h1
                  className="text-[56px] font-semibold leading-[0.9] text-slate-900 sm:text-[92px]"
                  style={{ fontFamily: tianshiSerifFont }}
                >
                  天时
                </h1>
                <p
                  className="mb-1.5 max-w-md text-base font-medium leading-7 text-slate-500 sm:text-lg"
                  style={{ fontFamily: tianshiSerifFont }}
                >
                  观天时，知寒暑；问所学，补所惑
                </p>
              </div>

              <p className="mt-6 max-w-2xl text-sm leading-7 text-slate-600">
                二十四节气、农历、月相、时辰、纪年与观象。每道题的每个干扰项都对应一条真实存在的误解——
                交卷后拿到的不是分数，而是一张「你错在哪一条」的画像，以及针对这些误解的动画、知识卡与变式复测。
              </p>

              <div className="mt-5 flex flex-wrap gap-2">
                <InfoBadge tone="slate">免登录可用</InfoBadge>
                <InfoBadge tone="sky">50 题 · 约 8 分钟</InfoBadge>
                <InfoBadge tone="emerald">天象由内核实时计算</InfoBadge>
                {isAuthenticated && <InfoBadge tone="amber">已登录 · 可累计掌握度</InfoBadge>}
              </div>

              <div className="mt-7 flex flex-wrap items-center gap-3">
                <button type="button" className={studioPrimaryButtonClassName} onClick={heroCta.action}>
                  <FaPlay className="h-3.5 w-3.5" />
                  {heroCta.label}
                </button>
                <button type="button" className={studioSecondaryButtonClassName} onClick={() => setTab('sky')}>
                  <FaCompass className="h-3.5 w-3.5" />
                  先看今天的月相
                </button>
                <button
                  type="button"
                  data-tianshi-tour="tour-reopen"
                  className={studioSecondaryButtonClassName}
                  onClick={tourProgress && !tourProgress.completed && tourProgress.lastStep > 0 ? startTour : startTourFromStart}
                >
                  <FaGraduationCap className="h-3.5 w-3.5" />
                  {tourProgress && !tourProgress.completed && tourProgress.lastStep > 0
                    ? `继续新手引导（第 ${tourProgress.lastStep + 1} / ${TIANSHI_TOUR_STEPS.length} 步）`
                    : '新手引导'}
                </button>
              </div>
            </div>

            <div className="flex items-end justify-between gap-5 lg:justify-end lg:gap-8">
              <div className="min-w-0 text-left lg:text-right">
                <div className="flex items-center gap-2 lg:justify-end">
                  <span className="h-px w-6 shrink-0 bg-slate-300" aria-hidden />
                  <p className={tianshiLabelClassName}>{isToday ? '今日' : '所观之日'}</p>
                </div>
                <p
                  className={cn('mt-2.5 break-words text-2xl font-semibold text-slate-900 sm:text-[28px]', tianshiNumeralClassName)}
                  style={{ fontFamily: tianshiSerifFont }}
                >
                  {almanac?.dateString || '—'}
                </p>
                <p className="mt-1 break-words text-xs leading-5 text-slate-500">{heroSummary}</p>
              </div>
              <TianshiSeal text="天时" label="一纸知寒暑" size="lg" />
            </div>
          </div>
        </header>

        <TianshiRule className="mt-10" />

        {/* ————— 历表：六栏一日 ————— */}
        {almanac ? (
          <section
            data-tianshi-tour="almanac-table"
            className={cn(tianshiPaperClassName, 'mt-8')}
            aria-label="这一天的六栏历表"
          >
            <dl className="grid grid-cols-2 gap-px bg-slate-200/60 sm:grid-cols-3 lg:grid-cols-6">
              {almanacColumns.map((column) => (
                <div key={column.label} className="bg-white/95 px-4 py-4 sm:px-5 sm:py-5">
                  <dt className={tianshiLabelClassName}>{column.label}</dt>
                  <dd
                    className={cn('mt-2 break-words text-[15px] font-semibold leading-6 text-slate-900', tianshiNumeralClassName)}
                    style={{ fontFamily: tianshiSerifFont }}
                  >
                    {column.value}
                  </dd>
                  <dd className="mt-1 break-words text-[11px] leading-5 text-slate-400">{column.note}</dd>
                </div>
              ))}
            </dl>
          </section>
        ) : null}

        {/* ————— 三卷 ————— */}
        <div className="mt-9 grid gap-8 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-10">
          <div className="min-w-0">
            <div
              data-tianshi-tour="volume-tabs"
              className="sticky top-0 z-20 -mx-1 mb-6 border-b border-slate-200/90 bg-white/80 px-1 backdrop-blur-xl"
            >
              <TianshiTabs items={TABS} active={tab} onChange={setTab} />
            </div>

            <AnimatePresence mode="wait">
              <motion.div
                key={tab}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.22 }}
                className="min-w-0"
              >
                {tab === 'sky' && (
                  <div className="space-y-7">
                    {almanac && stage && (
                      <div className="lg:hidden">
                        <TodayPanel almanac={almanac} isToday={isToday} tourTarget="today-panel" />
                      </div>
                    )}

                    <TianshiSheet>
                      <TianshiChapter
                        index="一"
                        eyebrow="卷上"
                        title="任意一天的天象"
                        description="换一个日期，六域参数全部重算。可以试你的生日，或苏轼写《赤壁赋》的那一年。"
                        icon={FaCalendarAlt}
                      />

                      <div data-tianshi-tour="date-picker" className="flex flex-wrap items-end gap-3">
                        <label className="flex min-w-0 flex-1 flex-col gap-1.5">
                          <span className={tianshiLabelClassName}>日期</span>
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
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        {quickDates.map((item) => {
                          const Icon = item.icon;
                          const disabled = !item.date && item.label !== '今天';
                          return (
                            <button
                              key={item.label}
                              type="button"
                              className={cn(tianshiChipClassName, tianshiChipIdleClassName)}
                              disabled={disabled || almanacLoading}
                              onClick={() => void loadAlmanac(item.date, { syncInput: true })}
                            >
                              <Icon className="h-3 w-3 text-slate-400" />
                              {item.label}
                            </button>
                          );
                        })}
                        <span className="mx-1 hidden h-4 w-px bg-slate-200 sm:block" aria-hidden />
                        <button
                          type="button"
                          className={tianshiGhostButtonClassName}
                          onClick={() => shiftDay(-1)}
                          disabled={almanacLoading}
                          aria-label="看前一天"
                        >
                          前一日
                        </button>
                        <button
                          type="button"
                          className={tianshiGhostButtonClassName}
                          onClick={() => shiftDay(1)}
                          disabled={almanacLoading}
                          aria-label="看后一天"
                        >
                          后一日
                        </button>
                      </div>

                      {almanacError && <StudioErrorNote className="mt-4">{almanacError}</StudioErrorNote>}
                      {almanacLoading && !almanac && (
                        <div className="mt-6">
                          <StudioLoadingState text="正在计算天象…" minHeightClassName="min-h-[160px]" />
                        </div>
                      )}

                      {almanac && stage && (
                        <div className="mt-7">
                          <TianshiRule className="mb-6" />
                          <TianshiStagePanel
                            almanac={almanac}
                            stage={stage}
                            activeTab={stageTab}
                            onTabChange={setStageTab}
                            onScrubDate={scrubTo}
                            onScrubEnd={scrubEnd}
                          />
                        </div>
                      )}
                    </TianshiSheet>

                    <TianshiSheet>
                      <TianshiChapter
                        index="历"
                        eyebrow="卷上"
                        title="一年的节气与朔望"
                        description="二十四节气按交节时刻排开；朔决定初一，望不等于十五。可以订阅到手机或电脑日历。"
                        icon={FaSeedling}
                      />
                      <div data-tianshi-tour="term-calendar">
                        <TermCalendar
                          activeDate={almanacDate || new Date().toISOString().slice(0, 10)}
                          onJumpDate={(date) => {
                            void loadAlmanac(date, { syncInput: true });
                            if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                        />
                      </div>
                    </TianshiSheet>
                  </div>
                )}

                {tab === 'quiz' && (
                  <div className="space-y-7">
                    {quizError && <StudioErrorNote>{quizError}</StudioErrorNote>}

                    {phase === 'idle' && (
                      <TianshiSheet>
                        <TianshiChapter
                          index="二"
                          eyebrow="卷中"
                          title="先选一种进入方式"
                          description="每个干扰项都绑定一条真实存在的误解。作答时不会立刻判对错，交卷后统一诊断。"
                          icon={FaPenNib}
                        />

                        <div data-tianshi-tour="quiz-modes" className="border-y border-slate-200/80">
                          {MODE_OPTIONS.map((option) => {
                            const active = mode === option.key;
                            return (
                              <button
                                key={option.key}
                                type="button"
                                aria-pressed={active}
                                onClick={() => setMode(option.key)}
                                className={cn(
                                  'flex w-full items-start gap-4 border-l-2 px-3 py-4 text-left transition sm:px-4',
                                  active
                                    ? 'border-l-rose-700 bg-slate-50/70'
                                    : 'border-l-transparent hover:bg-slate-50/50',
                                )}
                              >
                                <span
                                  className={cn(
                                    'mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-2xl border text-[11px] font-semibold',
                                    active
                                      ? 'border-rose-700/30 bg-rose-700 text-white'
                                      : 'border-slate-300 text-slate-500',
                                  )}
                                  style={{ fontFamily: tianshiSerifFont }}
                                  aria-hidden
                                >
                                  {option.mark}
                                </span>
                                <span className="min-w-0 flex-1">
                                  <span className="flex flex-wrap items-baseline gap-x-2">
                                    <span
                                      className="text-sm font-semibold text-slate-900"
                                      style={{ fontFamily: tianshiSerifFont }}
                                    >
                                      {option.title}
                                    </span>
                                    <span className={cn('text-[11px]', tianshiNumeralClassName)}>{option.detail}</span>
                                  </span>
                                  <span className="mt-0.5 block text-[11px] leading-5 text-slate-500">
                                    {option.hint}
                                  </span>
                                </span>
                                <span
                                  className={cn(
                                    'mt-2 h-1.5 w-1.5 shrink-0 rounded-full transition',
                                    active ? 'bg-rose-700' : 'bg-slate-200',
                                  )}
                                  aria-hidden
                                />
                              </button>
                            );
                          })}
                        </div>

                        {mode === 'domain' && (
                          <div className="mt-5">
                            <p className={tianshiLabelClassName}>选一个知识域</p>
                            <div className="mt-2.5 flex flex-wrap gap-1.5">
                              {(Object.keys(DOMAIN_LABEL) as TianshiDomain[]).map((domain) => {
                                const active = modeDomain === domain;
                                return (
                                  <button
                                    key={domain}
                                    type="button"
                                    aria-pressed={active}
                                    onClick={() => setModeDomain(domain)}
                                    className={cn(
                                      tianshiChipClassName,
                                      active ? tianshiChipActiveClassName : tianshiChipIdleClassName,
                                    )}
                                  >
                                    {DOMAIN_LABEL[domain]}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        <button
                          type="button"
                          className={cn(studioPrimaryButtonClassName, 'mt-6 w-full justify-center sm:w-auto')}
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
                                : `开始「${DOMAIN_LABEL[modeDomain]}」闯关`}
                        </button>

                        <div data-tianshi-tour="quiz-rules" className={cn(tianshiSunkClassName, 'mt-6 p-4')}>
                          <p className={tianshiLabelClassName}>判读规则</p>
                          <ul className="mt-2.5 space-y-2 text-[13px] leading-6 text-slate-600">
                            <li>· 同一误解被两个不同题面命中才判「确认」，只错一次记「疑似」，避免手滑被钉死。</li>
                            <li>· 交卷后可以针对命中的误解做 10 道变式复测，当场看正确率变化。</li>
                            <li>· 不收集姓名、学校等身份信息；匿名会话 7 天后自动清除。</li>
                          </ul>
                        </div>
                      </TianshiSheet>
                    )}

                    {phase === 'quiz' && session && (
                      <TianshiSheet>
                        <TianshiChapter
                          index="二"
                          eyebrow="卷中"
                          title="答一份卷"
                          description="可以随时暂停，下次打开会自动回到上次的位置；未作答的题不判错。"
                          icon={FaPenNib}
                          action={
                            <button type="button" className={tianshiGhostButtonClassName} onClick={restart}>
                              <FaRedo className="h-3 w-3" />
                              放弃本卷
                            </button>
                          }
                        />
                        <TianshiQuiz
                          items={items}
                          index={index}
                          answers={answers}
                          busy={busy}
                          mode={session.mode}
                          resumeHint={resumeHint}
                          retestTargets={retestInfo?.targets.length || 0}
                          retestRepeats={retestInfo?.repeatItemIds.length || 0}
                          cardTourTarget="quiz-rules"
                          onSelect={selectOption}
                          onGoTo={goTo}
                          onSubmit={() => void submitQuiz()}
                        />
                      </TianshiSheet>
                    )}

                    {phase === 'report' && report && (
                      <TianshiSheet>
                        <TianshiChapter
                          index="三"
                          eyebrow="卷中"
                          title="误概念画像"
                          description="正确率只是结果；报告按影响面排序列出你命中的每一条误解，并给出下一步。"
                          icon={FaCompass}
                        />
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
                      </TianshiSheet>
                    )}
                  </div>
                )}

                {tab === 'learn' && (
                  <TianshiSheet>
                    <TianshiChapter
                      index="学"
                      eyebrow="卷下"
                      title="知识库"
                      description="十六张知识卡对应诊断里可能命中的每一条误解。点开可以看参数化动画，并就这张卡追问。"
                      icon={FaBookOpen}
                    />
                    <div data-tianshi-tour="learn-library">
                      <KnowledgeLibrary
                        activeCardId={remedyTarget?.cardId || null}
                        onOpenCard={(cardId) => openRemedy(cardId)}
                      />
                    </div>
                  </TianshiSheet>
                )}
              </motion.div>
            </AnimatePresence>

            {/* ————— 知识卡 / 补救面板 ————— */}
            <div ref={remedyRef} className="scroll-mt-24">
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
            </div>
          </div>

          {/* ————— 案头 ————— */}
          <aside className="hidden min-w-0 lg:block">
            <div className="sticky top-16 space-y-4">
              {almanac ? (
                <div data-tianshi-tour="today-panel">
                  <TodayPanel almanac={almanac} isToday={isToday} onOpenStage={() => setTab('sky')} />
                </div>
              ) : (
                <TianshiSheet className="px-5 py-5 sm:px-5 sm:py-5">
                  <StudioLoadingState text="正在读取今日天象…" minHeightClassName="min-h-[160px]" />
                </TianshiSheet>
              )}

              {masteryHistory && masteryHistory.length > 0 && (
                <TianshiSheet className="px-5 py-6 sm:px-5 sm:py-5">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className={tianshiLabelClassName}>我的误解</p>
                    <span className={cn('text-xs text-slate-400', tianshiNumeralClassName)}>
                      累计 {masteryHistory.length} 条
                    </span>
                  </div>
                  <ul className="mt-3.5 space-y-3">
                    {masteryHistory.slice(0, 6).map((item) => (
                      <li key={item.id} className="flex items-start gap-2 text-xs leading-6 text-slate-600">
                        <span
                          className={
                            item.confirmed > 0
                              ? 'mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-rose-500'
                              : 'mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500'
                          }
                        />
                        <span className="min-w-0 break-words">
                          {item.label}
                          <span className={cn('ml-1 text-slate-400', tianshiNumeralClassName)}>
                            （确认 {item.confirmed} / 疑似 {item.suspected}）
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                  <ScrollHint>登录后跨设备累计；匿名会话不会出现在这里。</ScrollHint>
                </TianshiSheet>
              )}

              <TianshiSheet className="px-5 py-6 sm:px-5 sm:py-5">
                <p className={tianshiLabelClassName}>怎么读这份诊断</p>
                <dl className="mt-3.5 space-y-3.5 text-xs leading-6 text-slate-600">
                  <div>
                    <dt className="text-[13px] font-semibold text-slate-800" style={{ fontFamily: tianshiSerifFont }}>
                      确认
                    </dt>
                    <dd className="mt-1">同一误解被两个不同题面都命中。</dd>
                  </div>
                  <div className="border-t border-slate-100 pt-3.5">
                    <dt className="text-[13px] font-semibold text-slate-800" style={{ fontFamily: tianshiSerifFont }}>
                      疑似
                    </dt>
                    <dd className="mt-1">只被一个题面命中，可能是手滑，也可能真没掌握。</dd>
                  </div>
                  <div className="border-t border-slate-100 pt-3.5">
                    <dt className="text-[13px] font-semibold text-slate-800" style={{ fontFamily: tianshiSerifFont }}>
                      变式复测
                    </dt>
                    <dd className="mt-1">针对命中的误解重新出题，用另一道题面验证是否真的补上了。</dd>
                  </div>
                </dl>
                <p className="mt-4 flex items-start gap-2 border-t border-slate-100 pt-3.5 text-[11px] leading-5 text-slate-500">
                  <FaShieldAlt className="mt-1 h-3 w-3 shrink-0" />
                  <span className="min-w-0">不收集姓名与学校；匿名会话 7 天后自动清除。</span>
                </p>
              </TianshiSheet>

              <TianshiSheet className="px-5 py-6 sm:px-5 sm:py-5">
                <p className={tianshiLabelClassName}>小提示</p>
                <ul className="mt-3.5 space-y-2.5 text-xs leading-6 text-slate-600">
                  <li className="flex items-start gap-2">
                    <FaChevronRight className="mt-1.5 h-2.5 w-2.5 shrink-0 text-rose-700/40" />
                    <span className="min-w-0">答题页支持数字键选项、← → 翻页、Enter 下一题。</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <FaChevronRight className="mt-1.5 h-2.5 w-2.5 shrink-0 text-rose-700/40" />
                    <span className="min-w-0">六域动画都能拖：拖月亮盘一圈就是一个农历月。</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <FaChevronRight className="mt-1.5 h-2.5 w-2.5 shrink-0 text-rose-700/40" />
                    <span className="min-w-0">年表里的节气可以直接点开，跳到那天看动画。</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <FaChevronRight className="mt-1.5 h-2.5 w-2.5 shrink-0 text-rose-700/40" />
                    <span className="min-w-0">
                      <button
                        type="button"
                        onClick={startTourFromStart}
                        className="font-semibold text-slate-700 underline underline-offset-4 hover:text-slate-900"
                      >
                        重新查看新手引导
                      </button>
                      ，把上面这些功能再走一遍。
                    </span>
                  </li>
                </ul>
              </TianshiSheet>
            </div>
          </aside>
        </div>

        {/* ————— 卷末 ————— */}
        <footer className="mt-14">
          <TianshiRule />
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs tracking-[0.16em] text-slate-400">天时 · 一日一时辰，一岁一节气</p>
            <p className="text-xs leading-5 text-slate-400">天象由天文历法内核现算 · 不收集身份信息</p>
          </div>
          <div className="mt-3">
            <button
              type="button"
              onClick={startTourFromStart}
              className="inline-flex items-center gap-1.5 rounded-full px-1 py-1 text-xs font-medium text-slate-500 underline-offset-4 transition hover:text-slate-900 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 focus-visible:ring-offset-2"
            >
              <FaGraduationCap className="h-3 w-3" />
              重新查看新手引导
            </button>
          </div>
        </footer>
      </div>

      {tourOpen && (
        <TianshiTour
          initialIndex={tourInitialIndex}
          onClose={closeTour}
          onStepChange={handleTourStepChange}
        />
      )}
    </section>
  );
};

export default TianshiPage;

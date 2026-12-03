import { api } from './api';

/** 「天时」测评与黄历接口。后端只下发题面，答案与解析在判分响应里。 */

export type TianshiDomain = 'D1' | 'D2' | 'D3' | 'D4' | 'D5';

export interface PublicTianshiItem {
  id: string;
  domain: TianshiDomain;
  difficulty: 1 | 2 | 3;
  stem: string;
  options: Array<{ id: string; text: string }>;
}

export type TianshiMode = 'quick' | 'standard' | 'domain';

export interface TianshiSessionCreated {
  sessionId: string;
  token: string;
  mode: TianshiMode | 'retest';
  total: number;
  domains: Array<{ domain: TianshiDomain; label: string; total: number }>;
  items: PublicTianshiItem[];
  /** 复测卷：目标误概念与因为无变式可用而重复的原题。 */
  targets?: string[];
  repeatItemIds?: string[];
  parentSessionId?: string | null;
}

export interface TianshiSessionView {
  sessionId: string;
  mode: TianshiMode | 'retest';
  total: number;
  answered: number;
  submitted: boolean;
  items: PublicTianshiItem[];
  targets: string[];
  parentSessionId: string | null;
}

export interface TianshiItemResult {
  itemId: string;
  stem: string;
  chosenOptionId: string | null;
  answerOptionId: string;
  correct: boolean;
  explain: string;
  knowledgeCardId: string;
  sources: string[];
  misconceptionId?: string;
}

export interface TianshiMisconceptionFinding {
  id: string;
  label: string;
  correction: string;
  knowledgeCardId: string;
  itemIds: string[];
  status: 'confirmed' | 'suspected';
}

export interface TianshiReport {
  total: number;
  answered: number;
  correct: number;
  accuracy: number;
  byDomain: Array<{ domain: TianshiDomain; label: string; total: number; correct: number }>;
  results: TianshiItemResult[];
  misconceptions: TianshiMisconceptionFinding[];
  remedyCardIds: string[];
}

export interface TianshiSubmitResult {
  report: TianshiReport;
  mastery: Record<string, { confirmed: number; suspected: number }>;
}

export interface TianshiSolarTerm {
  term: { name: string; angle: number; isMajor: boolean };
  dateString: string;
  timeString: string;
}

export interface TianshiAlmanac {
  dateString: string;
  observingTime: string;
  solarLongitude: number;
  solarTerm: {
    current: TianshiSolarTerm;
    next: TianshiSolarTerm;
    daysSinceCurrent: number;
  };
  lunar: {
    year: number;
    month: number;
    isLeapMonth: boolean;
    day: number;
    monthName: string;
    dayName: string;
    displayName: string;
    yearGanzhi: string;
    zodiac: string;
  };
  moon: {
    phaseAngle: number;
    illumination: number;
    phaseName: string;
    nextNewMoon: { dateString: string; timeString: string };
    nextFullMoon: { dateString: string; timeString: string };
  };
  ganzhi: {
    day: string;
    shichen: string;
    shichenRange: string;
    watch: string;
  };
}

export interface TianshiKnowledgeCard {
  id: string;
  title: string;
  summary: string;
  body: string;
  sources: string[];
  animation?: 'moon' | 'solar-ring' | 'gnomon' | 'dipper';
}

export interface TianshiRemedy {
  card: TianshiKnowledgeCard;
  misconception?: { id: string; label: string; correction: string };
  animation: {
    kind: 'moon' | 'tides' | 'solar-ring' | 'shichen' | 'lunar' | 'gnomon' | 'dipper';
    params: {
      phaseAngle: number;
      illumination: number;
      solarLongitude: number;
      currentTermName: string;
      currentTermDate: string;
      nextTermName: string;
      nextTermDate: string;
      lunarDisplayName: string;
      dayGanzhi: string;
      shichen: string;
      winterSolsticeDate: string;
      summerSolsticeDate: string;
    };
  };
  almanac: TianshiAlmanac;
  stage: TianshiStage;
}

export interface TianshiAskResult {
  answer: string;
  cardId: string;
  provider: { model: string } | null;
}

export interface TianshiExplainResult {
  verdict: 'understood' | 'partial' | 'misconception';
  missing: string[];
  note: string;
  provider: { model: string } | null;
}

/** 知识库目录项：正文与动画参数仍走补救接口。 */
export interface TianshiCardSummary {
  id: string;
  title: string;
  summary: string;
  sources: string[];
  animation: 'moon' | 'solar-ring' | 'gnomon' | 'dipper' | null;
}

export interface TianshiCalendarMoment {
  dateString: string;
  timeString: string;
  isoUtc: string;
}

export interface TianshiTermEntry extends TianshiCalendarMoment {
  name: string;
  angle: number;
  isMajor: boolean;
}

export interface TianshiMoonMoment extends TianshiCalendarMoment {
  lunarMonthName: string;
  lunarYear: number;
}

export interface TianshiYearCalendar {
  year: number;
  terms: TianshiTermEntry[];
  newMoons: TianshiMoonMoment[];
  fullMoons: TianshiCalendarMoment[];
}

export interface TianshiMasteryItem {
  id: string;
  label: string;
  correction: string;
  knowledgeCardId: string;
  confirmed: number;
  suspected: number;
  lastSeenAt: string;
}

const BASE = '/api/tianshi';

export const tianshiApi = {
  async createSession(options?: { mode?: TianshiMode; domain?: TianshiDomain }): Promise<TianshiSessionCreated> {
    const response = await api.post(`${BASE}/session`, options || {});
    return response.data as TianshiSessionCreated;
  },

  async createRetest(sessionId: string, token: string): Promise<TianshiSessionCreated> {
    const response = await api.post(
      `${BASE}/retest`,
      { sessionId, token },
      { headers: { 'x-tianshi-token': token } },
    );
    return response.data as TianshiSessionCreated;
  },

  async getSession(sessionId: string, token: string): Promise<TianshiSessionView> {
    const response = await api.get(`${BASE}/session/${encodeURIComponent(sessionId)}`, {
      headers: { 'x-tianshi-token': token },
    });
    return response.data as TianshiSessionView;
  },

  async getReport(sessionId: string, token: string): Promise<TianshiReport> {
    const response = await api.get(`${BASE}/report/${encodeURIComponent(sessionId)}`, {
      headers: { 'x-tianshi-token': token },
    });
    return (response.data as { report: TianshiReport }).report;
  },

  async submitAnswers(
    sessionId: string,
    token: string,
    answers: Array<{ itemId: string; optionId: string }>,
  ): Promise<TianshiSubmitResult> {
    const response = await api.post(
      `${BASE}/answer`,
      { sessionId, token, answers },
      { headers: { 'x-tianshi-token': token } },
    );
    return response.data as TianshiSubmitResult;
  },

  async getStage(date?: string): Promise<TianshiStageResponse> {
    const response = await api.get(`${BASE}/stage`, { params: date ? { date } : {} });
    return response.data as TianshiStageResponse;
  },

  async getAlmanac(date?: string): Promise<TianshiAlmanac> {
    const response = await api.get(`${BASE}/almanac`, { params: date ? { date } : {} });
    return (response.data as { almanac: TianshiAlmanac }).almanac;
  },

  async getCard(cardId: string): Promise<TianshiKnowledgeCard> {
    const response = await api.get(`${BASE}/cards/${encodeURIComponent(cardId)}`);
    return (response.data as { card: TianshiKnowledgeCard }).card;
  },

  async getRemedy(cardId: string, options?: { date?: string; misconception?: string }): Promise<TianshiRemedy> {
    const params: Record<string, string> = {};
    if (options?.date) params.date = options.date;
    if (options?.misconception) params.misconception = options.misconception;
    const response = await api.get(`${BASE}/remedy/${encodeURIComponent(cardId)}`, { params });
    return response.data as TianshiRemedy;
  },

  async ask(input: { cardId: string; question: string; date?: string; misconception?: string }): Promise<TianshiAskResult> {
    const response = await api.post(`${BASE}/ask`, input);
    return response.data as TianshiAskResult;
  },

  async explain(input: {
    cardId: string;
    text: string;
    date?: string;
    misconception?: string;
  }): Promise<TianshiExplainResult> {
    const response = await api.post(`${BASE}/explain`, input);
    return response.data as TianshiExplainResult;
  },

  async getCards(): Promise<TianshiCardSummary[]> {
    const response = await api.get(`${BASE}/cards`);
    return (response.data as { cards: TianshiCardSummary[] }).cards;
  },

  async getYearCalendar(year: number): Promise<TianshiYearCalendar> {
    const response = await api.get(`${BASE}/terms`, { params: { year } });
    return response.data as TianshiYearCalendar;
  },

  /**
   * 日历订阅源是 text/calendar，不是 JSON。
   * 走共享 axios 实例（而不是手拼 <a href>）：API 基址在不同部署下不同，
   * 直连相对路径会在开发态（前端 3001 / 后端 3000）指向错误的主机。
   */
  async getCalendarFeed(year: number): Promise<Blob> {
    const response = await api.get(`${BASE}/calendar.ics`, { params: { year }, responseType: 'blob' });
    return response.data as Blob;
  },

  async getMastery(): Promise<TianshiMasteryItem[]> {
    const response = await api.get(`${BASE}/mastery`);
    return (response.data as { items: TianshiMasteryItem[] }).items;
  },
};

export interface TianshiStage {
  dateString: string;
  moon: { phaseAngle: number; illumination: number; phaseName: string };
  lunarMonth: {
    monthName: string;
    isLeapMonth: boolean;
    days: Array<{ dateString: string; day: number; phaseAngle: number; illumination: number; isToday: boolean }>;
    todayIndex: number;
  };
  tides: {
    points: Array<{ hour: number; level: number }>;
    springNeap: 'spring' | 'neap' | 'normal';
    springNeapLabel: string;
    amplitude: number;
  };
  shichen: {
    currentIndex: number;
    hour: number;
    items: Array<{ name: string; branch: string; startHour: number; endHour: number; isCurrent: boolean }>;
    watches: Array<{ name: string; startHour: number; endHour: number; isCurrent: boolean }>;
    dayGanzhi: string;
    lunarDay: TianshiAlmanac['lunar'];
  };
  solarTerms: Array<{
    name: string;
    angle: number;
    isMajor: boolean;
    dateString: string;
    timeString: string;
    isCurrent: boolean;
    isNext: boolean;
  }>;
  solarLongitude: number;
  dipper: { seasonAngle: number; seasonLabel: string; season: 'spring' | 'summer' | 'autumn' | 'winter' };
  gnomon: { winterSolsticeDate: string; summerSolsticeDate: string; ratio: number };
  lunarYear: { isLeapYear: boolean; months: number; days: number };
}

export interface TianshiStageResponse {
  almanac: TianshiAlmanac;
  stage: TianshiStage;
}

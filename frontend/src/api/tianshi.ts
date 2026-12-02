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

export interface TianshiSession {
  total: number;
  domains: Array<{ domain: TianshiDomain; label: string; total: number }>;
  items: PublicTianshiItem[];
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

const BASE = '/api/tianshi';

export const tianshiApi = {
  async getSession(): Promise<TianshiSession> {
    const response = await api.post(`${BASE}/session`);
    return response.data as TianshiSession;
  },

  async submitAnswers(answers: Array<{ itemId: string; optionId: string }>): Promise<TianshiReport> {
    const response = await api.post(`${BASE}/answer`, { answers });
    return (response.data as { report: TianshiReport }).report;
  },

  async getAlmanac(date?: string): Promise<TianshiAlmanac> {
    const response = await api.get(`${BASE}/almanac`, { params: date ? { date } : {} });
    return (response.data as { almanac: TianshiAlmanac }).almanac;
  },

  async getCard(cardId: string): Promise<TianshiKnowledgeCard> {
    const response = await api.get(`${BASE}/cards/${encodeURIComponent(cardId)}`);
    return (response.data as { card: TianshiKnowledgeCard }).card;
  },
};

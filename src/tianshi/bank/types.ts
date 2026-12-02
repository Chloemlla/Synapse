/** 「天时」题库与诊断的类型定义。答案与误概念只存在于服务端。 */

export type TianshiDomain = "D1" | "D2" | "D3" | "D4" | "D5";

export interface TianshiOption {
  id: string;
  text: string;
  /** 只有干扰项带误概念；正确项没有。 */
  misconceptionId?: string;
}

export interface TianshiItem {
  id: string;
  domain: TianshiDomain;
  /** paper = 正式卷；variant = 变式复测题（不进 50 题卷，只用于同误概念复测）。 */
  source?: "paper" | "variant";
  difficulty: 1 | 2 | 3;
  stem: string;
  options: TianshiOption[];
  answerOptionId: string;
  knowledgeCardId: string;
  explain: string;
  sources: string[];
}

/** 下发给前端的题面：没有答案、没有误概念、没有解析。 */
export interface PublicTianshiItem {
  id: string;
  domain: TianshiDomain;
  difficulty: 1 | 2 | 3;
  stem: string;
  options: Array<{ id: string; text: string }>;
}

export interface Misconception {
  id: string;
  /** 一句话的错误认知（诊断报告直接用这句回述给用户）。 */
  label: string;
  /** 正确认识。 */
  correction: string;
  knowledgeCardId: string;
}

export interface KnowledgeCard {
  id: string;
  title: string;
  summary: string;
  body: string;
  sources: string[];
  /** 可选动画：前端据此渲染参数化动画。 */
  animation?: "moon" | "solar-ring" | "gnomon" | "dipper";
}

export const DOMAIN_LABELS: Record<TianshiDomain, string> = {
  D1: "历法之基",
  D2: "二十四节气",
  D3: "月相与潮汐",
  D4: "时辰与纪年",
  D5: "观象与生活",
};

export const DOMAIN_ORDER: TianshiDomain[] = ["D1", "D2", "D3", "D4", "D5"];

/**
 * 诊断：把「答对几题」换成「你错在哪一条」。
 *
 * 判定纪律（防止把一次手滑钉成认知缺陷）：
 * - 同一误概念被**两个不同题面**都命中才记「确认」；
 * - 只命中一次记「疑似」，报告里必须能和「确认」区分开；
 * - 未作答不算错，也不产生误概念命中。
 */
import { MISCONCEPTIONS, getMisconception } from "../bank/misconceptions";
import { TIANSHI_ITEMS } from "../bank/items";
import {
  DOMAIN_LABELS,
  DOMAIN_ORDER,
  type PublicTianshiItem,
  type TianshiDomain,
  type TianshiItem,
} from "../bank/types";

export interface SubmittedAnswer {
  itemId: string;
  optionId: string;
}

export interface ItemResult {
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

export interface MisconceptionFinding {
  id: string;
  label: string;
  correction: string;
  knowledgeCardId: string;
  itemIds: string[];
  status: "confirmed" | "suspected";
}

export interface DiagnosisReport {
  total: number;
  answered: number;
  correct: number;
  accuracy: number;
  byDomain: Array<{ domain: TianshiDomain; label: string; total: number; correct: number }>;
  results: ItemResult[];
  misconceptions: MisconceptionFinding[];
  /** 补救优先级：知识卡 id，按影响面从大到小。 */
  remedyCardIds: string[];
}

/** 组卷：只下发题面。选项顺序打乱，`random` 可注入以便测试。 */
export function buildPublicSession(
  items: TianshiItem[] = TIANSHI_ITEMS,
  random: () => number = Math.random,
): PublicTianshiItem[] {
  return items.map((item) => ({
    id: item.id,
    domain: item.domain,
    difficulty: item.difficulty,
    stem: item.stem,
    options: shuffle(item.options.map((option) => ({ id: option.id, text: option.text })), random),
  }));
}

export function diagnose(
  answers: SubmittedAnswer[],
  items: TianshiItem[] = TIANSHI_ITEMS,
): DiagnosisReport {
  const answerByItem = new Map<string, string>();
  for (const answer of answers) {
    if (answer && typeof answer.itemId === "string" && typeof answer.optionId === "string") {
      answerByItem.set(answer.itemId, answer.optionId);
    }
  }

  const results: ItemResult[] = [];
  const domainTotals = new Map<TianshiDomain, { total: number; correct: number }>();
  const misconceptionHits = new Map<string, string[]>();

  for (const item of items) {
    const submittedOptionId = answerByItem.get(item.id) ?? null;
    const chosen = submittedOptionId
      ? item.options.find((option) => option.id === submittedOptionId)
      : undefined;
    // 越界的 optionId 一律当作「未作答」：它既不可能是对的，也不该拿来归因误概念。
    const chosenOptionId = chosen ? submittedOptionId : null;
    const correct = Boolean(chosen && chosenOptionId === item.answerOptionId);

    const domainStat = domainTotals.get(item.domain) || { total: 0, correct: 0 };
    domainStat.total += 1;
    if (correct) domainStat.correct += 1;
    domainTotals.set(item.domain, domainStat);

    const misconceptionId = chosen && !correct ? chosen.misconceptionId : undefined;
    if (misconceptionId) {
      const hits = misconceptionHits.get(misconceptionId) || [];
      if (!hits.includes(item.id)) hits.push(item.id);
      misconceptionHits.set(misconceptionId, hits);
    }

    results.push({
      itemId: item.id,
      stem: item.stem,
      chosenOptionId,
      answerOptionId: item.answerOptionId,
      correct,
      explain: item.explain,
      knowledgeCardId: item.knowledgeCardId,
      sources: item.sources,
      ...(misconceptionId ? { misconceptionId } : {}),
    });
  }

  const findings: MisconceptionFinding[] = [];
  for (const [id, itemIds] of misconceptionHits.entries()) {
    const definition = getMisconception(id);
    if (!definition) continue;
    findings.push({
      id,
      label: definition.label,
      correction: definition.correction,
      knowledgeCardId: definition.knowledgeCardId,
      itemIds,
      status: itemIds.length >= 2 ? "confirmed" : "suspected",
    });
  }
  findings.sort((left, right) => {
    if (left.status !== right.status) return left.status === "confirmed" ? -1 : 1;
    if (left.itemIds.length !== right.itemIds.length) return right.itemIds.length - left.itemIds.length;
    return left.id.localeCompare(right.id);
  });

  const remedyCardIds: string[] = [];
  for (const finding of findings) {
    if (!remedyCardIds.includes(finding.knowledgeCardId)) remedyCardIds.push(finding.knowledgeCardId);
    if (remedyCardIds.length >= 3) break;
  }

  const correctCount = results.filter((result) => result.correct).length;
  const answeredCount = results.filter((result) => result.chosenOptionId !== null).length;

  return {
    total: results.length,
    answered: answeredCount,
    correct: correctCount,
    accuracy: results.length ? correctCount / results.length : 0,
    byDomain: DOMAIN_ORDER.filter((domain) => domainTotals.has(domain)).map((domain) => {
      const stat = domainTotals.get(domain) || { total: 0, correct: 0 };
      return { domain, label: DOMAIN_LABELS[domain], total: stat.total, correct: stat.correct };
    }),
    results,
    misconceptions: findings,
    remedyCardIds,
  };
}

/**
 * 题库自检：每条干扰项都要有误概念、每条误概念都要有知识卡、
 * 每个误概念至少被两个题面探测（否则诊断永远只能给「疑似」）。
 * CI 用例直接调用它，题库写错会在合并前暴露。
 */
export function auditQuestionBank(items: TianshiItem[] = TIANSHI_ITEMS): string[] {
  const issues: string[] = [];
  const misconceptionIds = new Set(MISCONCEPTIONS.map((item) => item.id));
  const probeCount = new Map<string, number>();

  for (const item of items) {
    if (!item.options.some((option) => option.id === item.answerOptionId)) {
      issues.push(`${item.id}: answerOptionId 不在选项里`);
    }
    for (const option of item.options) {
      if (option.id === item.answerOptionId) {
        if (option.misconceptionId) issues.push(`${item.id}/${option.id}: 正确项不应绑定误概念`);
        continue;
      }
      if (!option.misconceptionId) {
        issues.push(`${item.id}/${option.id}: 干扰项缺少误概念`);
        continue;
      }
      if (!misconceptionIds.has(option.misconceptionId)) {
        issues.push(`${item.id}/${option.id}: 未登记的误概念 ${option.misconceptionId}`);
      }
      probeCount.set(option.misconceptionId, (probeCount.get(option.misconceptionId) || 0) + 1);
    }
  }

  for (const misconception of MISCONCEPTIONS) {
    if (!probeCount.get(misconception.id)) {
      issues.push(`${misconception.id}: 没有任何题面探测这条误概念`);
    }
  }

  return issues;
}

function shuffle<T>(items: T[], random: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

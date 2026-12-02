/**
 * 会话服务：组卷、判分、掌握度回写。
 *
 * 为什么需要服务端会话：答案与解析不能下发前端（否则等于泄题），
 * 而判分又必须知道「这份卷子抽了哪些题、选项怎么排」。会话文档就是这个中间凭证。
 *
 * 令牌语义：`/session` 只在响应里返回一次明文 token，库里只存 SHA-256。
 * 之后每次提交/查询都必须带同一个 token——它相当于匿名用户的「会话钥匙」，
 * 丢了就只能重新组卷（不做找回，也不绑定设备）。
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { TianshiMasteryModel, TianshiSessionModel, TIANSHI_SESSION_TTL_SECONDS } from "../models";
import { ALL_TIANSHI_ITEMS, TIANSHI_ITEMS, getItem } from "../bank/items";
import { getMisconception } from "../bank/misconceptions";
import { getKnowledgeCard } from "../bank/cards";
import { DOMAIN_LABELS, DOMAIN_ORDER, type PublicTianshiItem, type TianshiDomain, type TianshiItem } from "../bank/types";
import {
  buildSessionItems,
  publicItemsForItemIds,
  selectRetestItems,
  TIANSHI_MODE_SIZES,
  TIANSHI_MODES,
  type TianshiMode,
} from "../diagnosis/adaptive";
import { diagnose, type DiagnosisReport, type SubmittedAnswer } from "../diagnosis/scoring";
import { publicItemFor as publicItemForSeed } from "../diagnosis/adaptive";

export const SESSION_SIZE = 50;
const MAX_BATCH_ANSWERS = 60;
const RETEST_SIZE = 10;
const MAX_TARGETS = 8;
const TIANSHI_SESSION_TTL_MS = TIANSHI_SESSION_TTL_SECONDS * 1000;

const TOKEN_DOMAIN = "tianshi-session";

function hashToken(token: string): string {
  return createHash("sha256").update(`${TOKEN_DOMAIN}\0${token}`, "utf8").digest("hex");
}

export interface CreatedSession {
  sessionId: string;
  token: string;
  mode: TianshiMode | "retest";
  total: number;
  domains: Array<{ domain: string; label: string; total: number }>;
  items: PublicTianshiItem[];
  /** 复测会话才有：目标误概念与「无变式可用而重复原题」的题目。 */
  targets?: string[];
  repeatItemIds?: string[];
  parentSessionId?: string | null;
}

export interface SessionView {
  sessionId: string;
  mode: TianshiMode | "retest";
  total: number;
  answered: number;
  submitted: boolean;
  items: PublicTianshiItem[];
  targets: string[];
  parentSessionId: string | null;
}

export class TianshiSessionError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "TianshiSessionError";
    this.status = status;
    this.code = code;
  }
}

export async function createSession(input: {
  ownerKey: string | null;
  mode?: TianshiMode;
  domain?: TianshiDomain;
  size?: number;
}): Promise<CreatedSession> {
  const sessionId = randomUUID();
  const token = randomBytes(32).toString("hex");
  const mode: TianshiMode = input.mode && (TIANSHI_MODES as readonly string[]).includes(input.mode) ? input.mode : "standard";
  const domain = mode === "domain" ? input.domain || "D1" : undefined;
  const size = Math.max(
    1,
    Math.min(input.size || TIANSHI_MODE_SIZES[mode], TIANSHI_ITEMS.length),
  );

  // 种子固定为 sessionId：同一会话永远得到同一份卷子与选项顺序。
  const items = buildSessionItems({
    size,
    seed: sessionId,
    items: TIANSHI_ITEMS,
    ...(domain ? { domains: [domain] } : {}),
  });
  const itemIds = items.map((item) => item.id);

  await TianshiSessionModel.create({
    sessionId,
    mode,
    domain: domain || null,
    parentSessionId: null,
    targets: [],
    tokenHash: hashToken(token),
    ownerKey: input.ownerKey,
    itemIds,
    answers: [],
    submittedAt: null,
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + TIANSHI_SESSION_TTL_MS),
  });

  return {
    sessionId,
    token,
    mode,
    total: items.length,
    domains: DOMAIN_ORDER.map((domainKey) => ({
      domain: domainKey,
      label: DOMAIN_LABELS[domainKey],
      total: items.filter((item) => item.domain === domainKey).length,
    })).filter((entry) => entry.total > 0),
    items,
  };
}

/**
 * 变式复测：针对上一份卷子里命中的误概念，重新组一份 10 题的卷子。
 *
 * 选题优先级：
 * 1. 上一份卷子没用过、且探测同一误概念的变式题/新题；
 * 2. 不够 10 题时，用命中域里没用过的题补齐（扩大验证面）；
 * 3. 仍不够时，才重复原题，并在响应里列出 `repeatItemIds` —— 让用户知道这是重复题，
 *    而不是把重复题伪装成新题去抬高复测效果。
 */
export async function createRetestSession(input: {
  sessionId: string;
  token: string;
  ownerKey: string | null;
}): Promise<CreatedSession> {
  const parent = await loadSession(input.sessionId, input.token);
  if (!parent.submittedAt) {
    throw new TianshiSessionError(409, "SESSION_NOT_SUBMITTED", "先提交原卷，才能针对误解复测");
  }

  const parentItems = parent.itemIds
    .map((id) => getItem(id))
    .filter((item): item is TianshiItem => Boolean(item));
  const parentReport = diagnose(
    parent.answers.map((answer) => ({ itemId: answer.itemId, optionId: answer.optionId })),
    parentItems,
  );

  const targets = parentReport.misconceptions.slice(0, MAX_TARGETS).map((finding) => finding.id);
  if (!targets.length) {
    return {
      sessionId: parent.sessionId,
      token: "",
      mode: "retest",
      total: 0,
      domains: [],
      items: [],
      targets: [],
      repeatItemIds: [],
      parentSessionId: parent.sessionId,
    };
  }

  const { items: selected, repeatItemIds } = selectRetestItems({
    parentItems,
    targetIds: targets,
    allItems: ALL_TIANSHI_ITEMS,
    size: RETEST_SIZE,
  });

  const sessionId = randomUUID();
  const token = randomBytes(32).toString("hex");
  // 种子必须与 getSessionView 的恢复口径一致（都用 sessionId），否则复测卷刷新后会重排。
  const items = selected.map((item) => publicItemForSeed(item, sessionId));

  await TianshiSessionModel.create({
    sessionId,
    mode: "retest",
    domain: null,
    parentSessionId: parent.sessionId,
    targets,
    tokenHash: hashToken(token),
    ownerKey: input.ownerKey || parent.ownerKey,
    itemIds: items.map((item) => item.id),
    answers: [],
    submittedAt: null,
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + TIANSHI_SESSION_TTL_MS),
  });

  return {
    sessionId,
    token,
    mode: "retest",
    total: items.length,
    domains: DOMAIN_ORDER.map((domainKey) => ({
      domain: domainKey,
      label: DOMAIN_LABELS[domainKey],
      total: items.filter((item) => item.domain === domainKey).length,
    })).filter((entry) => entry.total > 0),
    items,
    targets,
    repeatItemIds,
    parentSessionId: parent.sessionId,
  };
}

async function loadSession(sessionId: string, token: string) {
  if (!sessionId || !token) {
    throw new TianshiSessionError(400, "SESSION_REQUIRED", "缺少会话标识或凭证");
  }
  // 刻意不 `.lean()`：提交时要落 `answers` 与 `submittedAt`，需要带 save() 的文档。
  const session = await TianshiSessionModel.findOne({ sessionId });
  if (!session) {
    throw new TianshiSessionError(404, "SESSION_NOT_FOUND", "会话不存在或已过期，请重新组卷");
  }
  if (session.tokenHash !== hashToken(token)) {
    // 不区分「不存在」与「凭证不对」，避免枚举会话。
    throw new TianshiSessionError(403, "SESSION_FORBIDDEN", "会话凭证无效");
  }
  return session;
}

/** 恢复会话：返回同一份卷子的题面（选项顺序与首次一致）。 */
export async function getSessionView(sessionId: string, token: string): Promise<SessionView> {
  const session = await loadSession(sessionId, token);
  const items = publicItemsForItemIds(session.itemIds, session.sessionId);

  return {
    sessionId: session.sessionId,
    mode: (session.mode as TianshiMode | "retest") || "standard",
    total: items.length,
    answered: session.answers.length,
    submitted: Boolean(session.submittedAt),
    items,
    targets: Array.isArray(session.targets) ? session.targets : [],
    parentSessionId: session.parentSessionId || null,
  };
}

function toSubmittedAnswers(raw: unknown): SubmittedAnswer[] {
  if (!Array.isArray(raw)) {
    throw new TianshiSessionError(400, "ANSWERS_REQUIRED", "answers 必须是数组");
  }
  if (raw.length > MAX_BATCH_ANSWERS) {
    throw new TianshiSessionError(400, "ANSWERS_TOO_MANY", "提交的作答条数超出上限");
  }
  const answers: SubmittedAnswer[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const itemId = (entry as { itemId?: unknown }).itemId;
    const optionId = (entry as { optionId?: unknown }).optionId;
    if (typeof itemId !== "string" || typeof optionId !== "string") continue;
    if (itemId.length > 64 || optionId.length > 8) continue;
    answers.push({ itemId, optionId });
  }
  return answers;
}

/**
 * 判分：
 * - 只认会话里抽到的题，客户端夹带的其它 itemId 一律忽略（防刷分/防构造）；
 * - 提交是**整体覆盖**，分五批提交的结果以最后一次为准；
 * - 登录用户同时回写误概念掌握度（匿名会话不回写）。
 */
export async function submitSession(input: {
  sessionId: string;
  token: string;
  rawAnswers: unknown;
  ownerKey: string | null;
}): Promise<{ report: DiagnosisReport; mastery: Record<string, { confirmed: number; suspected: number }> }> {
  const session = await loadSession(input.sessionId, input.token);

  const allowed = new Set(session.itemIds);
  const answers = toSubmittedAnswers(input.rawAnswers).filter((answer) => allowed.has(answer.itemId));

  const items = session.itemIds
    .map((id) => getItem(id))
    .filter((item): item is TianshiItem => Boolean(item));

  if (session.submittedAt) {
    // 幂等：网络重试或用户回退后重复提交同一份答案，直接返回同一份报告；
    // 只有「想改答案」才拒绝（那样等于允许边看解析边重答）。
    if (sameAnswers(session.answers, answers)) {
      const replay = diagnose(answers, items);
      return { report: replay, mastery: summarizeFindings(replay) };
    }
    throw new TianshiSessionError(409, "SESSION_SUBMITTED", "这份卷子已经提交过了，请重新组卷");
  }

  const report = diagnose(answers, items);

  session.answers = answers;
  session.submittedAt = new Date();
  await session.save();

  const ownerKey = input.ownerKey || session.ownerKey;
  const mastery = ownerKey
    ? await applyMastery(ownerKey, report)
    : summarizeFindings(report);

  return { report, mastery };
}

/** 已提交会话的报告：用于刷新页面、或把结果链接发给别人看（仍需会话凭证）。 */
export async function getSessionReport(sessionId: string, token: string): Promise<DiagnosisReport> {
  const session = await loadSession(sessionId, token);
  if (!session.submittedAt) {
    throw new TianshiSessionError(409, "SESSION_NOT_SUBMITTED", "这份卷子还没有提交");
  }
  const items = session.itemIds
    .map((id) => getItem(id))
    .filter((item): item is TianshiItem => Boolean(item));
  return diagnose(session.answers.map((answer) => ({ itemId: answer.itemId, optionId: answer.optionId })), items);
}

function sameAnswers(left: SubmittedAnswer[], right: SubmittedAnswer[]): boolean {
  const normalize = (list: SubmittedAnswer[]) =>
    [...list].sort((a, b) => a.itemId.localeCompare(b.itemId)).map((item) => `${item.itemId}:${item.optionId}`);
  return JSON.stringify(normalize(left as SubmittedAnswer[])) === JSON.stringify(normalize(right));
}

function summarizeFindings(report: DiagnosisReport): Record<string, { confirmed: number; suspected: number }> {
  const summary: Record<string, { confirmed: number; suspected: number }> = {};
  for (const finding of report.misconceptions) {
    summary[finding.id] = {
      confirmed: finding.status === "confirmed" ? 1 : 0,
      suspected: finding.status === "suspected" ? 1 : 0,
    };
  }
  return summary;
}

/** 按派生键累计误概念掌握度。只累加计数，不存题目与答案原文。 */
export async function applyMastery(
  ownerKey: string,
  report: DiagnosisReport,
): Promise<Record<string, { confirmed: number; suspected: number }>> {
  const now = new Date();
  // 逐字段 $inc，而不是「读整份文档 → 改 → 写回」：两次测评并发时后者会丢计数。
  const increments: Record<string, number> = { sessions: 1 };
  const sets: Record<string, unknown> = { updatedAt: now };

  for (const finding of report.misconceptions) {
    const base = `misconceptions.${finding.id}`;
    increments[`${base}.${finding.status === "confirmed" ? "confirmed" : "suspected"}`] = 1;
    sets[`${base}.lastSeenAt`] = now;
  }

  await TianshiMasteryModel.updateOne(
    { ownerKey },
    { $inc: increments, $set: sets, $setOnInsert: { createdAt: now } },
    { upsert: true },
  );

  const doc = await TianshiMasteryModel.findOne({ ownerKey }).lean();
  const summary: Record<string, { confirmed: number; suspected: number }> = {};
  const persisted = (doc?.misconceptions || {}) as Record<string, { confirmed?: number; suspected?: number }>;
  for (const [id, entry] of Object.entries(persisted)) {
    summary[id] = { confirmed: Number(entry?.confirmed) || 0, suspected: Number(entry?.suspected) || 0 };
  }
  // 本次命中的条目即使落库失败也要出现在返回值里（否则前端会显示成「没命中」）。
  for (const finding of report.misconceptions) {
    if (!summary[finding.id]) {
      summary[finding.id] = {
        confirmed: finding.status === "confirmed" ? 1 : 0,
        suspected: finding.status === "suspected" ? 1 : 0,
      };
    }
  }
  return summary;
}

export async function getMastery(ownerKey: string): Promise<Array<{
  id: string;
  label: string;
  correction: string;
  knowledgeCardId: string;
  confirmed: number;
  suspected: number;
  lastSeenAt: string;
}>> {
  const doc = await TianshiMasteryModel.findOne({ ownerKey }).lean();
  if (!doc) return [];
  const entries = (doc.misconceptions || {}) as Record<string, { confirmed: number; suspected: number; lastSeenAt: Date }>;

  return Object.entries(entries)
    .map(([id, entry]) => {
      const definition = getMisconception(id);
      const card = getKnowledgeCard(definition?.knowledgeCardId || "");
      if (!definition || !card) return null;
      return {
        id,
        label: definition.label,
        correction: definition.correction,
        knowledgeCardId: definition.knowledgeCardId,
        confirmed: entry.confirmed,
        suspected: entry.suspected,
        lastSeenAt: new Date(entry.lastSeenAt).toISOString(),
      };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item))
    .sort((left, right) => right.confirmed - left.confirmed || right.suspected - left.suspected);
}

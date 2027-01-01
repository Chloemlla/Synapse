/**
 * 「天时」的 AI 追问：模型只讲解，不算数。
 *
 * 三条硬约束（答辩时可以直接引这一段）：
 * 1. **事实由内核注入**：日期、月相、节气、农历、干支一律用 `buildRemedy()` 现算的值，
 *    系统提示明确禁止模型自行推算或编造；
 * 2. **范围收窄**：只答与这张知识卡相关的问题，超出范围让用户去 LibreChat 继续问；
 * 3. **fail-closed**：上游不可用时返回可读的不可用说明，绝不编一段讲解冒充成功。
 */
import { ContentFilterService } from "../../services/risk/contentFilterService";
import { libreChatService } from "../../services/librechat/libreChatService";
import { sanitizeAssistantText } from "../../services/librechat/sanitize";
import type { WireChatMessage } from "../../services/librechat/wire";
import type { KnowledgeCard } from "../bank/types";
import type { RemedyPayload } from "./remedyService";

const MAX_QUESTION_CHARS = 300;
const MAX_ANSWER_CHARS = 4000;
const ASK_TIMEOUT_MS = 45_000;

export class TianshiAskError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "TianshiAskError";
    this.status = status;
    this.code = code;
  }
}

export type UnderstandVerdict = "understood" | "partial" | "misconception";

export interface ExplainResult {
  verdict: UnderstandVerdict;
  /** 讲解里缺失的概念（最多 4 条，每条 ≤40 字）。 */
  missing: string[];
  /** 一句面向用户的反馈。 */
  note: string;
  provider: { model: string } | null;
}

export interface AskResult {
  answer: string;
  cardId: string;
  /** 实际使用的模型名（不含主机与凭据，可安全回显）。 */
  provider: { model: string } | null;
}

export const TIANSHI_SYSTEM_PROMPT_HEADER = [
  "你是「天时」知识卡的讲解助手。",
  "1. 只回答与下面知识卡相关的问题；超出范围就说「这超出本知识点，可以到 LibreChat 继续问」。",
  "2. 所有日期、月相、节气、农历、干支数值一律以【内核事实】为准，禁止自行推算或编造。",
  "3. 不确定时明确说「我不确定」，不要猜。",
  "4. 不评价用户，不输出与传统文化无关的内容。",
  "5. 回答用简体中文，控制在 300 字以内，不要用 Markdown 表格。",
].join("\n");

function formatKernelFacts(remedy: RemedyPayload): string {
  const { almanac, animation } = remedy;
  return [
    "【内核事实】",
    `- 当前日期：${almanac.dateString}（北京时间 ${almanac.observingTime}）`,
    `- 农历：${almanac.lunar.displayName}（${almanac.lunar.yearGanzhi}年，属${almanac.lunar.zodiac}）`,
    `- 节气：当前 ${almanac.solarTerm.current.term.name}（${almanac.solarTerm.current.dateString} ${almanac.solarTerm.current.timeString}），下一个 ${almanac.solarTerm.next.term.name}（${almanac.solarTerm.next.dateString}）`,
    `- 太阳视黄经：${almanac.solarLongitude.toFixed(2)}°`,
    `- 月相：${almanac.moon.phaseName}，相位角 ${almanac.moon.phaseAngle.toFixed(1)}°，照亮 ${(almanac.moon.illumination * 100).toFixed(1)}%`,
    `- 下次朔：${almanac.moon.nextNewMoon.dateString}，下次望：${almanac.moon.nextFullMoon.dateString}`,
    `- 干支：${almanac.ganzhi.day}日，${almanac.ganzhi.shichen}（${almanac.ganzhi.shichenRange}）`,
    `- 动画基准：冬至 ${animation.params.winterSolsticeDate}，夏至 ${animation.params.summerSolsticeDate}`,
  ].join("\n");
}

function buildSystemPrompt(card: KnowledgeCard, remedy: RemedyPayload): string {
  const parts = [TIANSHI_SYSTEM_PROMPT_HEADER, "", `【知识卡】${card.title}`, card.summary, card.body];

  if (remedy.misconception) {
    parts.push(
      "",
      `【用户命中的误概念】${remedy.misconception.label}`,
      `【正确认识】${remedy.misconception.correction}`,
      "回答时先指出这个误解为什么会形成，再给正确认识；不要重复羞辱用户。",
    );
  }

  parts.push("", formatKernelFacts(remedy));
  return parts.join("\n");
}

export async function askAboutCard(input: {
  cardId: string;
  question: string;
  remedy: RemedyPayload;
}): Promise<AskResult> {
  const question = String(input.question || "").trim();
  if (!question) throw new TianshiAskError(400, "QUESTION_REQUIRED", "请输入想问的问题");
  if (question.length > MAX_QUESTION_CHARS) {
    throw new TianshiAskError(400, "QUESTION_TOO_LONG", `问题请控制在 ${MAX_QUESTION_CHARS} 字以内`);
  }

  const filter = await ContentFilterService.detectProhibitedContent(question);
  if (filter.isProhibited) {
    throw new TianshiAskError(400, "QUESTION_REJECTED", "这个问题不在本功能可以处理的范围");
  }

  const messages: WireChatMessage[] = [{ role: "user", content: question }];
  const result = await libreChatService.chatOnce({
    system: buildSystemPrompt(input.remedy.card, input.remedy),
    messages,
    maxTokens: 900,
    timeoutMs: ASK_TIMEOUT_MS,
  });

  if (!result.ok) {
    // 失败一律给出可读说明，不编答案（G-06）。
    const unavailable =
      result.reason === "no_provider_configured"
        ? "AI 讲解暂时不可用：服务端还没有配置可用的模型提供方。"
        : result.reason === "vision_unavailable"
          ? "AI 讲解暂时不可用：当前没有支持识图的模型，而这次请求不需要识图。"
          : result.reason === "content_rejected"
            ? "这条问题无法交给模型处理，请换一种问法。"
            : "AI 讲解暂时不可用，请稍后再试；知识卡内容仍然可以正常阅读。";
    throw new TianshiAskError(503, `AI_${result.reason.toUpperCase()}`, unavailable);
  }

  const answer = sanitizeAssistantText(result.text).slice(0, MAX_ANSWER_CHARS);
  if (!answer) throw new TianshiAskError(502, "AI_EMPTY", "模型没有返回可用的内容，请换个问法");

  return {
    answer,
    cardId: input.cardId,
    provider: result.provider ? { model: result.provider.model } : null,
  };
}

const EXPLAIN_SPEC = {
  fields: [
    {
      name: "verdict",
      type: "enum" as const,
      required: true,
      enumValues: ["understood", "partial", "misconception"],
      description: "用户自己的解释是否抓住了知识卡的核心机制：完全正确填 understood，部分正确填 partial，仍然带着误解填 misconception。",
    },
    {
      name: "missing",
      type: "string[]" as const,
      required: false,
      maxItems: 4,
      maxLen: 40,
      description: "用户没有讲到的关键环节，每条一句话；完全正确时留空数组。",
    },
    {
      name: "note",
      type: "string" as const,
      required: true,
      maxLen: 200,
      description: "对学生的一句鼓励式反馈，指出下一步可以看哪个动画细节；不评价人格。",
    },
  ],
  defaultMaxLen: 200,
} as const;

/**
 * 理解回填（方案里的 C 档）：让用户用自己的话解释，模型只做判定，不做讲解。
 * 判定失败一律抛错，不返回「假装通过了」的默认值。
 */
export async function explainWithOwnWords(input: {
  text: string;
  remedy: RemedyPayload;
}): Promise<ExplainResult> {
  const text = String(input.text || "").trim();
  if (text.length < 8) throw new TianshiAskError(400, "EXPLAIN_TOO_SHORT", "请用自己的话写至少 8 个字");
  if (text.length > 300) throw new TianshiAskError(400, "EXPLAIN_TOO_LONG", "解释请控制在 300 字以内");

  const filter = await ContentFilterService.detectProhibitedContent(text);
  if (filter.isProhibited) {
    throw new TianshiAskError(400, "EXPLAIN_REJECTED", "这段内容不在本功能可以处理的范围");
  }

  const card = input.remedy.card;
  const system = [
    TIANSHI_SYSTEM_PROMPT_HEADER,
    "",
    "【本任务】判断学生自己的解释是否抓住了下面知识卡的核心机制。只输出 JSON。",
    `【知识卡】${card.title}`,
    card.summary,
    card.body,
    "",
    formatKernelFacts(input.remedy),
  ].join("\n");

  const outcome = await libreChatService.extractStructured({
    spec: EXPLAIN_SPEC,
    system,
    user: text,
    maxRepairTurns: 1,
  });

  if (!outcome.ok) {
    throw new TianshiAskError(503, `EXPLAIN_${outcome.code}`, "暂时无法判定这段解释，可以直接看知识卡与动画；稍后再试也可以。");
  }

  const rawVerdict = String(outcome.value.verdict || "");
  const verdict: UnderstandVerdict =
    rawVerdict === "understood" || rawVerdict === "partial" || rawVerdict === "misconception"
      ? rawVerdict
      : "partial";
  const missing = Array.isArray(outcome.value.missing)
    ? (outcome.value.missing as unknown[]).map((item) => String(item).trim()).filter(Boolean).slice(0, 4)
    : [];
  const note = String(outcome.value.note || "").trim();

  return {
    verdict,
    missing,
    note: note || (verdict === "understood" ? "抓到了关键机制。" : "再看一眼动画里的关键环节。"),
    provider: null,
  };
}

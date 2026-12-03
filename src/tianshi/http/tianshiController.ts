/**
 * 「天时」HTTP 层。
 *
 * 安全口径：
 * - 答案与误概念绑定永不下发前端（`buildSessionItems` 只产题面）；
 * - 判分只认会话里抽到的题，客户端夹带的 itemId 会被丢弃；
 * - 会话凭证明文只在创建时返回一次，库里存 SHA-256；
 * - AI 追问要求登录 + 功能同意，且事实由内核注入（见 services/askService.ts）。
 */
import type { Request, Response } from "express";
import { TIANSHI_ITEMS } from "../bank/items";
import { DOMAIN_LABELS, DOMAIN_ORDER } from "../bank/types";
import { getKnowledgeCard, KNOWLEDGE_CARDS } from "../bank/cards";
import { almanacForDateString, almanacToday, isValidCivilDate, observingJdForDateString } from "../kernel";
import {
  createRetestSession,
  createSession,
  getMastery,
  getSessionReport,
  getSessionView,
  submitSession,
  TianshiSessionError,
} from "../services/sessionService";
import { buildRemedy, RemedyError } from "../services/remedyService";
import { buildIcsCalendar, buildYearCalendar } from "../services/calendarService";
import { buildStageBundle } from "../services/animationService";
import { TIANSHI_MODES, type TianshiMode } from "../diagnosis/adaptive";
import { askAboutCard, explainWithOwnWords, TianshiAskError } from "../services/askService";
import { deriveUserOwnerKey } from "../../services/librechat/history";
import type { AuthenticatedRequest } from "../../types/authRequest";

function ownerKeyOf(req: Request): string | null {
  const user = (req as AuthenticatedRequest).user as
    | { id?: unknown; _id?: unknown }
    | undefined;
  const userId = String(user?.id || user?._id || "").trim();
  return userId ? deriveUserOwnerKey(userId) : null;
}

function respondError(res: Response, error: unknown, fallback: string): void {
  if (error instanceof TianshiSessionError || error instanceof RemedyError || error instanceof TianshiAskError) {
    res.status(error.status).json({ error: error.message, code: error.code });
    return;
  }
  res.status(500).json({ error: error instanceof Error ? error.message || fallback : fallback });
}

function readToken(req: Request): string {
  const header = String(req.header("x-tianshi-token") || "").trim();
  if (header) return header;
  const body = (req.body as { token?: unknown } | undefined)?.token;
  return typeof body === "string" ? body.trim() : "";
}

/** 年历只接受内核承诺的 1900–2100；越界一律 400，不做静默截断。 */
function parseCalendarYear(rawYear: string): number | null {
  if (!/^\d{4}$/.test(rawYear)) return null;
  const year = Number(rawYear);
  return year >= 1900 && year <= 2100 ? year : null;
}

function currentBeijingYear(): number {
  // 与内核同一口径：北京民用年，而不是宿主时区。
  return Number(almanacToday().dateString.slice(0, 4));
}

function parseAlmanacDate(rawDate: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rawDate);
  if (!match) throw new RemedyError(400, "BAD_DATE", "日期格式应为 YYYY-MM-DD");
  if (!isValidCivilDate(Number(match[1]), Number(match[2]), Number(match[3]))) {
    throw new RemedyError(400, "DATE_OUT_OF_RANGE", "日期超出可查询范围（1900–2100）");
  }
  return almanacForDateString(rawDate);
}

export const tianshiController = {
  getCatalog(_req: Request, res: Response): void {
    res.json({
      domains: DOMAIN_ORDER.map((domain) => ({
        domain,
        label: DOMAIN_LABELS[domain],
        total: TIANSHI_ITEMS.filter((item) => item.domain === domain).length,
      })),
      total: TIANSHI_ITEMS.length,
    });
  },

  /** 组卷：创建会话并返回题面与一次性凭证。mode 取 quick / standard / domain。 */
  async createSession(req: Request, res: Response): Promise<void> {
    try {
      const body = (req.body || {}) as { mode?: unknown; domain?: unknown };
      // 只接受白名单值：未知 mode 回落 standard，未知 domain 回落 D1，而不是把任意字符串写进库里。
      const rawMode = typeof body.mode === "string" ? body.mode : "";
      const mode: TianshiMode = (TIANSHI_MODES as readonly string[]).includes(rawMode)
        ? (rawMode as TianshiMode)
        : "standard";
      const rawDomain = typeof body.domain === "string" ? body.domain : "";
      const domain = (DOMAIN_ORDER as readonly string[]).includes(rawDomain)
        ? (rawDomain as (typeof DOMAIN_ORDER)[number])
        : undefined;
      const created = await createSession({
        ownerKey: ownerKeyOf(req),
        mode,
        ...(domain ? { domain } : {}),
      });
      res.status(201).json(created);
    } catch (error) {
      respondError(res, error, "组卷失败");
    }
  },

  /** 变式复测：按原卷命中的误概念重新组卷。 */
  async createRetest(req: Request, res: Response): Promise<void> {
    try {
      const body = (req.body || {}) as { sessionId?: unknown; token?: unknown };
      const created = await createRetestSession({
        sessionId: typeof body.sessionId === "string" ? body.sessionId : "",
        token: readToken(req),
        ownerKey: ownerKeyOf(req),
      });
      res.status(201).json(created);
    } catch (error) {
      respondError(res, error, "复测组卷失败");
    }
  },

  /** 恢复会话：带同一凭证返回同一份卷子。 */
  async getSession(req: Request, res: Response): Promise<void> {
    try {
      const view = await getSessionView(String(req.params.sessionId || ""), readToken(req));
      res.json(view);
    } catch (error) {
      respondError(res, error, "会话读取失败");
    }
  },

  /** 判分：返回完整报告与（登录用户）累计掌握度。 */
  async submitAnswers(req: Request, res: Response): Promise<void> {
    try {
      const body = (req.body || {}) as { answers?: unknown; sessionId?: unknown; token?: unknown };
      const result = await submitSession({
        sessionId: typeof body.sessionId === "string" ? body.sessionId : String(req.params.sessionId || ""),
        token: readToken(req),
        rawAnswers: body.answers,
        ownerKey: ownerKeyOf(req),
      });
      res.json(result);
    } catch (error) {
      respondError(res, error, "提交失败");
    }
  },

  /** 已提交会话的报告：刷新页面或分享结果时用。 */
  async getReport(req: Request, res: Response): Promise<void> {
    try {
      const report = await getSessionReport(String(req.params.sessionId || ""), readToken(req));
      res.json({ report });
    } catch (error) {
      respondError(res, error, "报告读取失败");
    }
  },

  /** 动画舞台：把六个知识域的动画数据一次给全（前端不做天文计算）。 */
  getStage(req: Request, res: Response): void {
    const rawDate = typeof req.query.date === "string" ? req.query.date.trim() : "";
    try {
      const almanac = rawDate ? parseAlmanacDate(rawDate) : almanacToday();
      const jd = rawDate
        ? observingJdForDateString(rawDate)
        : observingJdForDateString(almanac.dateString);
      res.json({ almanac, stage: buildStageBundle(jd) });
    } catch (error) {
      respondError(res, error, "动画数据生成失败");
    }
  },

  getAlmanac(req: Request, res: Response): void {
    const rawDate = typeof req.query.date === "string" ? req.query.date.trim() : "";
    try {
      if (!rawDate) {
        res.json({ almanac: almanacToday() });
        return;
      }
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rawDate);
      if (!match) {
        res.status(400).json({ error: "日期格式应为 YYYY-MM-DD", code: "BAD_DATE" });
        return;
      }
      if (!isValidCivilDate(Number(match[1]), Number(match[2]), Number(match[3]))) {
        res.status(400).json({ error: "日期超出可查询范围（1900–2100）", code: "DATE_OUT_OF_RANGE" });
        return;
      }
      res.json({ almanac: almanacForDateString(rawDate) });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : "日期无法解析" });
    }
  },

  /** 知识库目录：只给标题与一句话摘要，正文与动画仍走补救接口。 */
  getCards(_req: Request, res: Response): void {
    res.json({
      cards: KNOWLEDGE_CARDS.map((card) => ({
        id: card.id,
        title: card.title,
        summary: card.summary,
        sources: card.sources,
        animation: card.animation || null,
      })),
    });
  },

  /** 某一公历年的节气与朔望年表。 */
  getYearCalendar(req: Request, res: Response): void {
    const rawYear = typeof req.query.year === "string" ? req.query.year.trim() : "";
    const year = rawYear ? parseCalendarYear(rawYear) : currentBeijingYear();
    if (year === null) {
      res.status(400).json({ error: "年份超出可查询范围（1900–2100）", code: "YEAR_OUT_OF_RANGE" });
      return;
    }
    try {
      res.json(buildYearCalendar(year));
    } catch (error) {
      respondError(res, error, "年历生成失败");
    }
  },

  /** 节气与朔望的日历订阅源（iCalendar）。 */
  getCalendarFeed(req: Request, res: Response): void {
    const rawYear = typeof req.query.year === "string" ? req.query.year.trim() : "";
    const year = rawYear ? parseCalendarYear(rawYear) : currentBeijingYear();
    if (year === null) {
      res.status(400).json({ error: "年份超出可查询范围（1900–2100）", code: "YEAR_OUT_OF_RANGE" });
      return;
    }
    try {
      const feed = buildIcsCalendar(year);
      // 纯函数输出：同一年的结果完全一致，允许浏览器与日历客户端缓存一天。
      res.setHeader("Content-Type", "text/calendar; charset=utf-8");
      res.setHeader("Content-Disposition", `inline; filename="tianshi-${year}.ics"`);
      res.setHeader("Cache-Control", "public, max-age=86400");
      res.send(feed);
    } catch (error) {
      respondError(res, error, "日历生成失败");
    }
  },

  getCard(req: Request, res: Response): void {
    const card = getKnowledgeCard(String(req.params.cardId || ""));
    if (!card) {
      res.status(404).json({ error: "知识卡不存在", code: "CARD_NOT_FOUND" });
      return;
    }
    res.json({ card });
  },

  /** 补救：知识卡 + 由内核现算的动画参数。 */
  getRemedy(req: Request, res: Response): void {
    try {
      const date = typeof req.query.date === "string" ? req.query.date.trim() : undefined;
      const misconceptionId =
        typeof req.query.misconception === "string" ? req.query.misconception.trim() : undefined;
      const remedy = buildRemedy({ cardId: String(req.params.cardId || ""), date, misconceptionId });
      res.json(remedy);
    } catch (error) {
      respondError(res, error, "知识卡加载失败");
    }
  },

  /** AI 追问：登录 + 同意门禁之后才会走到这里。 */
  async ask(req: Request, res: Response): Promise<void> {
    try {
      const body = (req.body || {}) as { cardId?: unknown; question?: unknown; date?: unknown; misconception?: unknown };
      const cardId = typeof body.cardId === "string" ? body.cardId : "";
      const date = typeof body.date === "string" ? body.date : undefined;
      const misconceptionId = typeof body.misconception === "string" ? body.misconception : undefined;
      const remedy = buildRemedy({ cardId, date, misconceptionId });
      const result = await askAboutCard({
        cardId,
        question: typeof body.question === "string" ? body.question : "",
        remedy,
      });
      res.json(result);
    } catch (error) {
      respondError(res, error, "AI 讲解失败");
    }
  },

  /** 理解回填：用户用自己的话解释，模型只判定不讲解。 */
  async explain(req: Request, res: Response): Promise<void> {
    try {
      const body = (req.body || {}) as { cardId?: unknown; text?: unknown; date?: unknown; misconception?: unknown };
      const cardId = typeof body.cardId === "string" ? body.cardId : "";
      const remedy = buildRemedy({
        cardId,
        date: typeof body.date === "string" ? body.date : undefined,
        misconceptionId: typeof body.misconception === "string" ? body.misconception : undefined,
      });
      const result = await explainWithOwnWords({
        text: typeof body.text === "string" ? body.text : "",
        remedy,
      });
      res.json(result);
    } catch (error) {
      respondError(res, error, "理解判定失败");
    }
  },

  /** 掌握的误概念：只对登录用户开放。 */
  async getMastery(req: Request, res: Response): Promise<void> {
    try {
      const ownerKey = ownerKeyOf(req);
      if (!ownerKey) {
        res.status(401).json({ error: "未登录", code: "UNAUTHENTICATED" });
        return;
      }
      res.json({ items: await getMastery(ownerKey) });
    } catch (error) {
      respondError(res, error, "掌握度读取失败");
    }
  },
};

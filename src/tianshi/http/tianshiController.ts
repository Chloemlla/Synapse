/**
 * 「天时」HTTP 层：组卷、判分、黄历查询、知识卡。
 *
 * 安全口径：
 * - 答案与误概念绑定永不下发前端（`buildPublicSession` 已经裁掉）；
 * - 判分只信服务端题库，客户端提交的 itemId/optionId 只作查询键；
 * - 不落库、不采集身份信息，W1 是纯无状态计算接口。
 */
import type { Request, Response } from "express";
import { getKnowledgeCard } from "../bank/cards";
import { TIANSHI_ITEMS } from "../bank/items";
import { DOMAIN_LABELS, DOMAIN_ORDER } from "../bank/types";
import { buildPublicSession, diagnose, type SubmittedAnswer } from "../diagnosis/scoring";
import { almanacForDateString, almanacToday, isValidCivilDate } from "../kernel";

const MAX_ANSWERS = 100;

export const tianshiController = {
  getSession(_req: Request, res: Response): void {
    const items = buildPublicSession();
    res.json({
      total: items.length,
      domains: DOMAIN_ORDER.map((domain) => ({
        domain,
        label: DOMAIN_LABELS[domain],
        total: TIANSHI_ITEMS.filter((item) => item.domain === domain).length,
      })),
      items,
    });
  },

  submitAnswers(req: Request, res: Response): void {
    const raw = (req.body as { answers?: unknown } | undefined)?.answers;
    if (!Array.isArray(raw)) {
      res.status(400).json({ error: "answers 必须是数组" });
      return;
    }
    if (raw.length > MAX_ANSWERS) {
      res.status(400).json({ error: "提交的作答条数超出上限" });
      return;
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

    const report = diagnose(answers);
    res.json({ report });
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
        res.status(400).json({ error: "日期格式应为 YYYY-MM-DD" });
        return;
      }
      const year = Number(match[1]);
      const month = Number(match[2]);
      const day = Number(match[3]);
      if (!isValidCivilDate(year, month, day)) {
        res.status(400).json({ error: "日期超出可查询范围（1900–2100）" });
        return;
      }
      res.json({ almanac: almanacForDateString(rawDate) });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : "日期无法解析" });
    }
  },

  getCard(req: Request, res: Response): void {
    const cardId = String(req.params.cardId || "");
    const card = getKnowledgeCard(cardId);
    if (!card) {
      res.status(404).json({ error: "知识卡不存在" });
      return;
    }
    res.json({ card });
  },

  getCatalog(_req: Request, res: Response): void {
    res.json({
      domains: DOMAIN_ORDER.map((domain) => ({ domain, label: DOMAIN_LABELS[domain] })),
      total: TIANSHI_ITEMS.length,
    });
  },
};

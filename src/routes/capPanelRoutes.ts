import express, { type NextFunction, type Request, type Response } from "express";
import { createLimiter } from "../middleware/routeLimiters";
import ShortUrlModel from "../models/shortUrlModel";
import { TicketModel } from "../models/ticketModel";
import { verifyCapPanelSignature } from "../services/capAccountProtection/capPanelSignature";
import { resolveCapAccountRuntimeConfig } from "../services/capAccountProtection/capAccountClient";
import { sharedStateStore } from "../services/infra/sharedStateStore";
import logger from "../utils/logger";

const router = express.Router();

const PANEL_ROW_LIMIT = 20;
const IDEMPOTENCY_TTL_MS = 10 * 60 * 1000;

const capPanelLimiter = createLimiter({
  name: "capPanel",
  profile: "relaxed",
  category: "public-api",
  windowMs: 60_000,
  max: 120,
  message: "Cap panel request rate limit exceeded",
});

interface CapPanelRequestBody {
  user?: { id?: string | null };
  action?: { name?: string; id?: string; value?: string };
  request?: string;
}

interface TicketRow {
  _id: unknown;
  userId?: string;
  title?: string;
  status?: string;
  type?: string;
  relatedService?: string;
  messages?: Array<{ senderRole?: string; senderName?: string; content?: string; createdAt?: Date | string }>;
  updatedAt?: Date | string;
}

interface ShortUrlRow {
  _id: unknown;
  userId?: string;
  code?: string;
  target?: string;
  createdAt?: Date | string;
}

function asIsoDate(value: Date | string | undefined): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

async function verifyAndParsePanelRequest(req: Request, res: Response, next: NextFunction) {
  try {
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from("");
    const cfg = await resolveCapAccountRuntimeConfig();
    if (!cfg.panelSecret) {
      return res.status(503).json({ error: "Cap panel secret is not configured" });
    }

    const sigHeader = req.get("cap-signature");
    const check = verifyCapPanelSignature(rawBody, sigHeader, cfg.panelSecret);
    if (!check.ok) {
      logger.warn("[CapPanel] 验签失败", { reason: check.reason, path: req.path });
      return res.status(401).json({ error: "Invalid signature" });
    }

    let parsed: CapPanelRequestBody = {};
    try {
      parsed = rawBody.length > 0 ? (JSON.parse(rawBody.toString("utf8")) as CapPanelRequestBody) : {};
    } catch {
      return res.status(400).json({ error: "Invalid JSON payload" });
    }
    (req as Request & { capPanelBody?: CapPanelRequestBody }).capPanelBody = parsed;
    return next();
  } catch (error) {
    logger.error("[CapPanel] 请求校验异常", { error: error instanceof Error ? error.message : String(error) });
    return res.status(500).json({ error: "Panel verification failed" });
  }
}

async function buildTicketsPanelBody(userId: string) {
  const rows = (await TicketModel.find({ userId })
    .select("title status type relatedService messages updatedAt userId")
    .sort({ updatedAt: -1 })
    .limit(PANEL_ROW_LIMIT)
    .lean()
    .exec()) as unknown as TicketRow[];

  if (!rows.length) {
    return [];
  }

  return rows.map((ticket) => {
    const ticketId = String(ticket._id);
    const msgCount = Array.isArray(ticket.messages) ? ticket.messages.length : 0;
    const isClosed = ticket.status === "closed";
    return {
      type: "item",
      title: String(ticket.title || "(untitled)").slice(0, 120),
      subtitle: `${String(ticket.status || "open")} · ${String(ticket.type || "inquiry")} · ${String(ticket.relatedService || "other")} · ${msgCount} 条消息`,
      meta: asIsoDate(ticket.updatedAt),
      actions: [
        {
          type: "button",
          label: "查看消息",
          action: "view_messages",
          id: ticketId,
        },
        ...(isClosed
          ? []
          : [
              {
                type: "button",
                label: "关闭工单",
                action: "close_ticket",
                id: ticketId,
                confirm: "确定关闭该工单？",
              },
            ]),
      ],
    };
  });
}

async function buildShortUrlsPanelBody(userId: string) {
  const rows = (await ShortUrlModel.find({ userId })
    .select("code target createdAt userId")
    .sort({ createdAt: -1 })
    .limit(PANEL_ROW_LIMIT)
    .lean()
    .exec()) as unknown as ShortUrlRow[];

  if (!rows.length) {
    return [];
  }

  return rows.map((doc) => ({
    type: "item",
    title: String(doc.code || "").slice(0, 64),
    subtitle: String(doc.target || "").slice(0, 200),
    meta: asIsoDate(doc.createdAt),
    actions: [
      {
        type: "button",
        label: "删除短链",
        action: "delete_short_url",
        id: String(doc._id),
        confirm: "删除后该短链将无法跳转，确定继续？",
      },
    ],
  }));
}

async function claimActionRequest(requestId: string | undefined): Promise<boolean> {
  if (!requestId || typeof requestId !== "string") return true;
  return await sharedStateStore.claim(`cap:panel:req:${requestId}`, IDEMPOTENCY_TTL_MS);
}

router.post(
  "/tickets",
  capPanelLimiter,
  express.raw({ type: "application/json", limit: "256kb" }),
  verifyAndParsePanelRequest,
  async (req: Request, res: Response) => {
    try {
      const payload = (req as Request & { capPanelBody?: CapPanelRequestBody }).capPanelBody || {};
      const userId = typeof payload.user?.id === "string" ? payload.user.id.trim() : "";
      if (!userId) {
        return res.json({ body: [] });
      }

      if (payload.action?.name === "view_messages" && payload.action.id) {
        const ticket = (await TicketModel.findById(payload.action.id)
          .select("userId title messages")
          .lean()
          .exec()) as unknown as TicketRow | null;
        if (!ticket || String(ticket.userId) !== userId) {
          return res.json({ toast: { text: "未找到该用户的工单" } });
        }
        const messages = Array.isArray(ticket.messages) ? ticket.messages.slice(-20) : [];
        return res.json({
          modal: {
            title: String(ticket.title || "工单消息").slice(0, 80),
            body: messages.length
              ? messages.map((msg) => ({
                  type: "item",
                  title: String(msg.senderName || msg.senderRole || "用户").slice(0, 60),
                  subtitle: String(msg.content || "").slice(0, 500),
                  meta: asIsoDate(msg.createdAt),
                }))
              : [{ type: "facts", items: [{ label: "消息", value: "暂无消息" }] }],
          },
        });
      }

      if (payload.action?.name === "close_ticket" && payload.action.id) {
        const fresh = await claimActionRequest(payload.request);
        if (!fresh) {
          return res.json({ toast: { text: "操作已处理" } });
        }
        const ticket = (await TicketModel.findById(payload.action.id)
          .select("userId status")
          .lean()
          .exec()) as unknown as TicketRow | null;
        if (!ticket || String(ticket.userId) !== userId) {
          return res.json({ toast: { text: "未找到该用户的工单" } });
        }
        await TicketModel.updateOne(
          { _id: payload.action.id, userId },
          { $set: { status: "closed", resolvedAt: new Date() } },
        ).exec();
        const body = await buildTicketsPanelBody(userId);
        return res.json({ toast: { text: "工单已关闭" }, update: { body } });
      }

      const body = await buildTicketsPanelBody(userId);
      return res.json({ body });
    } catch (error) {
      logger.error("[CapPanel] 工单面板异常", { error: error instanceof Error ? error.message : String(error) });
      return res.status(500).json({ error: "Failed to load tickets panel" });
    }
  },
);

router.post(
  "/short-urls",
  capPanelLimiter,
  express.raw({ type: "application/json", limit: "256kb" }),
  verifyAndParsePanelRequest,
  async (req: Request, res: Response) => {
    try {
      const payload = (req as Request & { capPanelBody?: CapPanelRequestBody }).capPanelBody || {};
      const userId = typeof payload.user?.id === "string" ? payload.user.id.trim() : "";
      if (!userId) {
        return res.json({ body: [] });
      }

      if (payload.action?.name === "delete_short_url" && payload.action.id) {
        const fresh = await claimActionRequest(payload.request);
        if (!fresh) {
          return res.json({ toast: { text: "操作已处理" } });
        }
        const doc = (await ShortUrlModel.findById(payload.action.id)
          .select("userId")
          .lean()
          .exec()) as unknown as ShortUrlRow | null;
        if (!doc || String(doc.userId) !== userId) {
          return res.json({ toast: { text: "未找到该用户的短链" } });
        }
        await ShortUrlModel.deleteOne({ _id: payload.action.id, userId }).exec(); // soft-delete-exempt: Cap 审核面板按用户归属校验后删除短链记录
        const body = await buildShortUrlsPanelBody(userId);
        return res.json({ toast: { text: "短链已删除" }, update: { body } });
      }

      const body = await buildShortUrlsPanelBody(userId);
      return res.json({ body });
    } catch (error) {
      logger.error("[CapPanel] 短链面板异常", { error: error instanceof Error ? error.message : String(error) });
      return res.status(500).json({ error: "Failed to load short URLs panel" });
    }
  },
);

export default router;

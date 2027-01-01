import { type Request, type Response, Router } from "express";
import { requireAdminScope } from "../middleware/adminScope";
import { authenticateAdmin, authenticateSuperAdmin } from "../middleware/auth";
import { auditLog } from "../middleware/auditLog";
import { createLimiter } from "../middleware/routeLimiters";
import { WebhookEventService } from "../services/integrations/webhookEventService";
import { firstString, firstStringOr } from "../utils/httpParam";
import logger from "../utils/logger";

const router = Router();
// R3-04：500 一律回通用文案。这些接口的错误里常带第三方 webhook payload 片段
// （Svix / Resend 的原文与字段名），原文回给前端等于把上游数据泄进浏览器控制台与
// 前端错误上报；服务端仍然记完整错误。
const WEBHOOK_INTERNAL_ERROR = "服务器内部错误，请稍后重试";

const webhookEventReadLimiter = createLimiter({
  name: "webhookEventRead",
  profile: "relaxed",
  category: "admin",
  message: "Webhook event 查询过于频繁，请稍后再试",
});
const webhookEventWriteLimiter = createLimiter({
  name: "webhookEventWrite",
  profile: "verification",
  category: "admin",
  message: "Webhook event 操作过于频繁，请稍后再试",
});

// 事件原文可能带第三方 payload（含令牌 / 用户数据）：列表与详情仅超管可读，统计/分组保留 admin 只读。
router.get("/", webhookEventReadLimiter, authenticateSuperAdmin, async (req: Request, res: Response) => {
  try {
    const page = parseInt(firstStringOr(req.query.page, "1"), 10);
    const pageSize = parseInt(firstStringOr(req.query.pageSize, "20"), 10);
    // 可选过滤：routeKey, type, status
    const routeKeyParam = firstString(req.query.routeKey);
    const provider = firstString(req.query.provider) || undefined;
    const eventId = firstString(req.query.eventId) || undefined;
    const type = firstString(req.query.type) || undefined;
    const status = firstString(req.query.status) || undefined;
    const q = firstString(req.query.q) || undefined;
    const receivedFrom = firstString(req.query.receivedFrom) || undefined;
    const receivedTo = firstString(req.query.receivedTo) || undefined;
    // 支持 routeKey=null 表示未分组
    const routeKey = routeKeyParam === "null" ? null : routeKeyParam || undefined;
    const result = await WebhookEventService.list({
      page,
      pageSize,
      routeKey,
      provider,
      eventId,
      type,
      status,
      q,
      receivedFrom,
      receivedTo,
    });
    res.json({ success: true, ...result });
  } catch (e) {
    logger.error("[WebhookEvents] GET / 失败", e);
    res.status(500).json({ success: false, error: WEBHOOK_INTERNAL_ERROR });
  }
});

// Summary statistics for the management dashboard
router.get("/stats", webhookEventReadLimiter, authenticateAdmin, requireAdminScope, async (_req: Request, res: Response) => {
  try {
    const stats = await WebhookEventService.stats();
    res.json({ success: true, stats });
  } catch (e) {
    logger.error("[WebhookEvents] GET /stats 失败", e);
    res.status(500).json({ success: false, error: WEBHOOK_INTERNAL_ERROR });
  }
});

// Group list by routeKey
router.get("/groups", webhookEventReadLimiter, authenticateAdmin, requireAdminScope, async (_req: Request, res: Response) => {
  try {
    const rows = await WebhookEventService.groups();
    res.json({ success: true, groups: rows });
  } catch (e) {
    logger.error("[WebhookEvents] GET /groups 失败", e);
    res.status(500).json({ success: false, error: WEBHOOK_INTERNAL_ERROR });
  }
});

// Create a test generic webhook event through the same normalization path as /api/webhooks/generic
router.post(
  "/test",
  webhookEventWriteLimiter,
  authenticateSuperAdmin,
  auditLog({ module: "network", action: "webhookEvent.test" }),
  async (req: Request, res: Response) => {
  try {
    const { source, routeKey, payload, status } = req.body || {};
    const selectedSource = firstString(source) || firstString(routeKey) || "generic-test";
    const created = await WebhookEventService.createGeneric(selectedSource, payload || req.body || {}, {
      status: firstString(status) || "testing",
    });
    res.json({ success: true, item: created });
  } catch (e) {
    logger.error("[WebhookEvents] POST /test 失败", e);
    res.status(500).json({ success: false, error: WEBHOOK_INTERNAL_ERROR });
  }
});

// Bulk status update
router.post(
  "/bulk-status",
  webhookEventWriteLimiter,
  authenticateSuperAdmin,
  auditLog({ module: "network", action: "webhookEvent.bulkStatus" }),
  async (req: Request, res: Response) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((id: unknown): id is string => typeof id === "string") : [];
    const status = firstString(req.body?.status);
    if (!status) return res.status(400).json({ success: false, error: "Invalid status" });
    const result = await WebhookEventService.bulkUpdateStatus(ids, status);
    res.json({ success: true, ...result });
  } catch (e) {
    logger.error("[WebhookEvents] POST /bulk-status 失败", e);
    res.status(500).json({ success: false, error: WEBHOOK_INTERNAL_ERROR });
  }
});

// Bulk delete
router.post(
  "/bulk-delete",
  webhookEventWriteLimiter,
  authenticateSuperAdmin,
  auditLog({
    module: "network",
    action: "webhookEvent.bulkDelete",
    extractDetail: (req) => ({ count: Array.isArray(req.body?.ids) ? req.body.ids.length : 0 }),
  }),
  async (req: Request, res: Response) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((id: unknown): id is string => typeof id === "string") : [];
    const result = await WebhookEventService.bulkRemove(ids);
    res.json({ success: true, ...result });
  } catch (e) {
    logger.error("[WebhookEvents] POST /bulk-delete 失败", e);
    res.status(500).json({ success: false, error: WEBHOOK_INTERNAL_ERROR });
  }
});

// Get by id
router.get("/:id", webhookEventReadLimiter, authenticateSuperAdmin, async (req: Request, res: Response) => {
  try {
    const id = firstString(req.params.id);
    if (!id) return res.status(400).json({ success: false, error: "Invalid ID" });
    const item = await WebhookEventService.get(id);
    if (!item) return res.status(404).json({ success: false, error: "Not Found" });
    res.json({ success: true, item });
  } catch (e) {
    logger.error("[WebhookEvents] GET /:id 失败", e);
    res.status(500).json({ success: false, error: WEBHOOK_INTERNAL_ERROR });
  }
});

// Update status only
router.patch(
  "/:id/status",
  webhookEventWriteLimiter,
  authenticateSuperAdmin,
  auditLog({
    module: "network",
    action: "webhookEvent.updateStatus",
    extractTarget: (req) => ({ targetId: req.params.id }),
  }),
  async (req: Request, res: Response) => {
  try {
    const id = firstString(req.params.id);
    const status = firstString(req.body?.status);
    if (!id) return res.status(400).json({ success: false, error: "Invalid ID" });
    if (!status) return res.status(400).json({ success: false, error: "Invalid status" });
    const updated = await WebhookEventService.updateStatus(id, status);
    if (!updated) return res.status(404).json({ success: false, error: "Not Found" });
    res.json({ success: true, item: updated });
  } catch (e) {
    logger.error("[WebhookEvents] PATCH /:id/status 失败", e);
    res.status(500).json({ success: false, error: WEBHOOK_INTERNAL_ERROR });
  }
});

// Replay a stored event into a new record for re-processing/auditing
router.post(
  "/:id/replay",
  webhookEventWriteLimiter,
  authenticateSuperAdmin,
  auditLog({
    module: "network",
    action: "webhookEvent.replay",
    extractTarget: (req) => ({ targetId: req.params.id }),
  }),
  async (req: Request, res: Response) => {
  try {
    const id = firstString(req.params.id);
    if (!id) return res.status(400).json({ success: false, error: "Invalid ID" });
    const item = await WebhookEventService.replay(id, {
      status: firstString(req.body?.status),
      note: firstString(req.body?.note),
    });
    if (!item) return res.status(404).json({ success: false, error: "Not Found" });
    res.json({ success: true, item });
  } catch (e) {
    logger.error("[WebhookEvents] POST /:id/replay 失败", e);
    res.status(500).json({ success: false, error: WEBHOOK_INTERNAL_ERROR });
  }
});

// Create (manual add)
router.post(
  "/",
  webhookEventWriteLimiter,
  authenticateSuperAdmin,
  auditLog({ module: "network", action: "webhookEvent.create" }),
  async (req: Request, res: Response) => {
  try {
    const created = await WebhookEventService.create(req.body);
    res.json({ success: true, item: created });
  } catch (e) {
    logger.error("[WebhookEvents] POST / 失败", e);
    res.status(500).json({ success: false, error: WEBHOOK_INTERNAL_ERROR });
  }
});

// Update
router.put(
  "/:id",
  webhookEventWriteLimiter,
  authenticateSuperAdmin,
  auditLog({
    module: "network",
    action: "webhookEvent.update",
    extractTarget: (req) => ({ targetId: req.params.id }),
  }),
  async (req: Request, res: Response) => {
  try {
    const id = firstString(req.params.id);
    if (!id) return res.status(400).json({ success: false, error: "Invalid ID" });
    const updated = await WebhookEventService.update(id, req.body);
    if (!updated) return res.status(404).json({ success: false, error: "Not Found" });
    res.json({ success: true, item: updated });
  } catch (e) {
    logger.error("[WebhookEvents] PUT /:id 失败", e);
    res.status(500).json({ success: false, error: WEBHOOK_INTERNAL_ERROR });
  }
});

// Delete
router.delete(
  "/:id",
  webhookEventWriteLimiter,
  authenticateSuperAdmin,
  auditLog({
    module: "network",
    action: "webhookEvent.delete",
    extractTarget: (req) => ({ targetId: req.params.id }),
  }),
  async (req: Request, res: Response) => {
  try {
    const id = firstString(req.params.id);
    if (!id) return res.status(400).json({ success: false, error: "Invalid ID" });
    await WebhookEventService.remove(id);
    res.json({ success: true });
  } catch (e) {
    logger.error("[WebhookEvents] DELETE /:id 失败", e);
    res.status(500).json({ success: false, error: WEBHOOK_INTERNAL_ERROR });
  }
});

export default router;

import { type Request, type Response, Router } from "express";
import { requireAdminScope } from "../middleware/adminScope";
import { authenticateAdmin, authenticateSuperAdmin } from "../middleware/auth";
import {
  type AuditLogQueryParams,
  AuditLogService,
  getAuditFallbackStatus,
  replayAuditFallbackFile,
} from "../services/audit/auditLogService";
import {
  buildSubjectTimeline,
  compareAuditWindows,
  drilldownByRequestId,
  getAuditHubOverview,
} from "../services/audit/observabilityHubService";
import {
  queryUnifiedAuditLogs,
  queryUnifiedSecurityEvents,
  queryUnifiedTelemetryEvents,
  queryUnifiedWebhookEvents,
} from "../services/audit/unifiedLogQueryService";
import { firstString } from "../utils/httpParam";
import logger from "../utils/logger";
import { requireSecuritySession } from "../utils/securitySession";

const router = Router();

router.use(authenticateAdmin, requireAdminScope);

function buildAuditLogQuery(req: Request): AuditLogQueryParams {
  return {
    page: Number(firstString(req.query.page)),
    pageSize: Number(firstString(req.query.pageSize)),
    requestId: firstString(req.query.requestId),
    module: firstString(req.query.module),
    action: firstString(req.query.action),
    userId: firstString(req.query.userId),
    username: firstString(req.query.username),
    role: firstString(req.query.role),
    result: firstString(req.query.result),
    startDate: firstString(req.query.startDate),
    endDate: firstString(req.query.endDate),
    keyword: firstString(req.query.keyword),
    method: firstString(req.query.method),
    path: firstString(req.query.path),
    ip: firstString(req.query.ip),
    targetId: firstString(req.query.targetId),
    targetName: firstString(req.query.targetName),
    statusCode: firstString(req.query.statusCode),
    minDurationMs: firstString(req.query.minDurationMs),
    maxDurationMs: firstString(req.query.maxDurationMs),
    sort: firstString(req.query.sort) === "asc" ? "asc" : "desc",
    // 否选：排除探活/轮询与遥测上报这类噪音，语法见 utils/pathExclusions.ts。
    exclude: firstString(req.query.exclude),
  };
}

// 获取前端可用的审计能力范围
router.get("/meta", (_req: Request, res: Response) => {
  res.json({ success: true, ...AuditLogService.getCapabilities() });
});

// ── 统一查询共享处理器（同时挂 /unified* 与 /hub/unified*，使仅授 audit-hub 的管理员也能完整使用大屏） ──
const handleUnifiedAudit = async (req: Request, res: Response) => {
  try {
    const rawSources = firstString(req.query.sources);
    const sources = rawSources ? rawSources.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
    const result = await queryUnifiedAuditLogs({
      sources,
      includeForensic: (req as any).user?.role === "superadmin",
      action: firstString(req.query.action),
      actorId: firstString(req.query.actorId),
      requestId: firstString(req.query.requestId),
      startDate: firstString(req.query.startDate),
      endDate: firstString(req.query.endDate),
      limit: Number(firstString(req.query.limit)),
    });
    res.json({ success: true, ...result });
  } catch (error) {
    logger.error("[AuditLog] 统一审计查询失败:", error);
    res.status(500).json({ success: false, error: "统一审计查询失败" });
  }
};

const handleUnifiedSecurity = async (req: Request, res: Response) => {
  try {
    const result = await queryUnifiedSecurityEvents({
      userId: firstString(req.query.userId),
      ip: firstString(req.query.ip),
      fingerprint: firstString(req.query.fingerprint),
      eventType: firstString(req.query.eventType),
      startDate: firstString(req.query.startDate),
      endDate: firstString(req.query.endDate),
      limit: Number(firstString(req.query.limit)),
    });
    res.json({ success: true, ...result });
  } catch (error) {
    logger.error("[AuditLog] 统一安全事件时间线查询失败:", error);
    res.status(500).json({ success: false, error: "查询安全事件时间线失败" });
  }
};

const handleUnifiedWebhooks = async (req: Request, res: Response) => {
  try {
    const result = await queryUnifiedWebhookEvents({
      provider: firstString(req.query.provider),
      type: firstString(req.query.type),
      status: firstString(req.query.status),
      startDate: firstString(req.query.startDate),
      endDate: firstString(req.query.endDate),
      limit: Number(firstString(req.query.limit)),
    });
    res.json({ success: true, ...result });
  } catch (error) {
    logger.error("[AuditLog] 统一 Webhook 事件查询失败:", error);
    res.status(500).json({ success: false, error: "查询 Webhook 事件失败" });
  }
};

const handleUnifiedTelemetry = async (req: Request, res: Response) => {
  try {
    const result = await queryUnifiedTelemetryEvents({
      traceId: firstString(req.query.traceId),
      startDate: firstString(req.query.startDate),
      endDate: firstString(req.query.endDate),
      limit: Number(firstString(req.query.limit)),
    });
    res.json({ success: true, ...result });
  } catch (error) {
    logger.error("[AuditLog] 统一遥测事件查询失败:", error);
    res.status(500).json({ success: false, error: "查询遥测事件失败" });
  }
};

router.get("/unified", handleUnifiedAudit);
router.get("/unified/security-timeline", handleUnifiedSecurity);
router.get("/unified/webhooks", handleUnifiedWebhooks);
router.get("/unified/telemetry", handleUnifiedTelemetry);

// ── Phase 4：聚合观测大屏、对比查看、链路下钻、主体时间线、兜底重放 ──
router.get("/hub/unified", handleUnifiedAudit);
router.get("/hub/unified/security-timeline", handleUnifiedSecurity);
router.get("/hub/unified/webhooks", handleUnifiedWebhooks);
router.get("/hub/unified/telemetry", handleUnifiedTelemetry);

router.get("/hub/overview", async (req: Request, res: Response) => {
  try {
    const windowHours = Number(firstString(req.query.windowHours));
    const overview = await getAuditHubOverview({
      windowHours: Number.isFinite(windowHours) && windowHours > 0 ? windowHours : 24,
      includeForensic: (req as any).user?.role === "superadmin",
    });
    res.json({ success: true, ...overview });
  } catch (error) {
    logger.error("[AuditHub] 获取聚合大屏总览失败:", error);
    res.status(500).json({ success: false, error: "获取聚合大屏总览失败" });
  }
});

router.get("/hub/compare", async (req: Request, res: Response) => {
  try {
    const comparison = await compareAuditWindows({
      aStart: firstString(req.query.aStart),
      aEnd: firstString(req.query.aEnd),
      bStart: firstString(req.query.bStart),
      bEnd: firstString(req.query.bEnd),
      includeForensic: (req as any).user?.role === "superadmin",
    });
    res.json({ success: true, ...comparison });
  } catch (error) {
    logger.error("[AuditHub] 时间窗对比查询失败:", error);
    res.status(500).json({ success: false, error: "时间窗对比查询失败" });
  }
});

router.get("/hub/drilldown/:requestId", async (req: Request, res: Response) => {
  try {
    const requestId = Array.isArray(req.params.requestId) ? req.params.requestId[0] : req.params.requestId;
    const result = await drilldownByRequestId(requestId, {
      limit: Number(firstString(req.query.limit)),
    });
    res.json({ success: true, ...result });
  } catch (error) {
    logger.error("[AuditHub] requestId 链路下钻失败:", error);
    res.status(500).json({ success: false, error: "链路下钻失败" });
  }
});

router.get("/hub/subject-timeline", async (req: Request, res: Response) => {
  try {
    const rawScope = firstString(req.query.scope);
    const scope = rawScope === "ip" || rawScope === "fingerprint" ? rawScope : "user";
    const result = await buildSubjectTimeline({
      scope,
      value: firstString(req.query.value) ?? "",
      startDate: firstString(req.query.startDate),
      endDate: firstString(req.query.endDate),
      includeForensic: (req as any).user?.role === "superadmin",
      limit: Number(firstString(req.query.limit)),
    });
    res.json({ success: true, ...result });
  } catch (error) {
    logger.error("[AuditHub] 主体时间线查询失败:", error);
    res.status(500).json({ success: false, error: "查询主体时间线失败" });
  }
});

router.get("/hub/fallback", async (_req: Request, res: Response) => {
  try {
    const status = await getAuditFallbackStatus();
    res.json({ success: true, fallback: status });
  } catch (error) {
    logger.error("[AuditHub] 读取兜底文件状态失败:", error);
    res.status(500).json({ success: false, error: "读取兜底文件状态失败" });
  }
});

router.post(
  "/hub/fallback/replay",
  authenticateSuperAdmin,
  requireSecuritySession,
  async (req: Request, res: Response) => {
    try {
      const maxEntries = Number((req.body as { maxEntries?: unknown } | undefined)?.maxEntries);
      const result = await replayAuditFallbackFile({
        maxEntries: Number.isFinite(maxEntries) && maxEntries > 0 ? maxEntries : undefined,
      });
      res.json({ success: true, result });
    } catch (error) {
      logger.error("[AuditHub] 兜底审计重放失败:", error);
      res.status(500).json({ success: false, error: "兜底审计重放失败" });
    }
  },
);

// 获取统计信息（可按当前筛选条件收敛）
router.get("/stats", async (req: Request, res: Response) => {
  try {
    const stats = await AuditLogService.getStats(buildAuditLogQuery(req));
    res.json({ success: true, ...stats });
  } catch (error) {
    logger.error("[AuditLog] 获取统计失败:", error);
    res.status(500).json({ success: false, error: "获取审计统计失败" });
  }
});

// 导出当前筛选范围内的审计日志
router.get("/export", async (req: Request, res: Response) => {
  try {
    const exported = await AuditLogService.exportCsv(buildAuditLogQuery(req));
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${exported.filename}"`);
    res.setHeader("X-Audit-Log-Export-Count", String(exported.count));
    res.setHeader("X-Audit-Log-Export-Max-Rows", String(exported.maxRows));
    res.send(`\uFEFF${exported.csv}`);
  } catch (error) {
    logger.error("[AuditLog] 导出失败:", error);
    res.status(500).json({ success: false, error: "导出审计日志失败" });
  }
});

// 查询审计日志（分页 + 筛选）
router.get("/", async (req: Request, res: Response) => {
  try {
    const result = await AuditLogService.query(buildAuditLogQuery(req));
    res.json({ success: true, ...result });
  } catch (error) {
    logger.error("[AuditLog] 查询失败:", error);
    res.status(500).json({ success: false, error: "查询审计日志失败" });
  }
});

export default router;

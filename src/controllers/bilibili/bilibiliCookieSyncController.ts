import type { NextFunction, Request, Response } from "express";
import { asAuthenticatedRequest } from "../../types/authRequest";
import { config } from "../../config/config";
import { getClientIP } from "../../utils/ipUtils";
import { AuditLogService } from "../../services/audit/auditLogService";
import logger from "../../utils/logger";
import {
  BilibiliCookieSyncError,
  destroyVault,
  fetchVaultForDevice,
  getVaultSummary,
  heartbeatDevice,
  listDevices,
  normalizeDeviceId,
  revokeDevice,
  upsertVault,
} from "../../services/bilibili/bilibiliCookieSyncService";
import {
  BilibiliExtensionBundleError,
  buildExtensionZip,
  extensionDownloadFilename,
  resolveExtensionConfig,
} from "../../services/bilibili/bilibiliExtensionBundle";
import { RuntimeConfigService } from "../../services/runtimeConfig/runtimeConfigService";

/**
 * 跨设备 B 站登录态同步的 HTTP 层。
 *
 * 三条纪律：
 *   1. 明文 Cookie 只在 `/fetch` 的响应体里出现一次，且响应带 `Cache-Control: no-store`；
 *      其它接口（摘要、设备列表、审计、日志）一律只回脱敏值与计数。
 *   2. 审计用 `AuditLogService.log` 手写，`detail` 只放计数/设备名/脱敏 UID。
 *      通用 `auditLog` 中间件会把响应体抄进 60 天保留的审计库，所以这条子树在路由层就
 *      调了 `suppressAuditPayloadCapture`（见 routes/bilibiliCookieSyncRoutes.ts 顶部）。
 *   3. 错误统一带稳定 `code`：扩展靠 `BILIBILI_DEVICE_REVOKED` 与 401 触发「清空本地 Cookie」。
 */

function getUserId(req: Request): string {
  const authed = asAuthenticatedRequest(req);
  const userId = authed.auth?.user.id || authed.user?.id;
  if (!userId) throw new BilibiliCookieSyncError("未登录", "BILIBILI_AUTH_REQUIRED", 401);
  return userId;
}

function requireOAuthContext(req: Request): { tokenId: string; clientId: string } {
  const context = asAuthenticatedRequest(req).oauthToken;
  if (!context?.tokenId) {
    throw new BilibiliCookieSyncError("扩展请求必须使用 Synapse OAuth 凭据", "BILIBILI_OAUTH_REQUIRED", 401);
  }
  return { tokenId: context.tokenId, clientId: context.clientId };
}

function deviceContext(req: Request, oauth: { tokenId: string; clientId: string }) {
  const rawDeviceId = req.get("x-device-id") ?? req.body?.deviceId;
  return {
    userId: getUserId(req),
    deviceId: normalizeDeviceId(rawDeviceId),
    deviceLabel: String(req.get("x-device-label") ?? req.body?.deviceLabel ?? "").slice(0, 64),
    ip: getClientIP(req),
    userAgent: String(req.headers["user-agent"] ?? "unknown").slice(0, 160),
    oauthTokenId: oauth.tokenId,
    oauthClientId: oauth.clientId,
  };
}

function audit(req: Request, input: {
  action: string;
  result: "success" | "failure";
  detail: Record<string, unknown>;
  errorMessage?: string;
  targetId?: string;
}): void {
  const authed = asAuthenticatedRequest(req);
  void AuditLogService.log({
    requestId: req.requestId,
    userId: authed.user?.id || "unknown",
    username: authed.user?.username || "unknown",
    role: authed.user?.role || "unknown",
    action: input.action,
    module: "privacy",
    targetId: input.targetId,
    result: input.result,
    errorMessage: input.errorMessage,
    // 只记计数与脱敏后的标识：这份表 60 天可导出，永远不该出现 Cookie 原文。
    detail: input.detail,
    ip: getClientIP(req),
    userAgent: String(req.headers["user-agent"] ?? "unknown").slice(0, 160),
    path: (req.originalUrl || req.path || "").split("?")[0],
    method: req.method,
  });
}

function sendError(res: Response, error: unknown): void {
  if (error instanceof BilibiliCookieSyncError) {
    res.status(error.statusCode).json({ success: false, error: error.message, code: error.code, ...error.details });
    return;
  }
  if (error instanceof BilibiliExtensionBundleError) {
    res.status(error.statusCode).json({ success: false, error: error.message, code: error.code });
    return;
  }
  logger.error("[BilibiliCookieSync] request failed", error);
  res.status(500).json({ success: false, error: "B 站登录态同步服务暂时不可用", code: "BILIBILI_COOKIE_SYNC_INTERNAL_ERROR" });
}

/** POST /upload —— 网页端粘贴 JSON，或主设备扩展上传当前浏览器的 Cookie。 */
export async function uploadCookieVault(req: Request, res: Response): Promise<void> {
  try {
    const userId = getUserId(req);
    const oauth = asAuthenticatedRequest(req).oauthToken;
    const summary = await upsertVault({
      userId,
      payload: req.body?.payload ?? req.body?.cookies ?? req.body?.cookie,
      ip: getClientIP(req),
      userAgent: String(req.headers["user-agent"] ?? "unknown"),
      deviceId: req.get("x-device-id") && /^[A-Za-z0-9._-]{8,64}$/.test(req.get("x-device-id") as string)
        ? (req.get("x-device-id") as string)
        : null,
    });
    audit(req, {
      action: "privacy.bilibiliCookieSyncUpload",
      result: "success",
      detail: {
        cookieCount: summary.cookieCount,
        biliUidMasked: summary.biliUidMasked,
        viaOAuth: Boolean(oauth?.tokenId),
      },
    });
    res.set("Cache-Control", "no-store");
    res.json({ success: true, data: summary });
  } catch (error) {
    audit(req, {
      action: "privacy.bilibiliCookieSyncUpload",
      result: "failure",
      detail: {},
      errorMessage: error instanceof BilibiliCookieSyncError ? error.code : "internal",
    });
    sendError(res, error);
  }
}

/** GET /status —— 云端登录态摘要（不含任何 Cookie 内容）。 */
export async function getCookieVaultStatus(req: Request, res: Response): Promise<void> {
  try {
    res.set("Cache-Control", "no-store");
    res.json({ success: true, data: await getVaultSummary(getUserId(req)) });
  } catch (error) {
    sendError(res, error);
  }
}

/** DELETE /vault —— 一键销毁云端登录态；设备记录保留（设备仍可被单独踢出）。 */
export async function destroyCookieVault(req: Request, res: Response): Promise<void> {
  try {
    const userId = getUserId(req);
    const deleted = await destroyVault(userId);
    audit(req, {
      action: "privacy.bilibiliCookieSyncDestroy",
      result: "success",
      detail: { deleted },
    });
    res.json({ success: true, data: { deleted } });
  } catch (error) {
    audit(req, {
      action: "privacy.bilibiliCookieSyncDestroy",
      result: "failure",
      detail: {},
      errorMessage: error instanceof BilibiliCookieSyncError ? error.code : "internal",
    });
    sendError(res, error);
  }
}

/** GET /devices —— 当前账号已授权同步的异地设备。 */
export async function listCookieSyncDevices(req: Request, res: Response): Promise<void> {
  try {
    res.set("Cache-Control", "no-store");
    res.json({ success: true, data: { devices: await listDevices(getUserId(req)) } });
  } catch (error) {
    sendError(res, error);
  }
}

/** POST /devices/:deviceId/revoke —— 远程吊销（需安全会话，见路由表）。 */
export async function revokeCookieSyncDevice(req: Request, res: Response): Promise<void> {
  try {
    const userId = getUserId(req);
    const result = await revokeDevice(userId, req.params.deviceId, "user_revoked");
    audit(req, {
      action: "privacy.bilibiliSyncDeviceRevoke",
      result: "success",
      detail: { deviceId: result.deviceId, tokenRevoked: result.tokenRevoked },
      targetId: result.deviceId,
    });
    res.json({ success: true, data: result });
  } catch (error) {
    audit(req, {
      action: "privacy.bilibiliSyncDeviceRevoke",
      result: "failure",
      detail: { deviceId: String(req.params.deviceId || "").slice(0, 64) },
      errorMessage: error instanceof BilibiliCookieSyncError ? error.code : "internal",
    });
    sendError(res, error);
  }
}

/** GET /fetch —— 扩展拉取并注入。只有持 OAuth token 的设备能调。 */
export async function fetchCookieVault(req: Request, res: Response): Promise<void> {
  try {
    const oauth = requireOAuthContext(req);
    const result = await fetchVaultForDevice(deviceContext(req, oauth));
    // no-store：响应体是明文登录凭据，任何中间层缓存都等于把账号交出去。
    res.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.set("Pragma", "no-cache");
    res.set("X-Sync-Fetched-At", result.fetchedAt);
    res.json({ success: true, data: result });
  } catch (error) {
    sendError(res, error);
  }
}

/** POST /heartbeat —— 扩展每 5 分钟一次；已吊销设备返回 401 触发本地清理。 */
export async function heartbeatCookieSyncDevice(req: Request, res: Response): Promise<void> {
  try {
    const oauth = requireOAuthContext(req);
    const { device, vault } = await heartbeatDevice(deviceContext(req, oauth));
    res.set("Cache-Control", "no-store");
    res.json({
      success: true,
      data: {
        deviceId: device.deviceId,
        status: device.status,
        hasVault: vault.hasVault,
        vaultStatus: vault.status,
      },
    });
  } catch (error) {
    sendError(res, error);
  }
}

/** GET /extension/download —— 实时拼装并流式下发扩展 zip。 */
export async function downloadBilibiliExtension(req: Request, res: Response): Promise<void> {
  try {
    const { bilibiliExtension } = RuntimeConfigService.getCachedConfig();
    const bundleConfig = resolveExtensionConfig(bilibiliExtension, config.baseUrl);
    const zip = buildExtensionZip(bundleConfig);
    audit(req, {
      action: "privacy.bilibiliExtensionDownload",
      result: "success",
      detail: { bytes: zip.length },
    });
    res.set("Content-Type", "application/zip");
    res.set("Content-Disposition", `attachment; filename="${extensionDownloadFilename()}"`);
    res.set("Cache-Control", "no-store");
    res.set("Content-Length", String(zip.length));
    res.end(zip);
  } catch (error) {
    audit(req, {
      action: "privacy.bilibiliExtensionDownload",
      result: "failure",
      detail: {},
      errorMessage: error instanceof BilibiliExtensionBundleError ? error.code : "internal",
    });
    sendError(res, error);
  }
}

/** 只用于让类型检查确认中间件签名与本文件导出一致。 */
export type CookieSyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<void>;

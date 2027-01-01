import { Router } from "express";
import { requireAdminScope } from "../middleware/adminScope";
import {
  requireFeatureConsent,
  requireFeatureConsentForAuthenticatedUser,
} from "../middleware/featureConsent";
import { ShortUrlController } from "../controllers/integrations/shortUrlController";
import { apiKeyAuth } from "../middleware/apiKeyAuth";
import { auditLog } from "../middleware/auditLog";
import { adminAuthMiddleware, authenticateSuperAdmin, authMiddlewareV2 as authMiddleware } from "../middleware/auth";
import { optionalAdminAuth, requireAdminOrAnonymous, sessionAdmin } from "../middleware/optionalAdminAuth";
import { createLimiter } from "../middleware/routeLimiters";
import { replayProtection } from "../middleware/replayProtection";
import { mongoose } from "../services/infra/mongoService";
import { ShortUrlService } from "../services/shortUrlStorage/shortUrlService";
import { RuntimeConfigService } from "../services/runtimeConfig/runtimeConfigService";
import { config } from "../config/config";
import { requireSecuritySession } from "../utils/securitySession";
import logger from "../utils/logger";

// 允许的 URL 协议白名单（防止 javascript:/data:/file: 等协议导致的开放重定向）
const ALLOWED_URL_PROTOCOLS = ["http:", "https:"];

function isValidRedirectTarget(target: string): boolean {
  try {
    const url = new URL(target);
    return ALLOWED_URL_PROTOCOLS.includes(url.protocol);
  } catch {
    return false;
  }
}

// 定时安全字符串比较已收敛到 utils/timingSafeCompare（本文件原有的这份用了短路
// `a.length === b.length &&`，会提前返回并泄露长度差异；公共短链口令改走
// RuntimeConfigService.verifyAdminSecurityPassword 后这里不再需要本地副本）。

const router = Router();
const redirectRouter = Router();
const shortUrlApiKeyAuth = apiKeyAuth("shorturl", { required: false });

// 速率限制器（统一 routeLimiters）
const redirectLimiter = createLimiter({
  name: "shorturlRedirect",
  profile: "burst",
  category: "public-api",
  max: 120,
  message: "访问过于频繁，请稍后再试",
});

const userManageLimiter = createLimiter({
  name: "shorturlUserManage",
  profile: "standard",
  category: "public-api",
  message: "操作过于频繁，请稍后再试",
});

const adminLimiter = createLimiter({
  name: "shorturlAdmin",
  profile: "admin",
  category: "admin",
  windowMs: 5 * 60 * 1000,
  max: 50,
  message: "管理员操作过于频繁，请稍后再试",
});

const adminSensitiveLimiter = createLimiter({
  name: "shorturlAdminSensitive",
  profile: "sensitive",
  category: "admin",
  message: "操作过于频繁，请稍后再试",
});

const adminWriteLimiter = createLimiter({
  name: "shorturlAdminWrite",
  profile: "sensitive",
  category: "admin",
  max: 5,
  message: "写入过于频繁，请稍后再试",
});

const publicCreateLimiter = createLimiter({
  name: "shorturlPublicCreate",
  profile: "login",
  category: "public-api",
  max: 5,
  message: "公共短链创建请求过于频繁，请稍后再试",
});

// 防重放保护实例
const replayGuard = replayProtection();

// 用户短链管理（需要登录）—— 字面量路由在参数路由之前注册，避免被 /:code 吞掉
router.get("/shorturls", shortUrlApiKeyAuth, authMiddleware, requireFeatureConsent("shorturl"), userManageLimiter, ShortUrlController.getUserShortUrls);
router.delete("/shorturls/batch", shortUrlApiKeyAuth, authMiddleware, requireFeatureConsent("shorturl"), userManageLimiter, ShortUrlController.batchDeleteShortUrls);
router.delete("/shorturls/:code", shortUrlApiKeyAuth, authMiddleware, requireFeatureConsent("shorturl"), userManageLimiter, ShortUrlController.deleteShortUrl);

// 管理员功能：导出所有短链数据
router.get("/admin/export", authMiddleware, adminAuthMiddleware, requireAdminScope, requireSecuritySession, adminLimiter, ShortUrlController.exportAllShortUrls);

// 管理员功能：删除所有短链数据
router.delete(
  "/admin/deleteall",
  adminLimiter,
  authMiddleware,
  authenticateSuperAdmin,
  requireSecuritySession,
  replayGuard,
  auditLog({ module: "shorturl", action: "shorturl.deleteAll" }),
  ShortUrlController.deleteAllShortUrls,
);

// 管理员功能：导入短链数据
router.post(
  "/admin/import",
  adminLimiter,
  authMiddleware,
  authenticateSuperAdmin,
  requireSecuritySession,
  replayGuard,
  auditLog({ module: "shorturl", action: "shorturl.import", extractDetail: (req) => ({ count: Array.isArray((req as any).body?.items) ? (req as any).body.items.length : undefined }) }),
  ShortUrlController.importShortUrls,
);

// ========== 管理员功能：配置短链 AES_KEY（数据库优先，支持导入/导出加解密）===========
const ShortUrlSettingSchema = new mongoose.Schema(
  {
    key: { type: String, default: "AES_KEY" },
    value: { type: String, required: true },
    updatedAt: { type: Date, default: Date.now },
  },
  { collection: "shorturl_settings" },
);
const ShortUrlSettingModel =
  mongoose.models.ShortUrlSetting || mongoose.model("ShortUrlSetting", ShortUrlSettingSchema);

// 获取 AES_KEY（脱敏显示）
router.get(
  "/admin/aes-key",
  authMiddleware,
  adminAuthMiddleware, requireAdminScope,
  requireSecuritySession,
  adminSensitiveLimiter,
  adminLimiter,
  async (_req, res) => {
    try {
      if (mongoose.connection.readyState !== 1) {
        return res.json({ success: true, aesKey: null });
      }
      const doc: any = await ShortUrlSettingModel.findOne({ key: "AES_KEY" }).lean();
      if (!doc?.value) return res.json({ success: true, aesKey: null });
      const masked = doc.value.length > 8 ? `${doc.value.slice(0, 2)}***${doc.value.slice(-4)}` : "***";
      return res.json({ success: true, aesKey: masked, updatedAt: doc.updatedAt });
    } catch (_e) {
      return res.status(500).json({ success: false, error: "获取 AES_KEY 失败" });
    }
  },
);

// 设置/更新 AES_KEY
router.post(
  "/admin/aes-key",
  adminSensitiveLimiter,
  adminWriteLimiter,
  adminLimiter,
  authMiddleware,
  authenticateSuperAdmin,
  replayGuard,
  auditLog({ module: "shorturl", action: "shorturl.aesKeySet", captureBody: false }),
  requireSecuritySession,
  async (req, res) => {
    try {
      const { value } = req.body || {};
      if (typeof value !== "string" || !value.trim() || value.length > 512) {
        return res.status(400).json({ success: false, error: "无效的 AES_KEY" });
      }
      const now = new Date();
      await ShortUrlSettingModel.findOneAndUpdate(
        { key: "AES_KEY" },
        { value: value.trim(), updatedAt: now },
        { upsert: true },
      );
      return res.json({ success: true });
    } catch (_e) {
      return res.status(500).json({ success: false, error: "保存 AES_KEY 失败" });
    }
  },
);

// 删除 AES_KEY（恢复为仅环境变量或无加密）
router.delete(
  "/admin/aes-key",
  adminSensitiveLimiter,
  adminWriteLimiter,
  adminLimiter,
  authMiddleware,
  authenticateSuperAdmin,
  replayGuard,
  auditLog({ module: "shorturl", action: "shorturl.aesKeyDelete", captureBody: false }),
  requireSecuritySession,
  async (_req, res) => {
    try {
      // 单条运行时配置（AES_KEY），不是用户数据：删除即“恢复到未配置”；走 softDeleteService
      // 会把配置行变成墓碑，让加解密读到一个已删除的设置。
      await ShortUrlSettingModel.deleteOne({ key: "AES_KEY" }); // soft-delete-exempt: 单条运行时配置，非用户数据
      return res.json({ success: true });
    } catch (_e) {
      return res.status(500).json({ success: false, error: "删除 AES_KEY 失败" });
    }
  },
);

// 匿名公共创建短链（显式启用、独立口令、严格限流）；已登录管理员免填口令
router.post(
  "/public/create",
  publicCreateLimiter,
  requireAdminOrAnonymous,
  optionalAdminAuth,
  // 匿名公共创建保持原行为；已登录管理员由 requireAdminOrAnonymous 放行后，仍须满足自己账号下的发布类同意。
  requireFeatureConsentForAuthenticatedUser("shorturl"),
  async (req: any, res: any) => {
  try {
    const { target, customCode, password } = req.body || {};

    if (!config.publicShortUrl.enabled) {
      return res.status(404).json({ error: "公共短链创建未启用" });
    }

    // 管理员走已认证会话放行，不参与口令比对；匿名访问才要求服务密码。
    const adminUser = sessionAdmin(req);

    if (!adminUser) {
      // R3-06：后台保存的服务密码以 bcrypt 哈希存在运行时配置里；
      // 「已启用但无口令」的 503 判据要把哈希也算作已配置。
      const hasPublicShortUrlPassword = await RuntimeConfigService.hasAdminSecurityPassword("publicShortUrlPassword");
      if (!hasPublicShortUrlPassword) {
        return res.status(503).json({ error: "公共短链创建服务未正确配置" });
      }

      if (
        !password ||
        !(await RuntimeConfigService.verifyAdminSecurityPassword("publicShortUrlPassword", String(password)))
      ) {
        return res.status(403).json({ error: "密码错误" });
      }
    }

    // 输入验证
    if (!target || typeof target !== "string") {
      return res.status(400).json({ error: "目标地址不能为空" });
    }

    const trimmedTarget = target.trim();
    if (trimmedTarget.length === 0 || trimmedTarget.length > 2000) {
      return res.status(400).json({ error: "目标地址长度必须在1-2000个字符之间" });
    }

    // 验证URL格式
    try {
      new URL(trimmedTarget);
    } catch {
      return res.status(400).json({ error: "目标地址必须是有效的URL格式" });
    }

    // 验证URL协议（防止 javascript:/data:/file: 等协议的开放重定向）
    if (!isValidRedirectTarget(trimmedTarget)) {
      return res.status(400).json({ error: "目标地址仅支持 http 和 https 协议" });
    }

    let customCodeFinal: string | undefined;
    if (customCode && typeof customCode === "string") {
      const trimmedCode = customCode.trim();
      if (trimmedCode.length < 1 || trimmedCode.length > 200) {
        return res.status(400).json({ error: "自定义短链接码长度必须在1-200个字符之间" });
      }
      if (!/^[a-zA-Z0-9_-]+$/.test(trimmedCode)) {
        return res.status(400).json({ error: "自定义短链接码只能包含字母、数字、连字符和下划线" });
      }
      customCodeFinal = trimmedCode;
    }

    // 统一走 ShortUrlService（含事务、唯一性检查与 URL 修正），不再在路由内手写 Model.create
    try {
      const shortUrl = await ShortUrlService.createShortUrl(
        trimmedTarget,
        adminUser ? adminUser.id : "public",
        adminUser ? adminUser.username : "anonymous",
        { customCode: customCodeFinal },
      );
      return res.json({ success: true, shortUrl });
    } catch (createError: any) {
      if (createError?.statusCode === 409 || createError?.message === "SHORTURL_CODE_TAKEN") {
        return res.status(409).json({ error: "该短链接码已被使用" });
      }
      throw createError;
    }
  } catch (error: any) {
    logger.error("[ShortUrl] 公共短链创建失败:", error);
    return res.status(500).json({ error: "创建失败" });
  }
});

// 短链重定向（公开访问）— 放到最后，避免覆盖 /admin 与 /shorturls 前缀
const reservedShortUrlCodes = new Set(["admin", "shorturls", "public"]);

redirectRouter.get(
  "/:code",
  (req, _res, next) => {
    if (reservedShortUrlCodes.has(String(req.params.code || "").toLowerCase())) {
      return next("route");
    }
    return next();
  },
  redirectLimiter,
  ShortUrlController.redirectToTarget,
);

router.get("/:code", redirectLimiter, ShortUrlController.redirectToTarget);

export const shortUrlRedirectRoutes = redirectRouter;
export default router;

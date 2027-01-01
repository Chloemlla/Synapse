import type { Request, Response } from "express";
import { isSuperAdmin } from "../middleware/auth";
import logger from "../utils/logger";
import { hasValidSecuritySession, requestVerificationToken } from "../utils/securitySession";
import { adminEnvKeyHandlers } from "./admin/adminEnvKeyHandlers";
import { adminMiscHandlers } from "./admin/adminMiscHandlers";
import { adminRuntimeSettingsHandlers } from "./admin/adminRuntimeSettingsHandlers";
import { adminUserHandlers } from "./admin/adminUserHandlers";

/**
 * 管理端控制器门面：按领域拆分为 `controllers/admin/*Handlers.ts`，
 * 这里保持原有 `adminController` 导出形状与所有方法签名不变。
 *
 * 三个超管危险动作（查看密钥明文 / 结束全部安全会话 / 轮换主密钥）在门面层
 * 保留安全会话守卫，确保直接调用控制器时同样受 `hasValidSecuritySession` 约束。
 */
export const adminController = {
  ...adminUserHandlers,
  ...adminMiscHandlers,
  ...adminEnvKeyHandlers,
  ...adminRuntimeSettingsHandlers,

  async revealKey(req: Request, res: Response) {
    if (!req.user || !isSuperAdmin(req)) {
      return res.status(403).json({ success: false, error: "需要超级管理员权限" });
    }
    if (!hasValidSecuritySession(req)) {
      logger.warn("[EnvManager] 查看密钥：安全会话校验失败", {
        userId: req.user.id,
        tokenProvided: requestVerificationToken(req).length > 0,
      });
      return res.status(403).json({ success: false, error: "安全会话无效或已过期，请先建立安全会话" });
    }
    return adminEnvKeyHandlers.revealKey(req, res);
  },

  async endAllSecuritySessions(req: Request, res: Response) {
    if (!req.user || !isSuperAdmin(req)) {
      return res.status(403).json({ success: false, error: "需要超级管理员权限" });
    }
    if (!hasValidSecuritySession(req)) {
      return res.status(403).json({ success: false, error: "安全会话无效或已过期，请先建立安全会话" });
    }
    return adminEnvKeyHandlers.endAllSecuritySessions(req, res);
  },

  async rotateAesKey(req: Request, res: Response) {
    if (!req.user || !isSuperAdmin(req)) {
      return res.status(403).json({ success: false, error: "需要超级管理员权限" });
    }
    if (!hasValidSecuritySession(req)) {
      return res.status(403).json({ success: false, error: "安全会话无效或已过期，请先建立安全会话" });
    }
    return adminEnvKeyHandlers.rotateAesKey(req, res);
  },
};

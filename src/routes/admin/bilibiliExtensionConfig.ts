import { Router, type Response } from "express";
import { auditLog } from "../../middleware/auditLog";
import { authenticateSuperAdmin } from "../../middleware/auth";
import { requireAllowedOriginForWrites } from "../../middleware/corsMiddleware";
import { BilibiliExtensionBundleError } from "../../services/bilibili/bilibiliExtensionBundle";
import { RuntimeConfigService } from "../../services/runtimeConfig/runtimeConfigService";
import logger from "../../utils/logger";

const router = Router();
const settingPath = "/bilibili-extension/setting";

function sendSetting(res: Response) {
  return res.set("Cache-Control", "no-store").json({
    success: true,
    setting: RuntimeConfigService.getBilibiliExtensionSetting(),
  });
}

/**
 * @openapi
 * /admin/bilibili-extension/setting:
 *   get:
 *     summary: 查看 B 站登录态同步扩展的配置状态
 *     responses:
 *       200:
 *         description: 仅返回各字段是否已配置
 *   post:
 *     summary: 更新 B 站登录态同步扩展配置
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             additionalProperties: false
 *             minProperties: 1
 *             properties:
 *               publicKey:
 *                 type: string
 *               clientId:
 *                 type: string
 *               baseUrl:
 *                 type: string
 *             description: 仅修改传入字段；空字符串明确清除该字段。
 *     responses:
 *       200:
 *         description: 已保存并返回配置状态
 *       400:
 *         description: 配置内容无效
 */
// 限流、安全会话均由 /api/admin 挂载层统一校验；这里保留旧设置入口的超管与写请求来源限制。
router.get(settingPath, authenticateSuperAdmin, (_req, res) => sendSetting(res));
router.post(
  settingPath,
  requireAllowedOriginForWrites,
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.bilibili-extension.set", captureBody: false }),
  async (req, res) => {
    try {
      await RuntimeConfigService.setBilibiliExtensionSetting(req.body);
      return sendSetting(res);
    } catch (error) {
      if (error instanceof BilibiliExtensionBundleError) {
        return res.status(error.statusCode).json({ success: false, code: error.code, error: error.message });
      }
      logger.warn("[RuntimeConfig] 保存 B 站扩展配置失败");
      return res.status(503).json({
        success: false,
        code: "BILIBILI_EXTENSION_CONFIG_UNAVAILABLE",
        error: "暂时无法保存扩展配置，请稍后重试",
      });
    }
  },
);

export default router;

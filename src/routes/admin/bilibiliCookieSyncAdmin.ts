import express from "express";
import { authenticateAdmin } from "../../middleware/auth";
import { auditLog } from "../../middleware/auditLog";
import { getDeviceStatistics } from "../../services/bilibili/bilibiliCookieSyncService";
import logger from "../../utils/logger";

/**
 * 管理端：跨设备 B 站登录态同步的聚合视图（页面 /admin/bilibili-data）。
 *
 * 只回脱敏元数据：设备名、脱敏 IP、拉取次数与时间。**没有任何 Cookie 字段**，
 * 也没有解密入口 —— 需要看明文的是另一条超管专用路径
 * （routes/admin/bilibiliCredentials.ts），本文件刻意不提供「顺带解密」的便利。
 *
 * 异常判据：10 分钟内轮询次数 ≥ BILIBILI_FETCH_SUSPICIOUS_THRESHOLD 的设备。
 * 正常扩展 5 分钟一次心跳，短时间高频拉取通常意味着脚本在刷凭据。
 */
const router = express.Router();

/**
 * @openapi
 * /api/admin/bilibili-cookie-sync/devices:
 *   get:
 *     summary: 跨用户同步设备统计（脱敏）
 *     description: 返回设备总数、活跃/吊销计数，以及短时间内高频拉取的设备清单。只含元数据，不含 Cookie。
 *     tags: [Admin]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: 聚合统计
 *       403:
 *         description: 需要管理员权限
 */
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter); in-router copy would split quota
router.get(
  "/bilibili-cookie-sync/devices",
  authenticateAdmin,
  auditLog({
    module: "privacy",
    action: "privacy.bilibiliCookieSyncDeviceStats",
    extractDetail: () => ({ scope: "aggregate-metadata" }),
  }),
  async (_req, res) => {
    try {
      const stats = await getDeviceStatistics();
      res.set("Cache-Control", "no-store");
      res.json({ success: true, data: stats });
    } catch (error) {
      logger.error("[BilibiliCookieSync] device stats failed", error);
      res.status(500).json({ success: false, error: "设备统计暂时不可用", code: "BILIBILI_COOKIE_SYNC_STATS_FAILED" });
    }
  },
);

export default router;

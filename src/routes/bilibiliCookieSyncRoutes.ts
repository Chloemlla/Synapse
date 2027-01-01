import express, { type Request } from "express";
import { authenticateToken } from "../middleware/authenticateToken";
import { requireSecuritySession } from "../utils/securitySession";
import { requireFeatureConsent } from "../middleware/featureConsent";
import { oauthTokenAuth } from "../middleware/oauthTokenAuth";
import { bilibiliCookieSyncLimiter } from "../middleware/routeLimiters";
import {
  destroyCookieVault,
  downloadBilibiliExtension,
  fetchCookieVault,
  getCookieVaultStatus,
  heartbeatCookieSyncDevice,
  listCookieSyncDevices,
  revokeCookieSyncDevice,
  uploadCookieVault,
} from "../controllers/bilibili/bilibiliCookieSyncController";

/**
 * 跨设备 B 站登录态同步（`/api/bilibili-cookie-sync`）。
 *
 * 与既有的 `/api/bilibili-sync`（PiliPlus 搜索记录/设置）是两套数据、两套作用域，互不影响；
 * 这里只新增模型与命名空间，不碰旧表。
 *
 * 鉴权口径：
 *   · 网页端：HttpOnly 会话（authenticateToken）；
 *   · 扩展：OAuth access token（scope `bilibili-cookie-sync`），由 oauthTokenAuth 解出 userId；
 *   · 吊销设备与销毁保险库：额外要求安全会话（requireSecuritySession）——光有长期登录态不够。
 *
 * 审计载荷：整棵子树先置 `__routeAuditEnabled`（全站审计的去重标记），让全局中间件只留
 * method/path/status，请求体里的 Cookie JSON 永远不进 60 天可导出的审计库；
 * 业务审计由控制器手写（只含计数）。
 */
const router = express.Router();

router.use(bilibiliCookieSyncLimiter);
// 与全站审计中间件约定的去重标记（AUDIT_LOG_DEDUP_ROUTE_LOGS）：
// 置位后全局中间件不再把 req.body/resBody 抄进审计库 —— 这里的请求体与响应体都含登录凭据，
// 载荷捕获一旦打开就等于把 Cookie 明文存档 60 天。业务审计由控制器手写（只含计数）。
// 不 import pixel/requestAudit 的同名函数：那是 Pixel 子系统的实现，跨子系统引用会让边界失真。
router.use((req, _res, next) => {
  (req as Request & { __routeAuditEnabled?: boolean }).__routeAuditEnabled = true;
  next();
});
// optional：网页端只带 Cookie JWT；扩展带 Bearer。两种身份最终都落到 req.user.id。
router.use(oauthTokenAuth("bilibili-cookie-sync", { optional: true }));
router.use(authenticateToken);

/**
 * @openapi
 * /api/bilibili-cookie-sync/upload:
 *   post:
 *     summary: 上传 B 站登录态（加密落库）
 *     description: 接受扩展上传的 Cookie 对象数组，或网页端粘贴的 JSON / Cookie 头文本。需要先同意该功能的政策条款。
 *     tags: [BilibiliCookieSync]
 *     security:
 *       - cookieAuth: []
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: 已加密保存，返回脱敏摘要
 *       403:
 *         description: 未同意政策（code=POLICY_CONSENT_REQUIRED）或安全会话缺失
 */
router.post("/upload", requireFeatureConsent("bilibili-cookie-sync"), uploadCookieVault);

/**
 * @openapi
 * /api/bilibili-cookie-sync/status:
 *   get:
 *     summary: 云端登录态摘要
 *     description: 只返回脱敏 UID、Cookie 条数与估算有效期，不含任何 Cookie 内容。
 *     tags: [BilibiliCookieSync]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: 保险库摘要
 */
router.get("/status", getCookieVaultStatus);

/**
 * @openapi
 * /api/bilibili-cookie-sync/vault:
 *   delete:
 *     summary: 销毁云端登录态
 *     description: 删除当前账号的加密 Cookie 记录。需要安全会话。
 *     tags: [BilibiliCookieSync]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: 已删除
 *       403:
 *         description: 安全会话无效或已过期
 */
router.delete("/vault", requireSecuritySession, destroyCookieVault);

/**
 * @openapi
 * /api/bilibili-cookie-sync/devices:
 *   get:
 *     summary: 已授权的同步设备
 *     tags: [BilibiliCookieSync]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: 设备列表（IP 已脱敏）
 */
router.get("/devices", listCookieSyncDevices);

/**
 * @openapi
 * /api/bilibili-cookie-sync/devices/{deviceId}/revoke:
 *   post:
 *     summary: 远程吊销设备
 *     description: 设备标记为已吊销，同时吊销它绑定的 OAuth token 与会话。需要安全会话。
 *     tags: [BilibiliCookieSync]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: deviceId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: 已吊销
 *       404:
 *         description: 设备不存在
 */
router.post("/devices/:deviceId/revoke", requireSecuritySession, revokeCookieSyncDevice);

/**
 * @openapi
 * /api/bilibili-cookie-sync/fetch:
 *   get:
 *     summary: 扩展拉取云端登录态
 *     description: 仅接受 OAuth access token；设备需未被吊销，响应带防重放签名与 no-store。
 *     tags: [BilibiliCookieSync]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: header
 *         name: x-device-id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: 解密后的 Cookie 列表
 *       401:
 *         description: 设备已吊销或缺少 OAuth 凭据
 */
router.get("/fetch", requireFeatureConsent("bilibili-cookie-sync"), fetchCookieVault);

/**
 * @openapi
 * /api/bilibili-cookie-sync/heartbeat:
 *   post:
 *     summary: 扩展心跳
 *     description: 每 5 分钟一次；已吊销设备返回 401，扩展据此清空本地 Cookie。
 *     tags: [BilibiliCookieSync]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: 设备状态与云端摘要
 *       401:
 *         description: 设备已吊销
 */
router.post("/heartbeat", heartbeatCookieSyncDevice);

/**
 * @openapi
 * /api/bilibili-cookie-sync/extension/download:
 *   get:
 *     summary: 下载配套 Chrome 扩展
 *     description: 服务端实时拼装 Manifest V3 扩展 zip（注入固定 key、OAuth client_id 与站点地址）。
 *     tags: [BilibiliCookieSync]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: zip 安装包
 *       503:
 *         description: 扩展尚未配置（缺少扩展公钥或 OAuth 客户端）
 */
router.get("/extension/download", downloadBilibiliExtension);

export default router;

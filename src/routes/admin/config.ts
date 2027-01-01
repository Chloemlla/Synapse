import express from "express";
import { adminController } from "../../controllers/adminController";
import { CDictDonationController } from "../../controllers/cdict/cdictDonationController";
import { cdictUpstreamConfigController } from "../../controllers/cdict/cdictUpstreamConfigController";
import { ttsProviderController } from "../../controllers/tts/ttsProviderController";
import { authenticateSuperAdmin } from "../../middleware/auth";
import { auditLog } from "../../middleware/auditLog";
import { requireAllowedOriginForWrites } from "../../middleware/corsMiddleware";
import { requireSecuritySession } from "../../utils/securitySession";
import bilibiliExtensionConfigRouter from "./bilibiliExtensionConfig";

const router = express.Router();
router.use(bilibiliExtensionConfigRouter);

/**
 * @openapi
 * /admin/envs:
 *   get:
 *     summary: 获取所有环境变量（需要安全会话）
 *     responses:
 *       200:
 *         description: 环境变量列表
 *       403:
 *         description: 缺少有效安全会话，返回 code SECURITY_SESSION_REQUIRED
 */
router.get(
  "/envs",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.envs.read", captureBody: false }),
  // 读也要二次验证：这一份列表就是「系统装了哪些密钥、连了哪套库」的清单，
  // 与写操作同属敏感面。前端 SecurityGate 在验证前不渲染也不发请求，这里是最终判据。
  requireSecuritySession,
  adminController.getEnvs,
);

/**
 * @openapi
 * /admin/envs:
 *   post:
 *     summary: 新增或更新环境变量
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               key:
 *                 type: string
 *               value:
 *                 type: string
 *               desc:
 *                 type: string
 *     responses:
 *       200:
 *         description: 保存结果
 */
router.post(
  "/envs",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  requireAllowedOriginForWrites,
  authenticateSuperAdmin,
  auditLog({ module: "env", action: "env.set", captureBody: false, extractDetail: (req) => ({ key: req.body.key }) }),
  requireSecuritySession,
  adminController.setEnv,
);

/**
 * @openapi
 * /admin/envs/reveal-key:
 *   post:
 *     summary: 验证管理操作口令后查看单一主密钥 AES_KEY 及派生子密钥
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               operationPassword:
 *                 type: string
 *               label:
 *                 type: string
 *     responses:
 *       200:
 *         description: 密钥明文（仅 superadmin + 口令校验通过后）
 */
router.post(
  "/envs/reveal-key",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  requireAllowedOriginForWrites,
  authenticateSuperAdmin,
  auditLog({ module: "env", action: "env.reveal_key", captureBody: false, extractDetail: (req) => ({ label: req.body?.label ?? "all" }) }),
  requireSecuritySession,
  adminController.revealKey,
);

/**
 * @openapi
 * /admin/envs/end-sessions:
 *   post:
 *     summary: 立即结束全站所有安全会话（需当前有效安全会话）
 *     responses:
 *       200:
 *         description: 已撑销的会话数
 */
router.post(
  "/envs/end-sessions",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter)
  requireAllowedOriginForWrites,
  authenticateSuperAdmin,
  auditLog({ module: "env", action: "env.end_security_sessions", captureBody: false }),
  requireSecuritySession,
  adminController.endAllSecuritySessions,
);

/**
 * @openapi
 * /admin/envs/rotate-aes-key:
 *   post:
 *     summary: 轮换主密钥 AES_KEY（需当前有效安全会话；旧密钥转存 AES_KEY_PREV 供解密存量）
 *     responses:
 *       200:
 *         description: 新主密钥指纹与撑销会话数
 */
router.post(
  "/envs/rotate-aes-key",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter)
  requireAllowedOriginForWrites,
  authenticateSuperAdmin,
  auditLog({ module: "env", action: "env.rotate_aes_key", captureBody: false }),
  requireSecuritySession,
  adminController.rotateAesKey,
);

/**
 * @openapi
 * /admin/envs:
 *   delete:
 *     summary: 删除环境变量
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               key:
 *                 type: string
 *     responses:
 *       200:
 *         description: 删除结果
 */
router.delete(
  "/envs",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  requireAllowedOriginForWrites,
  authenticateSuperAdmin,
  auditLog({ module: "env", action: "env.delete", captureBody: false, extractDetail: (req) => ({ key: req.body.key }) }),
  requireSecuritySession,
  adminController.deleteEnv,
);

/**
 * @openapi
 * /admin/envs/delete:
 *   post:
 *     summary: 删除环境变量
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               key:
 *                 type: string
 *     responses:
 *       200:
 *         description: 删除结果
 */
router.post(
  "/envs/delete",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  requireAllowedOriginForWrites,
  authenticateSuperAdmin,
  auditLog({ module: "env", action: "env.delete", captureBody: false, extractDetail: (req) => ({ key: req.body.key }) }),
  requireSecuritySession,
  adminController.deleteEnv,
);

// OutEmail settings management (admin)
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
router.get("/outemail/settings", adminController.getOutemailSettings);
router.post(
  "/outemail/settings",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "email", action: "email.outemail.set", extractDetail: (req) => ({ key: (req as any).body?.key }) }),
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  adminController.setOutemailSetting,
);
router.delete(
  "/outemail/settings",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "email", action: "email.outemail.delete", extractDetail: (req) => ({ key: (req as any).body?.key }) }),
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  adminController.deleteOutemailSetting,
);

// Modlist MODIFY_CODE management (admin)
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
router.get("/modlist/setting", adminController.getModlistSetting);
router.post(
  "/modlist/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.modlist.set", extractDetail: (req) => ({ key: (req as any).body?.key }) }),
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  adminController.setModlistSetting,
);
router.delete(
  "/modlist/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.modlist.delete", extractDetail: (req) => ({ key: (req as any).body?.key }) }),
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  adminController.deleteModlistSetting,
);

// TTS GENERATION_CODE management (admin)
router.get("/tts/setting", adminController.getTtsSetting);
router.post(
  "/tts/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "tts", action: "tts.setting.set", extractDetail: (req) => ({ key: (req as any).body?.key }) }),
  adminController.setTtsSetting,
);
router.delete(
  "/tts/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "tts", action: "tts.setting.delete", extractDetail: (req) => ({ key: (req as any).body?.key }) }),
  adminController.deleteTtsSetting,
);
router.get("/tts/provider", ttsProviderController.getAdminConfig);
router.put(
  "/tts/provider",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({
    module: "tts",
    action: "tts.provider.set",
    extractDetail: (req) => ({ provider: req.body?.provider, defaultModel: req.body?.defaultModel }),
  }),
  ttsProviderController.updateAdminConfig,
);
router.post(
  "/tts/provider/edge-voices/refresh",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({
    module: "tts",
    action: "tts.provider.edgeVoices.refresh",
    captureBody: false,
  }),
  ttsProviderController.refreshEdgeVoices,
);

// Backend email system management (admin)
router.get("/email-system/setting", adminController.getEmailSystemSetting);
router.post(
  "/email-system/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "email", action: "email.system.set", extractDetail: (req) => ({ key: (req as any).body?.key }) }),
  adminController.setEmailSystemSetting,
);
router.delete(
  "/email-system/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "email", action: "email.system.delete", extractDetail: (req) => ({ key: (req as any).body?.key }) }),
  adminController.deleteEmailSystemSetting,
);

// Runtime config management (admin)
router.get("/ipqs/setting", adminController.getIpqsSetting);
router.post(
  "/ipqs/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.ipqs.set", extractDetail: (req) => ({ key: (req as any).body?.key }) }),
  adminController.setIpqsSetting,
);
router.delete(
  "/ipqs/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.ipqs.delete", extractDetail: (req) => ({ key: (req as any).body?.key }) }),
  adminController.deleteIpqsSetting,
);
router.get("/linuxdo/setting", adminController.getLinuxDoSetting);
router.post(
  "/linuxdo/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.linuxdo.set", extractDetail: (req) => ({ key: (req as any).body?.key }) }),
  adminController.setLinuxDoSetting,
);
router.delete(
  "/linuxdo/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.linuxdo.delete", extractDetail: (req) => ({ key: (req as any).body?.key }) }),
  adminController.deleteLinuxDoSetting,
);
router.get("/google-auth/setting", adminController.getGoogleAuthSetting);
router.post(
  "/google-auth/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.google-auth.set", extractDetail: (req) => ({ key: (req as any).body?.key }) }),
  adminController.setGoogleAuthSetting,
);
router.delete(
  "/google-auth/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.google-auth.delete", extractDetail: (req) => ({ key: (req as any).body?.key }) }),
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  adminController.deleteGoogleAuthSetting,
);
router.get("/synapse-android/setting", adminController.getSynapseAndroidSetting);
router.post(
  "/synapse-android/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.synapse-android.set", extractDetail: (req) => ({ key: (req as any).body?.key }) }),
  adminController.setSynapseAndroidSetting,
);
router.delete(
  "/synapse-android/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.synapse-android.delete", extractDetail: (req) => ({ key: (req as any).body?.key }) }),
  adminController.deleteSynapseAndroidSetting,
);
router.get("/cdict-donation/setting", CDictDonationController.getSetting);
router.post(
  "/cdict-donation/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.cdict-donation.set" }),
  CDictDonationController.setSetting,
);
router.delete(
  "/cdict-donation/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.cdict-donation.delete" }),
  CDictDonationController.deleteSetting,
);
router.get("/cdict-donation/claims", CDictDonationController.getClaims);
router.delete(
  "/cdict-donation/claims/:id",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.cdict-donation.claim.delete" }),
  CDictDonationController.deleteClaim,
);
router.get("/deeplx/setting", adminController.getDeepLXSetting);
router.post(
  "/deeplx/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.deeplx.set", extractDetail: (req) => ({ key: (req as any).body?.key }) }),
  adminController.setDeepLXSetting,
);
router.delete(
  "/deeplx/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.deeplx.delete", extractDetail: (req) => ({ key: (req as any).body?.key }) }),
  adminController.deleteDeepLXSetting,
);
router.get("/nexai/setting", adminController.getNexaiSetting);
router.post(
  "/nexai/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.nexai.set", extractDetail: (req) => ({ key: (req as any).body?.key }) }),
  adminController.setNexaiSetting,
);
router.delete(
  "/nexai/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.nexai.delete", extractDetail: (req) => ({ key: (req as any).body?.key }) }),
  adminController.deleteNexaiSetting,
);
// NexAI request-signature middleware config (NEXAI_REQUEST_SIGNING / NEXAI_APP_SIGN_SECRET(_PREV) / NEXAI_SIG_MAX_DRIFT_MS)
router.get("/nexai-signing/setting", adminController.getNexaiSigningSetting);
router.post(
  "/nexai-signing/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.nexai-signing.set", extractDetail: (req) => ({ key: (req as any).body?.key }) }),
  adminController.setNexaiSigningSetting,
);
router.delete(
  "/nexai-signing/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.nexai-signing.delete", extractDetail: (req) => ({ key: (req as any).body?.key }) }),
  adminController.deleteNexaiSigningSetting,
);
// QQ 群纪律机器人控制通道共享密钥 (QQ_GUARD_SIGNING / QQ_GUARD_BOT_TOKEN / QQ_GUARD_SHARED_SECRET)
router.get("/qq-guard-signing/setting", adminController.getQqGuardSigningSetting);
router.post(
  "/qq-guard-signing/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.qq-guard-signing.set", captureBody: false }),
  adminController.setQqGuardSigningSetting,
);
router.delete(
  "/qq-guard-signing/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.qq-guard-signing.delete" }),
  adminController.deleteQqGuardSigningSetting,
);
// proxycheck.io IP 风险查询 + 客户端出口探测 (PROXYCHECK / PROXYCHECK_API_KEY / PROXYCHECK_PUBLIC_API_KEY /
// PROXYCHECK_PAYLOAD_VERIFICATION_KEY / PROXYCHECK_HMAC_SECRET)
router.get("/proxycheck/setting", adminController.getProxycheckSetting);
router.post(
  "/proxycheck/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.proxycheck.set", captureBody: false }),
  adminController.setProxycheckSetting,
);
router.delete(
  "/proxycheck/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.proxycheck.delete" }),
  adminController.deleteProxycheckSetting,
);
// 注册邀请码闸门（REGISTRATION_INVITE_REQUIRED）。只在 env-manager 的「注册邀请码」分区暴露，
// 保存后立即生效；重置回退到部署环境变量 REGISTRATION_INVITE_REQUIRED（未设置则关闭）。
router.get("/registration-invite/setting", adminController.getRegistrationInviteSetting);
router.post(
  "/registration-invite/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.registration-invite.set", captureBody: false }),
  adminController.setRegistrationInviteSetting,
);
router.delete(
  "/registration-invite/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.registration-invite.delete" }),
  adminController.deleteRegistrationInviteSetting,
);
// 工单附件开关（TICKET_ATTACHMENTS）。默认关闭：普通用户只能用附件链接，
// 开启后上传接口才放行（写要超管、读要管理员）；保存后立即生效（多实例 ≤ 10s 收敛）。
router.get("/ticket-attachments/setting", adminController.getTicketAttachmentSetting);
router.post(
  "/ticket-attachments/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.ticket-attachments.set", captureBody: false }),
  adminController.setTicketAttachmentSetting,
);
router.delete(
  "/ticket-attachments/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.ticket-attachments.delete" }),
  adminController.deleteTicketAttachmentSetting,
);
// 首访验证闸门（ENABLE_FIRST_VISIT_VERIFICATION）。只在 env-manager 的「首访验证闸门」分区暴露，
// 保存后立即生效（多实例 ≤ 10s 收敛）；重置回退到部署环境变量 ENABLE_FIRST_VISIT_VERIFICATION（未设置则开启）。
router.get("/first-visit-verification/setting", adminController.getFirstVisitVerificationSetting);
router.post(
  "/first-visit-verification/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.first-visit-verification.set", captureBody: false }),
  adminController.setFirstVisitVerificationSetting,
);
router.delete(
  "/first-visit-verification/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.first-visit-verification.delete" }),
  adminController.deleteFirstVisitVerificationSetting,
);
// Play Integrity 设备证明（MOBILE_TOKEN_INTEGRITY）。升档前必须先把 Google 服务账号配齐，
// 保存后立即生效（多实例 ≤ 10s 收敛）；重置回退到部署环境变量 PLAY_INTEGRITY_*。
router.get("/mobile-token-integrity/setting", adminController.getMobileTokenIntegritySetting);
router.post(
  "/mobile-token-integrity/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "security", action: "security.mobile-token-integrity.set", captureBody: false }),
  adminController.setMobileTokenIntegritySetting,
);
router.delete(
  "/mobile-token-integrity/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "security", action: "security.mobile-token-integrity.delete" }),
  adminController.deleteMobileTokenIntegritySetting,
);
// 风险分级轮换（MOBILE_TOKEN_ROTATION_RISK）。阈值配置，无机密字段，
// 保存后立即生效（多实例 ≤ 10s 收敛）；重置回退到默认的关闭状态。
router.get("/mobile-token-rotation-risk/setting", adminController.getMobileTokenRotationRiskSetting);
router.post(
  "/mobile-token-rotation-risk/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "security", action: "security.mobile-token-rotation-risk.set", captureBody: false }),
  adminController.setMobileTokenRotationRiskSetting,
);
router.delete(
  "/mobile-token-rotation-risk/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "security", action: "security.mobile-token-rotation-risk.delete" }),
  adminController.deleteMobileTokenRotationRiskSetting,
);
// 账户风险聚合与逐步验证（ACCOUNT_RISK / RC-06 / RC-12 / RC-02）。阈值配置、无机密字段，
// 保存后立即生效（多实例 ≤ 10s 收敛）；重置回退到默认值。
router.get("/account-risk/setting", adminController.getAccountRiskSetting);
router.post(
  "/account-risk/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "security", action: "security.account-risk.set", captureBody: false }),
  adminController.setAccountRiskSetting,
);
router.delete(
  "/account-risk/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "security", action: "security.account-risk.delete" }),
  adminController.deleteAccountRiskSetting,
);
// 安全会话（SECURITY_SESSION / RC-40 / RC-41）：TTL 与绑定开关，保存后立即生效。
router.get("/security-session/setting", adminController.getSecuritySessionSetting);
router.post(
  "/security-session/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "security", action: "security.security-session.set", captureBody: false }),
  adminController.setSecuritySessionSetting,
);
router.delete(
  "/security-session/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "security", action: "security.security-session.delete" }),
  adminController.deleteSecuritySessionSetting,
);
// 地区限制（REGION_POLICY / RC-13）：政策文本 → 可执行策略，保存后立即生效。
router.get("/region-policy/setting", adminController.getRegionPolicySetting);
router.post(
  "/region-policy/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "security", action: "security.region-policy.set", captureBody: false }),
  adminController.setRegionPolicySetting,
);
router.delete(
  "/region-policy/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "security", action: "security.region-policy.delete" }),
  adminController.deleteRegionPolicySetting,
);
// Authentication + env-page scope + adminLimiter are supplied by the admin mount.
router.get(
  "/cdict-upstream/setting",
  auditLog({ module: "config", action: "config.cdict-upstream.read", captureBody: false }),
  cdictUpstreamConfigController.getSetting,
);
router.post(
  "/cdict-upstream/setting",
  // codeql[js/missing-rate-limiting] admin subtree rate-limited at mount
  requireAllowedOriginForWrites,
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.cdict-upstream.set", captureBody: false }),
  requireSecuritySession,
  cdictUpstreamConfigController.setSetting,
);
router.delete(
  "/cdict-upstream/setting",
  // codeql[js/missing-rate-limiting] admin subtree rate-limited at mount
  requireAllowedOriginForWrites,
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.cdict-upstream.delete", captureBody: false }),
  requireSecuritySession,
  cdictUpstreamConfigController.deleteSetting,
);

router.get("/cdict-signing/setting", adminController.getCdictSigningSetting);
router.post(
  "/cdict-signing/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.cdict-signing.set", captureBody: false }),
  adminController.setCdictSigningSetting,
);
router.delete(
  "/cdict-signing/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.cdict-signing.delete" }),
  adminController.deleteCdictSigningSetting,
);
router.get("/admin-security/setting", adminController.getAdminSecuritySetting);
router.post(
  "/admin-security/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "security", action: "security.admin-security.set", extractDetail: (req) => ({ key: (req as any).body?.key }) }),
  adminController.setAdminSecuritySetting,
);
router.delete(
  "/admin-security/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "security", action: "security.admin-security.delete", extractDetail: (req) => ({ key: (req as any).body?.key }) }),
  adminController.deleteAdminSecuritySetting,
);

// Project Lumen server-side runtime config (LUMEN_* variables), distinct from
// /lumen-config which manages the client-side PROJECT_LUMEN_* build/CI vars.
router.get("/lumen-server/setting", adminController.getLumenServerSetting);
router.post(
  "/lumen-server/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.lumen-server.set", captureBody: false }),
  adminController.setLumenServerSetting,
);
router.delete(
  "/lumen-server/setting",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "config", action: "config.lumen-server.delete" }),
  adminController.deleteLumenServerSetting,
);

// Webhook Secret management (admin)
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
router.get("/webhook/secret", adminController.getWebhookSecret);
router.post(
  "/webhook/secret",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "security", action: "security.webhook-secret.set", captureBody: false }),
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  adminController.setWebhookSecret,
);
router.delete(
  "/webhook/secret",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "security", action: "security.webhook-secret.delete" }),
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  adminController.deleteWebhookSecret,
);

// Project Lumen config management (admin)
router.get("/lumen-config", adminController.getLumenConfig);
router.post(
  "/lumen-config",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "lumen-config", action: "lumen-config.set", extractDetail: (req) => ({ key: req.body.key }) }),
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  adminController.setLumenConfig,
);
router.delete(
  "/lumen-config",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  (req, res) => {
    // G3-29: body 版删除契约收敛到 path 版，避免同一 handler 两套参数来源
    const key = (req.body as any)?.key;
    if (!key || typeof key !== "string") {
      return res.status(400).json({ error: "缺少 key" });
    }
    res.redirect(308, `/api/admin/lumen-config/${encodeURIComponent(key)}`);
  },
);
router.delete(
  "/lumen-config/:key",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "lumen-config", action: "lumen-config.delete", extractDetail: (req) => ({ key: req.params.key }) }),
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  adminController.deleteLumenConfig,
);
router.post(
  "/lumen-config/sync-github",
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  authenticateSuperAdmin,
  auditLog({ module: "lumen-config", action: "lumen-config.sync-github", extractDetail: () => ({}) }),
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
  adminController.syncLumenConfigGithub,
);

export default router;

import express from "express";
import { adminController } from "../../controllers/adminController";
import {
  deleteBilibiliCookieReport,
  listReports as listBilibiliCookieReports,
  listAccountBindings as listBilibiliAccountBindings,
} from "../../controllers/bilibili/bilibiliCookieReportController";
import { authMiddlewareV2 as authMiddleware, isAdminRole } from "../../middleware/auth";
import { auditLog } from "../../middleware/auditLog";
import { isAdminUserSelfServicePath, requireAdminScope } from "../../middleware/adminScope";
import { requireAdminSecuritySession } from "../../middleware/adminSecurityGate";
import { wsService } from "../../services/ws/wsService";
import accountRiskRouter from "./accountRisk";
import adminScopeRouter from "./adminScope";
import bilibiliCookieSyncAdminRouter from "./bilibiliCookieSyncAdmin";
import bilibiliCredentialsRouter from "./bilibiliCredentials";
import broadcastRouter from "./broadcast";
import clientErrorsRouter from "./clientErrors";
import configRouter from "./config";
import crashReportsRouter from "./crashReports";
import docToolAdminRouter from "./docTool";
import integrationsRouter from "./integrations";
import ipRiskLogsRouter from "./ipRiskLogs";
import legalHoldsRouter from "./legalHolds";
import geoGebraAdminRouter from "./geogebra";
import pixelAdminRouter from "./pixelRoutes";
import mobileTokensRouter from "./mobileTokens";
import overviewRouter from "./overview";
import pageAccessRouter from "./pageAccess";
import policyConsentsRouter from "./policyConsents";
import profileRouter from "./profile";
import qqGuardRouter from "./qqGuard";
import rateLimitsRouter from "./rateLimits";
import registrationInvitesRouter from "./registrationInvites";
import shortlinksRouter from "./shortlinks";
import systemRouter from "./system";
import usersRouter from "./users";
import userDataRouter from "./userData";

const router = express.Router();

// 管理员权限检查中间件
const adminAuthMiddleware = async (req: any, res: any, next: any) => {
  // 允许普通已登录用户访问的用户自助接口（在本路由前缀 /api/admin 下）
  // 注意：这里匹配的是路由内的路径（不含前缀），例如 '/user/profile'
  // 用前缀 startsWith 覆盖，避免新增自助端点时再次漏配。
  // 前缀定义与管理员范围守卫共用一处（middleware/adminScope.ts），不再各写一份。
  if (isAdminUserSelfServicePath(`/api/admin${req.path || ""}`)) {
    return next();
  }

  if (!req.user || !isAdminRole(req.user.role)) {
    return res.status(403).json({ error: "需要管理员权限" });
  }

  // 普通管理员的可用范围由运行时配置的页面授权决定（fail-closed）。
  await requireAdminScope(req, res, next);
};

// 公告读取接口移到最前面，不加任何中间件
router.get("/announcement", adminController.getAnnouncement);

// 其余路由依然加auth
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
router.use(authMiddleware);
router.use(adminAuthMiddleware);

// 管理端统一安全会话门禁：判定顺序是「管理员身份 + 页面授权（上一行）→ 安全会话」。
// 默认拒绝，只放行 OPTIONS 预检、用户自助端点与两个管理员自检端点；新增管理端点自动受保护，
// 不需要每加一个路由就记得补一次 requireSecuritySession（漏配的往往正是密钥/导出类端点）。
router.use(requireAdminSecuritySession);

// 在所有已认证/管理员路由上，若用户被标记为需要上报指纹，则通知前端（带去重 hash）
// 复用 authMiddleware 已加载的 req.user，避免每个请求多打一次数据库
router.use(async (req: any, res: any, next: any) => {
  try {
    const current = req.user;
    if (current && (current as any).requireFingerprint) {
      // 生成去重 hash，前端收到后通过 WS 回传确认，避免与 WS 推送双重触发
      const hash = wsService.notifyFingerprintRequired(current.id, true);
      res.setHeader("X-Require-Fingerprint", "1");
      res.setHeader("X-Fingerprint-Hash", hash);
    }
  } catch (_e) {
    // 静默失败，不影响主流程
  }
  next();
});

// 子路由挂载（按业务领域拆分）
// 页面授权自身：GET /admin-scope/me 对任何管理员开放，其余走超管。
// 必须带 `/admin-scope` 前缀：router 内部只声明了 `/me`、`/setting`，
// 而守卫白名单（middleware/adminScope.ts 的 ADMIN_ANY_ROLE_PREFIXES）与前端调的都是
// `/api/admin/admin-scope/*`。少写这截前缀会让真实路径变成 `/api/admin/me`
// （前端 404、白名单匹配不上），且 `/me` 这种短路径极易与后续新增路由撞车。
router.use("/admin-scope", adminScopeRouter);
// 页面可见性与上下线（仅超管；本页自身不参与授权与下线）。
router.use("/page-access", pageAccessRouter);
router.use(usersRouter);
// 账户数据（用户管理页的「数据」弹窗）：摘要 = 超管；导出 = 超管 + 安全会话。
router.use(userDataRouter);
router.use(configRouter);
router.use(shortlinksRouter);
router.use(profileRouter);
router.use(broadcastRouter);
router.use(registrationInvitesRouter);
router.use(crashReportsRouter);
// 集成健康中心（Webhook / 邮件抑制 / 缓存 / 推荐 / 邀请的聚合视图）
router.use(integrationsRouter);
router.use(qqGuardRouter);
router.use(ipRiskLogsRouter);
// 法律保留与取证（RC-22/35/58）：读 admin + 页面授权，写 superadmin + 安全会话。
router.use("/legal-holds", legalHoldsRouter);
// 账户风险与自动化信号（页面 /admin/account-risk；全部只读，角色判定交给挂载层 + 页面授权）。
router.use(accountRiskRouter);
// 限流 / 配额 / 资源闸门（页面 /admin/rate-limits；全部只读，阈值仍在 env 与运行时配置）。
router.use(rateLimitsRouter);
// 文档转换运维（页面 /admin/doc-tool）：只回元数据，清理需安全会话 + 审计。
router.use("/doc-tool", docToolAdminRouter);
// GeoGebra 工作台诊断（页面 /admin/geogebra；读接口 admin + 页面授权，维护写接口 superadmin）。
router.use(geoGebraAdminRouter);
// 客户端遥测与问题追踪码复盘（页面 /admin/client-errors；读 admin + 页面授权，删除超管）。
router.use("/client-errors", clientErrorsRouter);
// Pixel 任务与 CDK 映射（页面 /admin/pixel；读接口 admin + 页面授权，凭据类写接口 superadmin）。
router.use(pixelAdminRouter);
router.use(mobileTokensRouter);
// Bilibili 凭据解密查看（超管 + 安全会话 + 审计只留计数，见 routes/admin/bilibiliCredentials.ts）。
router.use(bilibiliCredentialsRouter);
// 跨设备同步设备统计（脱敏元数据；页面授权 bilibili-data 覆盖 /api/admin/bilibili-cookie-sync）。
router.use(bilibiliCookieSyncAdminRouter);
// 管理总览的系统级汇总（跨集合计数；默认仅超管，页面授权里可单独放开）。
router.use(overviewRouter);
router.use(policyConsentsRouter);
// 系统级只读运维：Redis 在库数据浏览/快照（超管 + 安全会话，见 routes/admin/system.ts）。
router.use("/system", systemRouter);

// Bilibili Sync 管理（PiliPlus 配置数据）
router.get("/bilibili-sync", (req, res) => adminController.getBilibiliSyncRecords(req, res));
// Login-time cookie reports (device identity, no Synapse account): metadata only, ciphertext never leaves.
router.get("/bilibili-reports", (req, res) => listBilibiliCookieReports(req, res));
// Multi-account bindings (per Synapse user): metadata only, ciphertext never leaves.
router.get("/bilibili-accounts", (req, res) => listBilibiliAccountBindings(req, res));
// Erasure path for the report archive (superadmin + audited, exact triple only).
router.delete(
  "/bilibili-reports/:clientId/:deviceId/:uid",
  auditLog({
    module: "privacy",
    action: "privacy.bilibiliReportDelete",
    extractDetail: (req) => ({ deviceId: req.params?.deviceId, uid: req.params?.uid }),
  }),
  (req, res) => deleteBilibiliCookieReport(req, res),
);
// codeql[js/missing-rate-limiting] admin subtree rate-limited at mount (/api/admin adminLimiter, preTamperModules G11-06); in-router copy would split quota
router.get("/bilibili-sync/:userId/search-records", (req, res) => adminController.getBilibiliSearchRecords(req, res));

export default router;

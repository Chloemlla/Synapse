import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { RouteModule } from "../index";
import { authenticateToken } from "../../middleware/authenticateToken";
import { requireFeatureConsent } from "../../middleware/featureConsent";
import { nexaiRequestSignature } from "../../middleware/nexaiRequestSignature";
import {
  adminLimiter,
  antaLimiter,
  cdkMountLimiter,
  githubBillingLimiter,
  miniapiLimiter,
  modlistMountLimiter,
  nexaiSecurityLimiter,
  statusLimiter,
  transcribeLimiter,
} from "../../middleware/routeLimiters";
import logger from "../../utils/logger";
import antaRoutes from "../antaRoutes";
import bilibiliCookieReportRoutes from "../bilibiliCookieReportRoutes";
import bilibiliCookieSyncRoutes from "../bilibiliCookieSyncRoutes";
import bilibiliSyncRoutes from "../bilibiliSyncRoutes";
import cdictRoutes from "../cdictRoutes";
import cdkRoutes from "../cdkRoutes";
import clientTelemetryRoutes from "../clientTelemetryRoutes";
import coinFlipRoutes from "../coinFlipRoutes";
import commandRoutes from "../commandRoutes";
import compatRoutes from "../compatRoutes";
import dataCollectionAdminRoutes from "../dataCollectionAdminRoutes";
import dataProcessRoutes from "../dataProcessRoutes";
import deeplxPublicRoutes from "../deeplxPublicRoutes";
import deeplxRoutes from "../deeplxRoutes";
import diagnosticsRoutes from "../diagnosticsRoutes";
import docToolRoutes from "../docToolRoutes";
import ecoEnchantsRoutes from "../ecoEnchantsRoutes";
import fbiWantedRoutes from "../fbiWantedRoutes";
import githubBillingRoutes from "../githubBillingRoutes";
import humanCheckRoutes from "../humanCheckRoutes";
import imageDataRoutes from "../imageDataRoutes";
import ipfsRoutes from "../ipfsRoutes";
import ipInfoRoutes from "../ipInfoRoutes";
import ipRiskRoutes from "../ipRiskRoutes";
import lifeRoutes from "../lifeRoutes";
import linuxDoCreditRoutes from "../linuxDoCreditRoutes";
import logRoutes from "../logRoutes";
import lotteryRoutes from "../lotteryRoutes";
import libreChatRoutes from "../libreChatRoutes";
import markdownArticleRoutes from "../markdownArticleRoutes";
import mediaRoutes from "../mediaRoutes";
import mediaToolRoutes from "../mediaToolRoutes";
import miniapiRoutes from "../miniapiRoutes";
import modlistRoutes from "../modlistRoutes";
import networkRoutes from "../networkRoutes";
import nexaiRoutes from "../nexaiRoutes";
import nexaiSecurityRoutes from "../nexaiSecurityRoutes";
import openapiJsonRoutes from "../openapiJsonRoutes";
import passkeyRoutes from "../passkeyRoutes";
import resourceRoutes from "../resourceRoutes";
import socialRoutes from "../socialRoutes";
import tianshiRoutes from "../tianshiRoutes";
import transcribeRoutes from "../transcribeRoutes";
import webhookEventRoutes from "../webhookEventRoutes";
import { assetLinksRoutes, faviconRoutes } from "../siteMetadataRoutes";
import { wellKnownRoutes } from "../wellKnownRoutes";

const antaRequestLogger: RequestHandler = (req: Request, _res: Response, next: NextFunction) => {
  logger.info(`安踏防伪查询请求: ${req.method} ${req.url}`, {
    ip: req.ip,
    userAgent: req.get("User-Agent"),
    productId: req.params?.productId || req.body?.productId || "unknown",
  });
  next();
};

export const postTamperRouteModules: RouteModule[] = [
  {
    name: "command-routes",
    path: "/api/command",
    router: commandRoutes,
    requiresAuth: "mixed",
    rateLimited: true,
    isPublic: "mixed",
    authPolicy: {
      mode: "mixed",
      handlers: ["authenticateToken", "authenticateSuperAdmin"],
      note: "System command operations require JWT authentication and are gated to superadmin at route level (execute/status included).",
    },
    rateLimitPolicy: {
      mode: "route",
      limiters: ["commandLimiter"],
      note: "Each command endpoint applies commandLimiter exactly once inside the router.",
    },
    strictStackCheck: true,
    publicEndpoints: [],
  },
  {
    name: "libre-chat-routes",
    path: "/api/libre-chat",
    router: libreChatRoutes,
    requiresAuth: true,
    rateLimited: true,
    isPublic: false,
    authPolicy: {
      mode: "router",
      handlers: ["authenticateToken"],
      note: "LibreChat 只属于登录账号：router 内统一 enforce JWT/Cookie 登录（authenticateToken），不再接受游客或客户端自选 token；admin 用户/提供方读写（含 delete-all）仍由 admin 子路由内的角色门控约束。",
    },
  },
  {
    name: "client-telemetry-routes",
    path: "/api/client-telemetry",
    router: clientTelemetryRoutes,
    requiresAuth: false,
    rateLimited: true,
    isPublic: true,
    rateLimitPolicy: {
      mode: "router",
      limiters: ["clientTelemetryLimiter"],
      note: "clientTelemetryLimiter is applied inside clientTelemetryRoutes.ts so the batch quota is counted once.",
    },
    securityBypass: {
      // 首访验证未通过时浏览器仍要能上报错误：这正是用户最常卡住的一步。
      ipVerification: {
        value: true,
        reason: "Browser error telemetry must be collectable while the visitor is still blocked at the first-visit verification gate.",
      },
      // 控制台报错文本可能包含引号、尖括号、分号（例如解析失败的 HTML/JSON），WAF 会误判。
      waf: {
        value: true,
        reason: "Console error text legitimately contains quotes/angle brackets; the payload is stored as data and never interpreted.",
      },
    },
  },
  {
    name: "human-check-routes",
    path: "/api/human-check",
    router: humanCheckRoutes,
    requiresAuth: "mixed",
    rateLimited: true,
    isPublic: "mixed",
    authPolicy: {
      mode: "mixed",
      handlers: ["authenticateToken", "adminOnly", "authenticateSuperAdmin"],
      note: "Public nonce and verification endpoints are open; statistics and trace reads are admin-level and trace deletion is gated to superadmin.",
    },
    rateLimitPolicy: {
      mode: "route",
      limiters: ["humanCheckLimiter", "verifyLimiter", "adminLimiter"],
      note: "Human-check routes apply separate bootstrap, verification, and admin route-level limiters.",
    },
    securityBypass: {
      ipVerification: {
        value: true,
        reason: "Human-check bootstrap must be callable before IP verification has established trust.",
      },
    },
  },
  {
    name: "data-collection-admin-routes",
    path: "/api/data-collection/admin",
    router: dataCollectionAdminRoutes,
    requiresAuth: true,
    rateLimited: true,
    isPublic: false,
    authPolicy: {
      mode: "mixed",
      handlers: ["authenticateToken", "authenticateAdmin", "authenticateSuperAdmin"],
      note: "Admin reads (stats, list, raw) are admin-level; creation, deletion, batch-delete, and clear-all writes are gated to superadmin at route level.",
    },
    rateLimitPolicy: {
      mode: "route-module",
      limiters: ["data-collection-limiter"],
      note: "The earlier /api/data-collection limiter module also covers this admin subtree.",
    },
  },
  {
    name: "ipfs-routes",
    path: "/api/ipfs",
    router: ipfsRoutes,
    requiresAuth: "mixed",
    rateLimited: true,
    isPublic: "mixed",
    authPolicy: {
      mode: "mixed",
      handlers: ["authenticateAdmin", "authenticateSuperAdmin"],
      note: "Public upload/download flows are open; settings reads are admin-level and settings writes are gated to superadmin inside the router.",
    },
  },
  {
    name: "network-routes",
    path: "/api/network",
    router: networkRoutes,
    requiresAuth: true,
    rateLimited: true,
    isPublic: false,
    authPolicy: {
      mode: "router",
      handlers: ["apiKeyAuth"],
      note: "Network tools (tcping/ping/speed/portscan/ipquery) require an API Key, OAuth Bearer, or a logged-in session at the router level.",
    },
  },
  {
    name: "data-process-routes",
    path: "/api/data",
    router: dataProcessRoutes,
    requiresAuth: true,
    rateLimited: true,
    isPublic: false,
    authPolicy: {
      mode: "router",
      handlers: ["apiKeyAuth"],
      note: "Data-processing endpoints require an API Key, OAuth Bearer, or a logged-in session at the router level.",
    },
  },
  {
    name: "deeplx-routes",
    path: "/api/deeplx",
    router: deeplxRoutes,
    requiresAuth: true,
    rateLimited: true,
    isPublic: false,
    authPolicy: {
      mode: "router",
      handlers: ["authenticateToken"],
      note: "DeepLX page APIs use a router-wide JWT guard before exposing config or translation actions.",
    },
    strictStackCheck: true,
    publicEndpoints: [],
  },
  {
    name: "deeplx-public-routes",
    path: "/api/public/deeplx",
    router: deeplxPublicRoutes,
    requiresAuth: false,
    rateLimited: true,
    isPublic: true,
    rateLimitPolicy: {
      mode: "route-module",
      limiters: ["deeplx-public-limiter"],
      note: "Public translation API is protected by a dedicated loose limiter.",
    },
  },
  {
    name: "cdict-routes",
    path: "/api/cdict",
    router: cdictRoutes,
    requiresAuth: false,
    rateLimited: true,
    isPublic: true,
    rateLimitPolicy: {
      mode: "route-module",
      limiters: [
        "cdict-ingress-limiter",
        "cdict-limiter",
        "cdict-trusted-limiter",
        "cdict-trusted-upstream-limiter",
        "cdict-trusted-upstream-ip-limiter",
      ],
      note: "CDict client proxy (translation, language list, speech) is public; a high per-IP ingress ceiling protects signature classification, unsigned traffic uses the baseline per-IP limiter, and verified official clients move to per-install buckets with extra ceilings on routes that spend upstream credentials.",
    },
    securityBypass: {
      waf: {
        value: true,
        reason:
          "Arbitrary user text submitted for translation or speech legitimately contains semicolons, braces, backslashes, and angle brackets; the payload is forwarded to the upstream gateway and never interpreted locally.",
      },
    },
  },
  {
    name: "lottery-routes",
    path: "/api/lottery",
    router: lotteryRoutes,
    requiresAuth: true,
    rateLimited: true,
    isPublic: false,
    authPolicy: {
      mode: "mixed",
      handlers: ["authenticateToken", "authenticateSuperAdmin"],
      note: "G10 最小公开面：彩票读接口也要登录（不再对游客开放）；参与需登录；建/改/删轮次在控制器里限超管。",
    },
    rateLimitPolicy: {
      mode: "route",
      limiters: ["lotteryLimiter", "participationLimiter"],
      note: "Lottery routes apply general lottery and stricter participation route-level limiters.",
    },
  },
  {
    name: "coin-flip-routes",
    path: "/api/coin-flip",
    router: coinFlipRoutes,
    requiresAuth: true,
    rateLimited: true,
    isPublic: false,
    authPolicy: {
      mode: "mixed",
      handlers: ["authenticateToken", "authenticateAdmin"],
      note: "G10 最小公开面：抛硬币与结果校验都需登录（原来匿名可投）；列表/统计需 authenticateAdmin。",
    },
    rateLimitPolicy: {
      mode: "route",
      limiters: ["coinFlipLimiter", "coinFlipAdminLimiter"],
      note: "Coin flip routes apply public flip and stricter admin route-level limiters.",
    },
  },
  {
    name: "media-routes",
    path: "/api/media",
    router: mediaRoutes,
    requiresAuth: true,
    rateLimited: true,
    isPublic: false,
    authPolicy: {
      mode: "router",
      handlers: ["apiKeyAuth"],
      note: "Media endpoints require an API Key, OAuth Bearer, or a logged-in session at the router level.",
    },
  },
  {
    name: "markdown-article-routes",
    path: "/api/articles",
    router: markdownArticleRoutes,
    middlewares: [statusLimiter],
    requiresAuth: "mixed",
    rateLimited: true,
    isPublic: "mixed",
    authPolicy: {
      mode: "mixed",
      handlers: ["authenticateToken", "authenticateAdmin", "authenticateSuperAdmin"],
      note: "Public article reads are open; article creation, updates, publishing, and deletion are gated to superadmin inside the router.",
    },
    rateLimitPolicy: {
      mode: "mixed",
      limiters: ["statusLimiter", "adminLimiter"],
      note: "Public article reads use the status limiter at mount; administrator mutations apply the stricter admin limiter inside the router.",
    },
  },
  {
    name: "social-routes",
    path: "/api/social",
    router: socialRoutes,
    requiresAuth: true,
    rateLimited: true,
    isPublic: false,
    authPolicy: {
      mode: "router",
      handlers: ["apiKeyAuth"],
      note: "Social endpoints require an API Key, OAuth Bearer, or a logged-in session at the router level.",
    },
  },
  {
    name: "life-routes",
    path: "/api/life",
    router: lifeRoutes,
    requiresAuth: true,
    rateLimited: true,
    isPublic: false,
    authPolicy: {
      mode: "router",
      handlers: ["apiKeyAuth"],
      note: "Life-tool endpoints require an API Key, OAuth Bearer, or a logged-in session at the router level.",
    },
  },
  {
    name: "log-routes",
    path: "/api",
    router: logRoutes,
    requiresAuth: "mixed",
    rateLimited: true,
    isPublic: "mixed",
    authPolicy: {
      mode: "mixed",
      handlers: ["authenticateToken", "authenticateSuperAdmin"],
      note: "Share upload/query flows use an admin operation password; list/delete/archive administration is gated to superadmin inside the router.",
    },
    rateLimitPolicy: {
      mode: "route",
      limiters: ["logLimiter"],
      note: "LogShare upload, query, list, delete, and archive routes share a dedicated route-level limiter.",
    },
  },
  {
    name: "passkey-routes",
    path: "/api/passkey",
    router: passkeyRoutes,
    requiresAuth: "mixed",
    rateLimited: true,
    isPublic: "mixed",
    authPolicy: {
      mode: "mixed",
      handlers: ["authenticateToken", "authenticateSuperAdmin"],
      note: "User passkey credential flows require JWT; bulk repair and credential-ID fix administration is gated to superadmin inside the router.",
    },
  },
  {
    name: "miniapi-routes",
    path: "/api/miniapi",
    router: miniapiRoutes,
    middlewares: [miniapiLimiter],
    requiresAuth: false,
    rateLimited: true,
    isPublic: true,
  },
  {
    name: "anta-routes",
    path: "/api/anta",
    router: antaRoutes,
    middlewares: [antaLimiter, antaRequestLogger],
    requiresAuth: true,
    rateLimited: true,
    isPublic: false,
    authPolicy: {
      mode: "route",
      handlers: ["authenticateToken"],
      note: "G10 最小公开面：防伪查询/统计/历史全部改为登录后方可访问（原来整棵模块无会话校验）。",
    },
  },
  {
    name: "modlist-routes",
    path: "/api/modlist",
    router: modlistRoutes,
    middlewares: [modlistMountLimiter],
    requiresAuth: true,
    rateLimited: true,
    isPublic: false,
    authPolicy: {
      mode: "mixed",
      handlers: ["authenticateToken", "authenticateSuperAdmin"],
      note: "G10 最小公开面：模组列表读接口从 optional 鉴权改为必须登录；五个写操作仍需已登录超管并写审计日志；共享修改码保留为二次确认。",
    },
    strictStackCheck: true,
  },
  {
    name: "image-data-routes",
    path: "/api/image-data",
    router: imageDataRoutes,
    requiresAuth: true,
    rateLimited: true,
    isPublic: false,
    authPolicy: {
      mode: "route",
      handlers: ["authenticateToken"],
      note: "Every image-data route composes JWT authentication directly at route level.",
    },
    rateLimitPolicy: {
      mode: "route",
      limiters: ["imageDataLimiter"],
      note: "Image-data validation, metadata lookup, and recording routes share a dedicated route-level limiter.",
    },
  },
  {
    name: "resource-routes",
    path: "/api",
    router: resourceRoutes,
    requiresAuth: true,
    rateLimited: true,
    isPublic: false,
    authPolicy: {
      mode: "mixed",
      handlers: ["authenticateToken", "authenticateAdmin", "authenticateSuperAdmin"],
      note: "G10 最小公开面：资源/分类读接口需登录（原来游客可读）；stats 需管理员，CRUD 限超管。",
    },
    // G1-17: 过去没有 rateLimitPolicy，靠 /api 与全部限流模块"作用域重叠"被推断出覆盖；
    // 真实来源是 resourceRoutes.ts 每条路由各自挂的 resourceLimiter.* 子限流器。
    rateLimitPolicy: {
      mode: "route",
      limiters: [
        "resourceLimiter.getResources",
        "resourceLimiter.getCategories",
        "resourceLimiter.stats",
        "resourceLimiter.getById",
        "resourceLimiter.create",
        "resourceLimiter.initTest",
        "resourceLimiter.update",
        "resourceLimiter.delete",
      ],
      note: "resourceRoutes.ts 逐路由挂 resourceLimiter 分组下的独立限流器，没有统一的挂载级或模块级限流。",
    },
  },
  {
    name: "cdk-routes",
    path: "/api/cdks",
    router: cdkRoutes,
    middlewares: [cdkMountLimiter],
    requiresAuth: "mixed",
    rateLimited: true,
    isPublic: "mixed",
    authPolicy: {
      mode: "mixed",
      handlers: ["authenticateToken", "authenticateAdmin", "authenticateSuperAdmin"],
      note: "CDK redeem requires a logged-in session (role comes from req.user, never the body); listing/stats/export reads are admin-level; create, update, batch-delete, delete-all, and KS import writes are gated to superadmin at route level.",
    },
    strictStackCheck: true,
    publicEndpoints: [],
  },
  {
    name: "webhook-event-routes",
    path: "/api/webhook-events",
    router: webhookEventRoutes,
    middlewares: [authenticateToken, adminLimiter],
    requiresAuth: true,
    rateLimited: true,
    isPublic: false,
    authPolicy: {
      mode: "mixed",
      handlers: ["authenticateToken", "authenticateAdmin", "authenticateSuperAdmin"],
      note: "JWT authentication is enforced at mount; event reads are admin-level and bulk-status, bulk-delete, replay, create, update, and delete writes are gated to superadmin at route level.",
    },
    rateLimitPolicy: {
      mode: "mount",
      limiters: ["adminLimiter"],
      note: "Webhook event administration is protected by the admin mount limiter.",
    },
    strictStackCheck: true,
    publicEndpoints: [],
  },
  {
    name: "fbi-wanted-routes",
    path: "/api/fbi-wanted",
    router: fbiWantedRoutes,
    requiresAuth: "mixed",
    rateLimited: true,
    isPublic: "mixed",
    authPolicy: {
      mode: "mixed",
      handlers: ["authenticateToken", "authenticateAdmin", "authenticateSuperAdmin"],
      note: "owner 2026-10-11：/public/* 三个读接口改为**未登录可访**（FBI 通缉信息本身是公开数据，公开信息页不应设注册墙）；管理端读需管理员，CRUD/照片写入限超管（均仍挂 authenticateToken）。未登录可访端点已登记到 publicEndpoints，供治理检查核对。",
    },
    publicEndpoints: ["/public/list", "/public/statistics", "/public/:id"],
    rateLimitPolicy: {
      mode: "route",
      limiters: ["publicLimiter", "adminLimiter", "uploadPhotoLimiter"],
      note: "FBI wanted routes apply separate public, admin, and photo-upload route-level limiters.",
    },
  },
  {
    name: "github-billing-routes",
    path: "/api/github-billing",
    router: githubBillingRoutes,
    middlewares: [githubBillingLimiter],
    requiresAuth: "mixed",
    rateLimited: true,
    isPublic: "mixed",
    authPolicy: {
      mode: "mixed",
      handlers: ["authenticateToken", "authenticateAdmin", "authenticateSuperAdmin"],
      note: "Billing usage and aggregated-usage reads require admin auth; config reads are admin-level and config/cache system writes are gated to superadmin at route level. The legacy /customers path now redirects to the admin-gated /cache/customers.",
    },
    strictStackCheck: true,
    publicEndpoints: ["/customers"],
  },
  {
    name: "linuxdo-credit-routes",
    path: "/api/linuxdo-credit",
    router: linuxDoCreditRoutes,
    requiresAuth: "mixed",
    rateLimited: true,
    isPublic: "mixed",
    authPolicy: {
      mode: "route",
      handlers: ["authMiddleware"],
      note: "Notify endpoints are public for merchant callbacks; recharge/order APIs require JWT.",
    },
    rateLimitPolicy: {
      mode: "router",
      limiters: ["linuxdo-credit-notify", "linuxdo-credit-recharge", "linuxdo-credit-read"],
      note: "LINUX DO Credit routes apply route-level limiters inside the router.",
    },
  },
  {
    name: "ecoenchants-routes",
    path: "/api/ecoenchants",
    router: ecoEnchantsRoutes,
    requiresAuth: "mixed",
    rateLimited: true,
    isPublic: "mixed",
    authPolicy: {
      mode: "route",
      handlers: ["authenticateEcoCustomer", "requireEcoAdmin", "verifyEcoEnchantsDownloadToken"],
      note: "Public license boot endpoints are open; ops registration enforces signed activation tokens; customer, download, and admin branches enforce EcoEnchants-specific JWT/admin/download-token guards.",
    },
    rateLimitPolicy: {
      mode: "route",
      limiters: [
        "ecoenchantsLicenseVerify",
        "ecoenchantsLicenseActivate",
        "ecoenchantsLicenseDeactivate",
        "ecoenchantsTelemetryEvents",
        "ecoenchantsCustomerIp",
        "ecoenchantsCustomer",
        "ecoenchantsDownloadIp",
        "ecoenchantsDownload",
        "ecoenchantsAdminIp",
        "ecoenchantsAdmin",
        "ecoenchantsOpsRegister",
      ],
      note: "The EcoEnchants router applies dedicated route-level IP and authenticated-subject limiters for license, telemetry, customer, download, admin, and ops-registration flows.",
    },
  },
  {
    name: "nexai-routes",
    path: "/api/nexai",
    router: nexaiRoutes,
    middlewares: [nexaiRequestSignature],
    requiresAuth: "mixed",
    rateLimited: true,
    isPublic: "mixed",
    authPolicy: {
      mode: "mixed",
      handlers: ["nexaiRequestSignature", "nexaiAuthRequired", "nexaiAuthOptional"],
      note: "nexaiRequestSignature is mounted for the whole /api/nexai subtree (HMAC request signing; GET exemptions for oauth-config, the GitHub OAuth callback, release manifests, and single-artifact reads). Inside the router, /auth bootstrap and artifact-view routes are open or optional while profile, sync, and artifact management routes require nexaiAuthRequired.",
    },
    rateLimitPolicy: {
      mode: "route",
      limiters: [
        "nexaiAuthLimiter",
        "nexaiLoginLimiter",
        "nexaiRegisterLimiter",
        "nexaiOAuthLimiter",
        "nexaiRefreshLimiter",
        "nexaiProfileLimiter",
        "nexaiSyncLimiter",
        "artifactCreateLimiter",
        "artifactViewLimiter",
        "artifactManageLimiter",
        "releaseManifestLimiter",
      ],
      note: "NexAI routes apply dedicated route-level limiters for auth, OAuth, refresh, profile, sync, release manifests, and artifact flows.",
    },
  },
  {
    name: "bilibili-sync-routes",
    path: "/api/bilibili-sync",
    router: bilibiliSyncRoutes,
    requiresAuth: true,
    rateLimited: true,
    isPublic: false,
    authPolicy: {
      mode: "router",
      handlers: ["oauthTokenAuth", "authenticateToken"],
      note: "Bilibili UID binding and sync routes accept the existing account JWT or a scoped OAuth access token and derive user scope from the authenticated request.",
    },
    rateLimitPolicy: {
      mode: "router",
      limiters: ["bilibiliSyncLimiter"],
      note: "All Bilibili binding and sync operations share the authenticated sync limiter.",
    },
  },
  {
    name: "bilibili-cookie-sync-routes",
    path: "/api/bilibili-cookie-sync",
    router: bilibiliCookieSyncRoutes,
    requiresAuth: true,
    rateLimited: true,
    isPublic: false,
    authPolicy: {
      mode: "router",
      // 只登记挂在 router 上的鉴权中间件：requireSecuritySession 是按路由逐一挂的敏感写守卫
      // （安全会话不是「登录鉴权」，也不在 knownAuthMiddleware 登记表里，声明进来会被
      // route governance 以 auth-handler-unknown 判红，2026-12-08 实际发生）。
      handlers: ["oauthTokenAuth", "authenticateToken"],
      note: "Browser sessions use the HttpOnly JWT; the companion extension uses a scoped OAuth access token (bilibili-cookie-sync). Revoking a device and destroying the vault additionally require the site-wide security session, mounted per-route.",
    },
    rateLimitPolicy: {
      mode: "router",
      limiters: ["bilibiliCookieSyncLimiter"],
      note: "One shared auth-read limiter for the whole subtree prevents splitting quota between status polls and device heartbeats.",
    },
  },
  {
    name: "bilibili-cookie-report-routes",
    path: "/api/bilibili-reports",
    router: bilibiliCookieReportRoutes,
    requiresAuth: false,
    rateLimited: true,
    isPublic: true,
    rateLimitPolicy: {
      mode: "route",
      limiters: ["bilibiliReportLimiter"],
      note: "The cookie report endpoint applies the dedicated bilibiliReportLimiter on the route itself; there is no mount-level limiter for this path."
    },
    securityBypass: {
      ipVerification: {
        value: true,
        reason: "Login cookie reports are filed by app clients that hold no Synapse session and cannot complete an interactive human check; the endpoint only accepts data, is rate limited per device, and every cookie is verified against Bilibili before it is stored.",
      },
    },
  },
  {
    name: "transcribe-user-routes",
    path: "/api/transcribe",
    router: transcribeRoutes,
    middlewares: [authenticateToken, requireFeatureConsent("transcribe"), transcribeLimiter],
    requiresAuth: true,
    rateLimited: true,
    isPublic: false,
    authPolicy: {
      mode: "mount",
      handlers: ["authenticateToken"],
      note: "语音转文本用户页:整棵 /api/transcribe 先过 authenticateToken,router 内再按 req.user 复核任务归属与用户目录作用域;普通登录用户可用,不要求管理员角色。",
    },
    rateLimitPolicy: {
      mode: "mount",
      limiters: ["transcribeLimiter"],
      note: "用户态转写专用 limiter(authRead 档,240/5min),与管理端 adminLimiter 分桶。",
    },
  },
  {
    name: "doc-tool-routes",
    path: "/api/doc-tool",
    router: docToolRoutes,
    middlewares: [authenticateToken],
    requiresAuth: true,
    rateLimited: true,
    isPublic: false,
    authPolicy: {
      mode: "mount",
      handlers: ["authenticateToken"],
      note: "Markdown 批量转换：挂载层只做登录校验，router 内再叠 authenticateAdmin（普通用户一律 403，前端入口也对普通用户隐藏）与 requireFeatureConsent('doc-tool')（管理员仍需先勾选相关政策）。",
    },
    rateLimitPolicy: {
      mode: "route-module",
      limiters: ["doc-tool-limiter"],
      note: "限流由更早注册的限流模块 doc-tool-limiter 承担(同为 /api/doc-tool,authRead 档 120/5min);本模块刻意不再挂一遍,避免同一实例被计两次、把配额分走一半。",
    },
  },
  {
    name: "media-tool-admin-routes",
    path: "/api/admin/media-tool",
    router: mediaToolRoutes,
    middlewares: [authenticateToken],
    requiresAuth: true,
    rateLimited: true,
    isPublic: false,
    authPolicy: {
      mode: "router",
      handlers: ["authenticateToken", "authenticateAdmin", "authenticateSuperAdmin"],
      note: "Media-tool settings/jobs/file administration: all endpoints admin-level; settings writes and job deletion are gated to superadmin at route level.",
    },
    rateLimitPolicy: {
      mode: "mixed",
      limiters: ["adminLimiter"],
      note: "adminLimiter is inherited from the earlier /api/admin mount (Express prefix mounts run for every subpath), so it is intentionally absent from this module's own middlewares array to avoid double-counting the same instance (G11-06).",
    },
  },
  {
    name: "nexai-security-routes",
    path: "/api/nexai",
    router: nexaiSecurityRoutes,
    middlewares: [nexaiRequestSignature, nexaiSecurityLimiter],
    requiresAuth: "mixed",
    rateLimited: true,
    isPublic: "mixed",
    rateLimitPolicy: {
      mode: "mixed",
      limiters: [
        "nexaiSecurityLimiter",
        "nexaiSecurityReportLimiter",
        "nexaiSecurityStatusLimiter",
        "nexaiSecurityAuthLimiter",
        "nexaiSecurityAdminLimiter",
      ],
      note: "NexAI security routes keep the mount limiter and add route-level createLimiter handlers for CodeQL-visible coverage on auth and admin endpoints.",
    },
  },
  {
    name: "diagnostics-routes",
    path: "/api",
    router: diagnosticsRoutes,
    requiresAuth: false,
    rateLimited: true,
    isPublic: true,
    rateLimitPolicy: {
      mode: "route",
      limiters: ["integrityLimiter", "docsTimeoutLimiter", "serverStatusLimiter"],
      note: "Diagnostics and operational endpoints apply dedicated route-level limiters.",
    },
  },
  {
    name: "ip-info-routes",
    path: "/api",
    router: ipInfoRoutes,
    requiresAuth: false,
    rateLimited: true,
    isPublic: true,
    rateLimitPolicy: {
      mode: "route",
      limiters: ["ipQueryLimiter", "ipReportLimiter", "ipLocationLimiter"],
      note: "IP query, report, and location endpoints apply dedicated route-level limiters.",
    },
  },
  {
    name: "ip-risk-routes",
    path: "/api",
    router: ipRiskRoutes,
    // 挂在 /api 下但只服务 /api/ip-risk 一棵子树：必须显式写 scopes，否则治理闸门按
    // 过宽作用域（/api 与所有模块重叠）直接判违规，生产启动即断言失败。
    scopes: ["/api/ip-risk"],
    requiresAuth: false,
    rateLimited: true,
    isPublic: true,
    rateLimitPolicy: {
      mode: "route",
      limiters: ["ipRiskLimiter", "ipProbeLimiter"],
      note: "IP risk lookup uses ipRiskLimiter; origin/IPv6 probe echo and HMAC report use the stricter ipProbeLimiter.",
    },
  },
  {
    name: "librechat-compat-api-routes",
    path: "/api",
    router: compatRoutes,
    requiresAuth: false,
    rateLimited: true,
    isPublic: true,
    rateLimitPolicy: {
      mode: "route",
      limiters: ["lcCompatLimiter"],
      note: "LibreChat compatibility endpoints apply their dedicated route-level limiter.",
    },
  },
  {
    name: "openapi-json-routes",
    path: "/api",
    router: openapiJsonRoutes,
    requiresAuth: true,
    rateLimited: true,
    isPublic: false,
    authPolicy: {
      mode: "router",
      handlers: ["authenticateToken", "adminOnly"],
      note: "OpenAPI spec endpoints share the API docs gate: admin session (cookie or bearer) in production.",
    },
    rateLimitPolicy: {
      mode: "route",
      limiters: ["openapiLimiter"],
      note: "OpenAPI JSON endpoints apply the dedicated route-level OpenAPI limiter.",
    },
  },
  {
    name: "tianshi-routes",
    path: "/api/tianshi",
    router: tianshiRoutes,
    requiresAuth: "mixed",
    rateLimited: true,
    isPublic: "mixed",
    authPolicy: {
      mode: "mixed",
      handlers: ["authenticateToken"],
      note: "组卷/判分/黄历/知识卡/年历/日历订阅对匿名开放（optionalAuthenticateToken 只用于识别登录用户并回写误概念掌握度）；/ask 与 /mastery 在路由上强制 authenticateToken，/ask 另挂 requireFeatureConsent('tianshi-ai')。",
    },
    rateLimitPolicy: {
      mode: "route",
      limiters: ["tianshiLimiter", "tianshiAnswerLimiter", "tianshiAskLimiter"],
      note: "读接口（含 /terms 与 /calendar.ics）共用 tianshiLimiter（IP + 匿名指纹双桶）；提交作答走更紧的 tianshiAnswerLimiter；AI 追问走 tianshiAskLimiter（按账号计，路由上已要求登录）。",
    },
  },
  {
    name: "assetlinks-route",
    path: "/.well-known/assetlinks.json",
    router: assetLinksRoutes,
    requiresAuth: false,
    rateLimited: true,
    isPublic: true,
    rateLimitPolicy: {
      mode: "route",
      limiters: ["frontendLimiter"],
      note: "公开 JSON 走静态资源档（60s / 5000，内存档）：够浏览器与校验器用，又不会被无上限爬虫打爆。",
    },
  },
  {
    name: "openid-configuration-route",
    path: "/.well-known/openid-configuration",
    router: wellKnownRoutes,
    requiresAuth: false,
    rateLimited: false,
    isPublic: true,
  },
  {
    name: "favicon-route",
    path: "/favicon.ico",
    router: faviconRoutes,
    requiresAuth: false,
    rateLimited: true,
    isPublic: true,
    rateLimitPolicy: {
      mode: "route",
      limiters: ["frontendLimiter"],
      note: "favicon 每次都要按角色解析并 302，公开可打，因此按静态资源档限流。",
    },
  },
];

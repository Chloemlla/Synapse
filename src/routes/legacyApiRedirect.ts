import { createHmac, timingSafeEqual } from "node:crypto";
import type { Request, RequestHandler, Response } from "express";
import { KL, deriveSecretHex } from "../config/keyDerivation";
import {
  ADMIN_SPA_MODULE_PATHS,
  FRONTEND_SPA_ROUTE_PATHS,
  FRONTEND_SPA_ROUTE_PREFIX_PATHS,
} from "../generated/adminSpaModulePaths";

const exactReplacements = new Map<string, string>([
  ["/api-docs.json", "/api/openapi.json"],
  ["/openapi.json", "/api/openapi.json"],
  ["/server_status", "/api/server_status"],
  ["/status", "/api/status"],
  ["/ip", "/api/ip"],
  ["/report-ip", "/api/report-ip"],
  ["/ip-location", "/api/ip-location"],
  ["/proxy-test", "/api/proxy-test"],
  ["/timing-test", "/api/timing-test"],
  ["/report-docs-timeout", "/api/report-docs-timeout"],
  ["/lc", "/api/lc"],
  ["/librechat-image", "/api/librechat-image"],
]);

const prefixReplacements: Array<{ from: string; to: string }> = [
  { from: "/auth", to: "/api/auth" },
  { from: "/tts", to: "/api/tts" },
  { from: "/totp", to: "/api/totp" },
  { from: "/passkey", to: "/api/passkey" },
  { from: "/admin", to: "/api/admin" },
  { from: "/command", to: "/api/command" },
  { from: "/data-collection", to: "/api/data-collection" },
  { from: "/data", to: "/api/data" },
  { from: "/deeplx", to: "/api/deeplx" },
  { from: "/media", to: "/api/media" },
  { from: "/social", to: "/api/social" },
  { from: "/life", to: "/api/life" },
  { from: "/network", to: "/api/network" },
  { from: "/ipfs", to: "/api/ipfs" },
  { from: "/librechat", to: "/api/librechat" },
  { from: "/libre-chat", to: "/api/libre-chat" },
  { from: "/turnstile", to: "/api/turnstile" },
  { from: "/human-check", to: "/api/human-check" },
  { from: "/shorturl", to: "/api/shorturl" },
  { from: "/cdks", to: "/api/cdks" },
  { from: "/lottery", to: "/api/lottery" },
  { from: "/resources", to: "/api/resources" },
  { from: "/categories", to: "/api/categories" },
  { from: "/sharelog", to: "/api/sharelog" },
  { from: "/logs", to: "/api/logs" },
  { from: "/tickets", to: "/api/tickets" },
  { from: "/webhook-events", to: "/api/webhook-events" },
  { from: "/webhooks", to: "/api/webhooks" },
  { from: "/github-billing", to: "/api/github-billing" },
  { from: "/apikeys", to: "/api/apikeys" },
  { from: "/email", to: "/api/email" },
  { from: "/outemail", to: "/api/outemail" },
  { from: "/frontend-config", to: "/api/frontend-config" },
  { from: "/policy", to: "/api/policy" },
  { from: "/tamper", to: "/api/tamper" },
  { from: "/miniapi", to: "/api/miniapi" },
  { from: "/anta", to: "/api/anta" },
  { from: "/modlist", to: "/api/modlist" },
  { from: "/image-data", to: "/api/image-data" },
  { from: "/fbi-wanted", to: "/api/fbi-wanted" },
];

// SPA routes under /auth/* that must never be rewritten to /api/auth/*.
// OAuth providers complete into the SPA, which then exchanges tickets via API.
// Match exact paths and trailing-slash variants so Express/proxy normalization
// differences cannot reintroduce the 308/302 callback loop.
const frontendOnlyAuthPathPrefixes = [
  "/auth/linuxdo/callback",
  "/auth/provider/bind",
] as const;

const frontendRoutesWithLegacyApiCollision = new Set<string>([
  "/admin",
  "/admin/lottery",
  "/admin/store",
  "/admin/store/cdks",
  "/admin/store/resources",
  "/admin/users",
  "/fbi-wanted",
  "/github-billing",
  "/librechat",
  "/modlist",
  "/outemail",
]);

// 前端独立页：路径与旧 API 前缀重名（/tts 的旧前缀映射到 /api/tts），但裸路径
// 从来没有旧 API 消费方依赖。只对浏览器整页导航放行给 SPA；带 API 语义的请求
// （无 text/html Accept）仍走 308 → /api/*，老客户端行为不变。
// 新增这类页面时在此登记，且只用精确路径——前缀会让 /tts/generate 这类旧 API
// 调用也被误放行。
// （/tts 现在也在生成清单 FRONTEND_SPA_ROUTE_PATHS 里；保留这份显式登记是为了不依赖
// 生成结果解释意图，删掉也不会改变行为。）
// 政策页额外登记：它是法律文本，未登录访客必须能直接读到正文（注册时还要逐项同意它），
// 不能被「旧 API 还是页面」的选择页拦一道。API 语义的请求仍照常 308 → /api/policy。
const frontendOnlySpaPaths = new Set<string>(["/tts", "/policy"]);

// 生成清单按数组导出，这里换成 Set 做 O(1) 精确查表（每个请求都会走一次）。
const frontendSpaRoutePathSet = new Set<string>(FRONTEND_SPA_ROUTE_PATHS);

const legacyApiChoiceCookieName = "legacyApiNavigationChoice";
const legacyApiFrontendBypassCookieName = "legacyApiFrontendBypass";
const legacyApiChoicePagePath = "/legacy-api-choice";
const legacyApiChoiceQueryParam = "__legacy_api_choice";
const legacyApiRememberQueryParam = "__legacy_api_remember";
const legacyApiChoiceStateQueryParam = "__legacy_api_state";
const persistentChoiceMaxAgeSeconds = 60 * 60 * 24 * 180;
const transientFrontendBypassMaxAgeSeconds = 30;
const choiceStateTtlMs = 10 * 60 * 1000;

type LegacyApiNavigationChoice = "api" | "frontend";

type LegacyApiChoiceStatePayload = {
  from: string;
  api: string;
  exp: number;
};

function hasPathPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function normalizePathname(pathname: string): string {
  if (!pathname) {
    return "/";
  }

  const collapsed = pathname.replace(/\/{2,}/g, "/");
  if (collapsed.length > 1 && collapsed.endsWith("/")) {
    return collapsed.slice(0, -1);
  }
  return collapsed || "/";
}

function resolveLegacyShortUrlApiPath(pathname: string): string | null {
  if (hasPathPrefix(pathname, "/s/admin")) {
    return `/api/shorturl${pathname.slice("/s".length)}`;
  }

  if (hasPathPrefix(pathname, "/s/shorturls")) {
    return `/api/shorturl${pathname.slice("/s".length)}`;
  }

  if (hasPathPrefix(pathname, "/s/public")) {
    return `/api/shorturl${pathname.slice("/s".length)}`;
  }

  return null;
}

export function resolveLegacyApiPath(
  pathname: string,
  opts: { skipPrefixReplacements?: boolean } = {},
): string | null {
  const normalizedPathname = normalizePathname(pathname);

  if (normalizedPathname.startsWith("/api/") || normalizedPathname === "/api") {
    return null;
  }

  // Keep browser OAuth completion pages on the SPA path. Rewriting them to
  // /api/auth/* creates a 308/302 loop with LinuxDoAuthController bounce logic.
  if (frontendOnlyAuthPathPrefixes.some((prefix) => hasPathPrefix(normalizedPathname, prefix))) {
    return null;
  }

  const shortUrlApiPath = resolveLegacyShortUrlApiPath(normalizedPathname);
  if (shortUrlApiPath) {
    return shortUrlApiPath;
  }

  const exactReplacement = exactReplacements.get(normalizedPathname);
  if (exactReplacement) {
    return exactReplacement;
  }

  if (opts.skipPrefixReplacements) {
    return null;
  }

  for (const replacement of prefixReplacements) {
    if (hasPathPrefix(normalizedPathname, replacement.from)) {
      return `${replacement.to}${normalizedPathname.slice(replacement.from.length)}`;
    }
  }

  return null;
}

function getHeaderValue(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value.join(",") : value || "";
}

function isBrowserDocumentNavigation(req: Request): boolean {
  if (req.method !== "GET" && req.method !== "HEAD") return false;

  const accept = getHeaderValue(req.headers.accept).toLowerCase();
  const fetchMode = getHeaderValue(req.headers["sec-fetch-mode"]).toLowerCase();
  const fetchDest = getHeaderValue(req.headers["sec-fetch-dest"]).toLowerCase();

  return accept.includes("text/html") || fetchMode === "navigate" || fetchDest === "document";
}

function getFirstQueryValue(value: unknown): string {
  if (Array.isArray(value)) {
    return typeof value[0] === "string" ? value[0] : "";
  }

  return typeof value === "string" ? value : "";
}

function parseLegacyApiNavigationChoice(value: unknown): LegacyApiNavigationChoice | null {
  const candidate = getFirstQueryValue(value);
  return candidate === "api" || candidate === "frontend" ? candidate : null;
}

function parseCookieHeader(cookieHeader: string | undefined): Map<string, string> {
  const cookies = new Map<string, string>();
  if (!cookieHeader) {
    return cookies;
  }

  for (const part of cookieHeader.split(";")) {
    const separatorIndex = part.indexOf("=");
    if (separatorIndex <= 0) {
      continue;
    }

    const name = part.slice(0, separatorIndex).trim();
    const value = part.slice(separatorIndex + 1).trim();
    if (!name) {
      continue;
    }

    try {
      cookies.set(name, decodeURIComponent(value));
    } catch {
      cookies.set(name, value);
    }
  }

  return cookies;
}

function getRememberedLegacyApiNavigationChoice(req: Request): LegacyApiNavigationChoice | null {
  return parseLegacyApiNavigationChoice(parseCookieHeader(req.headers.cookie).get(legacyApiChoiceCookieName));
}

function hasTransientFrontendBypass(req: Request): boolean {
  return parseCookieHeader(req.headers.cookie).get(legacyApiFrontendBypassCookieName) === "1";
}

function appendCookie(res: Response, name: string, value: string, maxAgeSeconds: number): void {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
  ];

  if (process.env.NODE_ENV === "production") {
    parts.push("Secure");
  }

  res.append("Set-Cookie", parts.join("; "));
}

function setLegacyApiNavigationChoiceCookie(res: Response, choice: LegacyApiNavigationChoice): void {
  appendCookie(res, legacyApiChoiceCookieName, choice, persistentChoiceMaxAgeSeconds);
}

function setTransientFrontendBypassCookie(res: Response): void {
  appendCookie(res, legacyApiFrontendBypassCookieName, "1", transientFrontendBypassMaxAgeSeconds);
}

function clearTransientFrontendBypassCookie(res: Response): void {
  appendCookie(res, legacyApiFrontendBypassCookieName, "", 0);
}

function getCleanOriginalUrl(req: Request): string {
  const url = new URL(req.originalUrl, "http://local.invalid");
  url.searchParams.delete(legacyApiChoiceQueryParam);
  url.searchParams.delete(legacyApiRememberQueryParam);
  url.searchParams.delete(legacyApiChoiceStateQueryParam);
  return `${url.pathname}${url.search}`;
}

function getCanonicalLocation(req: Request, canonicalPath: string): string {
  const url = new URL(req.originalUrl, "http://local.invalid");
  url.pathname = canonicalPath;
  url.searchParams.delete(legacyApiChoiceQueryParam);
  url.searchParams.delete(legacyApiRememberQueryParam);
  url.searchParams.delete(legacyApiChoiceStateQueryParam);
  return `${url.pathname}${url.search}`;
}

function isFrontendRouteWithLegacyApiCollision(pathname: string): boolean {
  return frontendRoutesWithLegacyApiCollision.has(pathname);
}

// 现代 /admin 面板的 SPA 模块页。清单是生成的（scripts/generate-admin-spa-paths.js），
// 数据源就是 frontend/src/components/admin/adminModules.tsx 的 ADMIN_MODULE_LOADERS：
// 新增模块页只要登记 loader，路径清单自动补齐，不必再手改这里。
// 这些路径从未在非 /api 前缀下提供可书签内容，浏览器深链时不存在「旧 API vs 页面」
// 歧义，应直接交给 SPA；命中此清单的文档导航若不放行，会被上方
// /admin → /api/admin 前缀映射 308 整页跳到 API 路径。
function isFrontendAdminModulePath(pathname: string): boolean {
  return ADMIN_SPA_MODULE_PATHS.some((prefix) => hasPathPrefix(pathname, prefix));
}

// 其余全部前端路由，同样由 scripts/generate-admin-spa-paths.js 从 frontend/src/App.tsx
// 的 <Route path="..."> 解析而来（此前只覆盖 /admin/<module>，App.tsx 里与旧 API 前缀重名
// 的页面——例如 /lottery——深链/刷新会被 308 到 API）。
// 字面路由按精确路径匹配：前端页面与旧 API 前缀一旦重名，前缀匹配会连带放行它下面所有子
// 路径，把 /tts/generate 这类真正的旧 API 调用也误放行（frontendOnlySpaPaths 的注释里说过
// 同样的理由）。只有参数路由的静态前缀（/artifacts/:shortId → /artifacts）才按前缀放行，
// 因为该前缀下的子路径本身就是同一个页面。
function isFrontendSpaRoutePath(pathname: string): boolean {
  if (frontendSpaRoutePathSet.has(pathname)) {
    return true;
  }

  return FRONTEND_SPA_ROUTE_PREFIX_PATHS.some((prefix) => hasPathPrefix(pathname, prefix));
}

function isFrontendOnlySpaPath(pathname: string): boolean {
  return frontendOnlySpaPaths.has(pathname);
}

function getChoiceStateSecret(): string {
  // 统一从单一主密钥 AES_KEY 派生（KL.LEGACY_API_CHOICE），不再把 JWT 签名密钥直接用于纯 UI 状态签名。
  if (process.env.LEGACY_API_CHOICE_SECRET) return process.env.LEGACY_API_CHOICE_SECRET;
  return deriveSecretHex(KL.LEGACY_API_CHOICE);
}

function toBase64Url(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

function fromBase64Url(value: string): string {
  return Buffer.from(value, "base64url").toString("utf8");
}

function signChoiceStatePayload(encodedPayload: string): string {
  return createHmac("sha256", getChoiceStateSecret()).update(encodedPayload).digest("base64url");
}

function createLegacyApiChoiceState(from: string, api: string): string {
  const payload: LegacyApiChoiceStatePayload = {
    from,
    api,
    exp: Date.now() + choiceStateTtlMs,
  };
  const encodedPayload = toBase64Url(JSON.stringify(payload));
  return `${encodedPayload}.${signChoiceStatePayload(encodedPayload)}`;
}

function verifyLegacyApiChoiceState(req: Request, canonicalPath: string): boolean {
  const state = getFirstQueryValue(req.query[legacyApiChoiceStateQueryParam]);
  const [encodedPayload, signature, extra] = state.split(".");
  if (!encodedPayload || !signature || extra) {
    return false;
  }

  const expectedSignature = signChoiceStatePayload(encodedPayload);
  const signatureBuffer = Buffer.from(signature);
  const expectedSignatureBuffer = Buffer.from(expectedSignature);
  if (
    signatureBuffer.length !== expectedSignatureBuffer.length ||
    !timingSafeEqual(signatureBuffer, expectedSignatureBuffer)
  ) {
    return false;
  }

  let payload: LegacyApiChoiceStatePayload;
  try {
    payload = JSON.parse(fromBase64Url(encodedPayload)) as LegacyApiChoiceStatePayload;
  } catch {
    return false;
  }

  return (
    typeof payload.from === "string" &&
    typeof payload.api === "string" &&
    typeof payload.exp === "number" &&
    payload.exp >= Date.now() &&
    payload.from === getCleanOriginalUrl(req) &&
    payload.api === getCanonicalLocation(req, canonicalPath)
  );
}

function getLegacyApiChoicePageLocation(req: Request, canonicalPath: string): string {
  const from = getCleanOriginalUrl(req);
  const api = getCanonicalLocation(req, canonicalPath);
  const params = new URLSearchParams({
    from,
    api,
    state: createLegacyApiChoiceState(from, api),
  });

  return `${legacyApiChoicePagePath}?${params.toString()}`;
}

export const legacyApiRedirectMiddleware: RequestHandler = (req, res, next) => {
  const normalizedRequestPath = normalizePathname(req.path);
  const canonicalPath = resolveLegacyApiPath(normalizedRequestPath);
  if (!canonicalPath) {
    return next();
  }

  if (isBrowserDocumentNavigation(req) && isFrontendOnlySpaPath(normalizedRequestPath)) {
    // 与旧 API 前缀重名、但从未作为 API 暴露过的前端页面：整页导航直接放行给 SPA。
    return next();
  }

  // 碰撞集必须排在模块页清单之前：/admin/users、/admin/lottery 之类既是面板页面又是旧
  // API 路径，得先让用户在「页面 vs API」之间选，不能因为它在 loader 表里就静默放行。
  if (isBrowserDocumentNavigation(req) && isFrontendRouteWithLegacyApiCollision(normalizedRequestPath)) {
    if (hasTransientFrontendBypass(req)) {
      clearTransientFrontendBypassCookie(res);
      return next();
    }

    const requestedChoice = parseLegacyApiNavigationChoice(req.query[legacyApiChoiceQueryParam]);
    const hasValidChoiceState = requestedChoice ? verifyLegacyApiChoiceState(req, canonicalPath) : false;
    const rememberedChoice = getRememberedLegacyApiNavigationChoice(req);
    const choice = hasValidChoiceState ? requestedChoice : rememberedChoice;
    const rememberChoice = getFirstQueryValue(req.query[legacyApiRememberQueryParam]) === "1";

    if (choice === "frontend") {
      if (requestedChoice === "frontend" && hasValidChoiceState) {
        if (rememberChoice) {
          setLegacyApiNavigationChoiceCookie(res, "frontend");
        } else {
          setTransientFrontendBypassCookie(res);
        }
        return res.redirect(302, getCleanOriginalUrl(req));
      }

      return next();
    }

    if (choice === "api") {
      if ((requestedChoice === "api" && hasValidChoiceState && rememberChoice) || rememberedChoice === "api") {
        setLegacyApiNavigationChoiceCookie(res, "api");
      }
      const location = getCanonicalLocation(req, canonicalPath);
      res.setHeader("Deprecation", "true");
      res.setHeader("X-Canonical-API-Path", canonicalPath);
      res.setHeader("Link", `<${canonicalPath}>; rel="successor-version"`);
      return res.redirect(308, location);
    }

    res.setHeader("X-Canonical-API-Path", canonicalPath);
    return res.redirect(302, getLegacyApiChoicePageLocation(req, canonicalPath));
  }

  if (
    isBrowserDocumentNavigation(req) &&
    (isFrontendAdminModulePath(normalizedRequestPath) || isFrontendSpaRoutePath(normalizedRequestPath))
  ) {
    // SPA 页面（管理模块页 + App.tsx 里的全部前端路由）的深链：整页导航时直接放行给
    // 前端兜底，不做旧 API 重定向。碰撞集已在上方拦截，走到这里的一定是「只有页面语义」
    // 的路径。
    return next();
  }

  const location = getCanonicalLocation(req, canonicalPath);

  res.setHeader("Deprecation", "true");
  res.setHeader("X-Canonical-API-Path", canonicalPath);
  res.setHeader("Link", `<${canonicalPath}>; rel="successor-version"`);
  return res.redirect(308, location);
};

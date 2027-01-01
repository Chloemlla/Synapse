import cors from "cors";
import type { NextFunction, Request, Response } from "express";
import { escapeRegexLiteral } from "../utils/regexEscape";
import { configuredExtensionOrigin } from "../services/bilibili/bilibiliExtensionBundle";
import { RuntimeConfigService } from "../services/runtimeConfig/runtimeConfigService";

// 允许的域名（白名单，不使用通配符）
const allowedOrigins = [
  "https://chloemlla.com",
  // Vercel 上的前端副本（前端构建把 API base 定到 apex，故为跨源调用）。
  // 与 apex 同 site，SameSite=Lax 的会话 cookie 在 same-site 请求上仍会发送。
  "https://synapse.chloemlla.com",
  ...(process.env.NODE_ENV === "development" || process.env.NODE_ENV === "dev"
    ? [
        "http://192.168.10.7:3001",
        "http://localhost:3000",
        "http://localhost:6000",
        "http://localhost:6001",
        "http://localhost:3002",
        "http://127.0.0.1:3001",
        "http://127.0.0.1:6000",
        "http://127.0.0.1:6001",
        "http://192.168.137.1:3001",
        "http://192.168.137.1:6000",
        "http://192.168.137.1:6001",
        "http://192.168.10.7:6000",
        "http://192.168.10.7:6001",
      ]
    : []),
];

const CORS_METHODS = "GET, POST, PUT, DELETE, OPTIONS, PATCH";
const CORS_ALLOWED_HEADERS = [
  "Content-Type",
  "Authorization",
  "X-Requested-With",
  "Accept",
  "Origin",
  "Access-Control-Request-Method",
  "Access-Control-Request-Headers",
  "Cache-Control",
  "X-Fingerprint",
  "X-IP-Verification-Token",
  "X-Turnstile-Token",
  // 「天时」匿名测评的会话凭证：生产同源时 CORS 不生效，但本地 dev（3001 → 3000）
  // 与任何跨域部署下不放进白名单就会在预检被拒，表现为「会话恢复一直失败」。
  "X-Tianshi-Token",
  // B 站登录态同步扩展：设备标识与设备名随请求头发送。预检不放行这两个头时，
  // 扩展的 /fetch 与 /heartbeat 会在 OPTIONS 阶段被拦，表现成「拉取一直失败」。
  "X-Device-Id",
  "X-Device-Label",
];
const CORS_EXPOSED_HEADERS = [
  "Content-Length",
  "X-RateLimit-Limit",
  "X-RateLimit-Remaining",
  "Content-Disposition",
  "Content-Type",
  "Cache-Control",
  // 以下都是「用响应头传分页/导出/通知结果」的自定义头。生产是同镜像同源（CORS 不生效），
  // 但本地 dev（3001 → 3000）与任何跨域部署下，不暴露就等于前端读不到 —— 而前端都有回退
  // 默认值，所以表现为静默降级（导出不显示条数、分页总量恒为默认值），不会报错。
  "X-Audit-Log-Export-Count",
  "X-Audit-Log-Export-Max-Rows",
  "X-Export-Rows",
  "X-Export-Truncated",
  "X-Total-Count",
  "X-Page",
  "X-Page-Size",
  "X-Has-More",
  "X-Require-Fingerprint",
  "X-Fingerprint-Hash",
  "X-Policy-Document-Hash",
  // 每条响应都由 requestIdMiddleware 打上 X-Request-Id；跨域部署（本地 3001 → 3000）
  // 下前端要把它读出来展示给用户当排查线索，不暴露就只能静默降级成空。
  "X-Request-Id",
  "X-TTS-Watermark-Id",
  "X-TTS-Asset-Expires-At",
];

function matchesOriginPattern(origin: string, pattern: string): boolean {
  if (!pattern) return false;
  if (pattern === origin) return true;

  const match = pattern.match(/^(\*|https?:\/\/\*\.)?([a-zA-Z0-9-]+\.[a-zA-Z0-9.-]+)$/);
  if (!match) return false;

  const protocolPrefix = pattern.startsWith("https://")
    ? "https://"
    : pattern.startsWith("http://")
      ? "http://"
      : "";
  const hostPattern = protocolPrefix ? pattern.slice(protocolPrefix.length) : pattern;

  if (!hostPattern.startsWith("*.")) return false;

  const escapedHost = escapeRegexLiteral(hostPattern.slice(2));
  const regex = new RegExp(`^${escapeRegexLiteral(protocolPrefix)}[a-zA-Z0-9-]+(?:\\.[a-zA-Z0-9-]+)*\\.${escapedHost}$`);
  return regex.test(origin);
}

/**
 * 浏览器扩展的 origin（chrome-extension://<id>）。
 *
 * 扩展的 Service Worker 发请求时浏览器会带自己的 origin，它不是 web 页面、也不在白名单域名里；
 * 不放行的话「授权码换取 token」这类 POST 会直接得到 Not allowed by CORS（2026-12-08 实测）。
 * 只放行**由本站配置的扩展公钥推导出的那一个 ID**：网页无法把 Origin 伪造为 chrome-extension://，
 * 所以这条不会给 CSRF 开口子；公钥改了 ID 跟着变，两处天然同步。
 */
function isConfiguredExtensionOrigin(origin: string): boolean {
  if (!origin.startsWith("chrome-extension://")) return false;
  const configured = configuredExtensionOrigin(RuntimeConfigService.getCachedConfig().bilibiliExtension);
  return Boolean(configured) && origin === configured;
}

/** 判断 origin 是否在白名单内（仅允许已知安全域名） */
export function isOriginAllowed(origin: string | undefined): boolean {
  if (!origin) return true; // 无 origin（curl/postman）放行
  if (/^https:\/\/chloemlla\.com$/.test(origin)) return true;
  if (/^https:\/\/synapse\.chloemlla\.com$/.test(origin)) return true;
  // 本站 B 站登录态同步扩展（见 isConfiguredExtensionOrigin）。
  if (isConfiguredExtensionOrigin(origin)) return true;
  return allowedOrigins.some((allowedOrigin) => matchesOriginPattern(origin, allowedOrigin));
}

// ============ 全局 CORS 中间件（挂到 app.use） ============
export const globalCors = cors({
  origin(origin, callback) {
    if (!origin) return callback(null, true);
    if (isOriginAllowed(origin)) return callback(null, true);
    return callback(new Error("Not allowed by CORS"), false);
  },
  credentials: true,
  methods: CORS_METHODS.split(", "),
  allowedHeaders: CORS_ALLOWED_HEADERS,
  exposedHeaders: CORS_EXPOSED_HEADERS,
  maxAge: 86400,
  preflightContinue: false,
  optionsSuccessStatus: 200,
});

// ============ 路由级 CORS：基于白名单 ============
/** OPTIONS 预检处理器（用于 /s/*、/api/shorturl/* 等需要单独挂 OPTIONS 的路径） */
export function corsPreflightHandler(req: Request, res: Response) {
  const origin = req.headers.origin;
  res.header("Access-Control-Allow-Origin", isOriginAllowed(origin) ? origin || "*" : "");
  res.header("Access-Control-Allow-Methods", CORS_METHODS);
  res.header("Access-Control-Allow-Headers", CORS_ALLOWED_HEADERS.join(", "));
  res.header("Access-Control-Allow-Credentials", "true");
  res.header("Access-Control-Max-Age", "86400");
  res.status(200).end();
}

/** 普通请求 CORS 响应头中间件（非 OPTIONS） */
export function corsHeadersMiddleware(req: Request, res: Response, next: NextFunction) {
  const origin = req.headers.origin;
  res.header("Access-Control-Allow-Origin", isOriginAllowed(origin) ? origin || "*" : "");
  res.header("Access-Control-Allow-Credentials", "true");
  res.header("Access-Control-Expose-Headers", CORS_EXPOSED_HEADERS.join(", "));
  next();
}

// ============ 路由级 CORS：完全开放（origin: *，无凭据 — 遵循 CORS 规范） ============
export function openCorsPreflightHandler(_req: Request, res: Response) {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Methods", CORS_METHODS);
  res.header("Access-Control-Allow-Headers", CORS_ALLOWED_HEADERS.join(", "));
  res.header("Access-Control-Max-Age", "86400");
  res.status(200).end();
}

export function openCorsHeadersMiddleware(_req: Request, res: Response, next: NextFunction) {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Expose-Headers", CORS_EXPOSED_HEADERS.join(", "));
  next();
}

// ============ 状态变更请求的 Origin 硬校验（CSRF 纵深防御）============
// F-02（2026-09-27）：敏感写接口（如 /admin/envs）走 Cookie 鉴权（authFetch credentials:'include'）。
// SameSite=Lax 已阻断跨站携 Cookie 的 POST/DELETE；此处再加一道：若带了 Origin/Referer，
// 必须在白名单内，否则直接拒绝。无 Origin（非浏览器/同源省略）不携受害者会话，放行交给鉴权。
const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "DELETE", "PATCH"]);

function originFromReferer(referer: string | undefined): string | undefined {
  if (!referer) return undefined;
  try {
    const u = new URL(referer);
    return `${u.protocol}//${u.host}`;
  } catch {
    return undefined;
  }
}

export function requireAllowedOriginForWrites(req: Request, res: Response, next: NextFunction) {
  if (!STATE_CHANGING_METHODS.has(req.method.toUpperCase())) return next();
  const origin = (req.headers.origin as string | undefined) || originFromReferer(req.headers.referer as string | undefined);
  // 没有 Origin/Referer：不是浏览器发起的跨站写（且不会携受害者 SameSite=Lax 会话 Cookie），放行。
  if (!origin) return next();
  if (isOriginAllowed(origin)) return next();
  return res.status(403).json({ error: "请求来源不在允许列表（CSRF 防护）", code: "ORIGIN_NOT_ALLOWED" });
}

export { allowedOrigins };

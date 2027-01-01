import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import logger from "../utils/logger";
import { getNonceStore } from "../services/infra/nonceStore";
import { RuntimeConfigService } from "../services/runtimeConfig/runtimeConfigService";
import type { CdictSigningRuntimeConfig, NexaiSigningRuntimeConfig } from "../config/runtimeConfigDefaults";

type SigningMode = "off" | "soft" | "enforce";

export type NexaiErrorStage =
  | "server_signature"
  | "server_auth"
  | "server_validation"
  | "server_internal"
  | "rate_limit"
  | "risk_policy";

declare global {
  namespace Express {
    interface Request {
      rawBody?: Buffer;
      nexaiSig?: {
        mode: SigningMode;
        ok: boolean;
        keyType?: "token" | "app";
      };
      cdictClient?: {
        trusted: boolean;
        installId?: string;
        keyType?: "app" | "appPrev";
        reason?: string;
      };
    }
  }
}

const SIG_VERSION = "2";
const CDICT_SIG_VERSION = "1";
const DEFAULT_MAX_DRIFT_MS = 5 * 60 * 1000;
const MIN_NONCE_LENGTH = 16;
const MAX_NONCE_LENGTH = 128;
const CDICT_INSTALL_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

function getSigningConfig(): NexaiSigningRuntimeConfig {
  return RuntimeConfigService.getCachedConfig().nexaiSigning;
}

function getAppSecrets(config: NexaiSigningRuntimeConfig): string[] {
  return [config.appSignSecret, config.appSignSecretPrev].map((value) => value.trim()).filter(Boolean);
}

function getBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader) return null;
  const trimmed = authHeader.trimStart();
  if (trimmed.length < 7) return null;
  if (trimmed.slice(0, 6).toLowerCase() !== "bearer") return null;
  const sep = trimmed.charCodeAt(6);
  if (sep !== 0x20 && sep !== 0x09) return null;
  const token = trimmed.slice(7).trim();
  return token || null;
}

function getSignaturePath(req: Request): string {
  const originalPath = req.originalUrl?.split("?")[0];
  return originalPath || req.path || "/";
}

function getCdictSignatureTarget(req: Request): string {
  return req.originalUrl || req.url || req.path || "/";
}

function getRawBodyString(req: Request): string {
  if (req.rawBody && Buffer.isBuffer(req.rawBody)) {
    return req.rawBody.toString("utf8");
  }
  if (typeof req.body === "string") return req.body;
  if (req.body == null) return "";
  if (Buffer.isBuffer(req.body)) return req.body.toString("utf8");
  if (Array.isArray(req.body)) return req.body.length === 0 ? "" : safeStringify(req.body);
  // body-parser 的 json() 在判 hasBody 之前就先执行 `req.body = req.body || {}`，
  // 所以**没有请求体的 GET 也会拿到一个 {}**；而 rawBody 只在确实读进请求体时才由
  // assembly.ts 的 verify 挂钩写入。两者叠加后，下面兜底的 JSON.stringify 会把
  // 「无请求体」编成字面量 "{}"，而客户端对 GET 签的是空串 —— enforce 模式下
  // 每个带签名的 GET 都会 HMAC 不匹配而 403（CI: cdictRequestSignature 的
  // rotation / replay 两条用例即此）。空对象一律按「无请求体」处理。
  if (typeof req.body === "object") {
    return Object.keys(req.body as Record<string, unknown>).length === 0 ? "" : safeStringify(req.body);
  }
  return String(req.body);
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return "";
  }
}

function buildCanonical(ts: string, nonce: string, method: string, path: string, body: string): string {
  return [ts, nonce, method.toUpperCase(), path, body].join("\n");
}

function hmacHex(key: string, message: string): string {
  return crypto.createHmac("sha256", key).update(message, "utf8").digest("hex");
}

function safeEqualHex(a: string, b: string): boolean {
  try {
    const ba = Buffer.from(a, "hex");
    const bb = Buffer.from(b, "hex");
    if (ba.length === 0 || ba.length !== bb.length) return false;
    return crypto.timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

function headerString(value: unknown): string {
  if (Array.isArray(value)) return typeof value[0] === "string" ? value[0].trim() : "";
  return typeof value === "string" ? value.trim() : "";
}

/** Paths under /api/nexai that never require signature. */
function isSignatureExempt(method: string, path: string): boolean {
  const m = method.toUpperCase();
  const p = path.split("?")[0];
  // Browser redirects and public reads cannot carry app/client signatures.
  if (m === "GET" || m === "HEAD") {
    if (p === "/api/nexai/auth/oauth-config") return true;
    if (p === "/api/nexai/auth/github/callback") return true;
    if (/^\/api\/nexai\/releases\/[^/]+\/manifest$/.test(p)) return true;
    // Public artifact read only (not list GET /artifacts, not mutating methods).
    if (/^\/api\/nexai\/artifacts\/[^/]+$/.test(p)) return true;
  }
  return false;
}

/** Anonymous routes that may use App secret (C) when no Bearer. */
function allowsAppSecret(path: string): boolean {
  const p = path.split("?")[0];
  return (
    p === "/api/nexai/auth/register" ||
    p === "/api/nexai/auth/login" ||
    p === "/api/nexai/auth/google" ||
    p === "/api/nexai/auth/github" ||
    p === "/api/nexai/auth/forgot-password" ||
    p === "/api/nexai/auth/reset-password" ||
    p === "/api/nexai/auth/passkey/login/options" ||
    p === "/api/nexai/auth/passkey/login/verify" ||
    p === "/api/nexai/auth/passkey/login/discoverable/options" ||
    p === "/api/nexai/auth/passkey/login/discoverable/verify" ||
    p === "/api/nexai/auth/refresh" ||
    p === "/api/nexai/security/report" ||
    p === "/api/nexai/security/status" ||
    p === "/api/nexai/artifacts" || // unlikely anonymous create
    p.startsWith("/api/nexai/artifacts/")
  );
}

export function sendNexaiError(
  res: Response,
  status: number,
  opts: {
    error: string;
    code: string;
    stage: NexaiErrorStage;
    message?: string;
    details?: Record<string, unknown>;
  },
): Response {
  return res.status(status).json({
    success: false,
    error: opts.error,
    code: opts.code,
    stage: opts.stage,
    ...(opts.message ? { message: opts.message } : {}),
    ...(opts.details ? { details: opts.details } : {}),
  });
}

const nonceStore = getNonceStore({
  namespace: "nexai-sig-v2",
  // Runtime config permits up to 24 hours. Keep consumed markers at least that long so
  // increasing maxDriftMs cannot reopen an already-used nonce inside the accepted window.
  ttlMs: 24 * 60 * 60 * 1000,
  redisPrefix: "nexai-sig-nonce:",
});

const cdictNonceStore = getNonceStore({
  namespace: "cdict-sig-v1",
  maxSize: 100_000,
  ttlMs: 24 * 60 * 60 * 1000,
  redisPrefix: "cdict-sig-nonce:",
  sharedClaimsRequired: !["development", "test"].includes(process.env.NODE_ENV || ""),
});

function getCdictSigningConfig(): CdictSigningRuntimeConfig {
  return RuntimeConfigService.getCachedConfig().cdictSigning;
}

function verifyCdictRequest(req: Request, res: Response, next: NextFunction, requestTarget: string): void {
  const config = getCdictSigningConfig();
  const untrusted = (reason: string): void => {
    req.cdictClient = { trusted: false, reason };
    next();
  };

  if (config.mode === "off") return untrusted("signing_off");

  const version = headerString(req.headers["x-cdict-sig-version"]);
  const ts = headerString(req.headers["x-cdict-ts"]);
  const nonce = headerString(req.headers["x-cdict-nonce"]);
  const installId = headerString(req.headers["x-cdict-install"]);
  const signature = headerString(req.headers["x-cdict-sig"]).toLowerCase();

  if (!ts && !nonce && !installId && !signature) return untrusted("unsigned");

  const reject = (code: string, reason: string): void => {
    logger.warn("[CDict Sig]", { code, path: requestTarget, ip: req.ip, mode: config.mode });
    if (config.mode !== "enforce") return untrusted(reason);
    res.status(403).json({ success: false, error: "请求签名无效", code });
  };

  const secrets = [config.appSignSecret, config.appSignSecretPrev]
    .map((value, index) => ({
      key: value.trim(),
      keyType: index === 0 ? ("app" as const) : ("appPrev" as const),
    }))
    .filter((candidate) => candidate.key.length > 0);
  if (secrets.length === 0) return untrusted("no_server_secret");

  if (!ts || !nonce || !installId || !signature) return reject("CDICT_SIG_MISSING", "sig_incomplete");
  if (version && version !== CDICT_SIG_VERSION) return reject("CDICT_SIG_VERSION", "sig_version");
  if (!CDICT_INSTALL_ID_PATTERN.test(installId)) return reject("CDICT_SIG_INSTALL", "install_invalid");
  if (nonce.length < MIN_NONCE_LENGTH || nonce.length > MAX_NONCE_LENGTH) {
    return reject("CDICT_SIG_NONCE", "nonce_invalid");
  }

  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum)) return reject("CDICT_SIG_EXPIRED", "ts_invalid");
  const tsMs = tsNum < 1e12 ? tsNum * 1000 : tsNum;
  const maxDrift = config.maxDriftMs > 0 ? config.maxDriftMs : DEFAULT_MAX_DRIFT_MS;
  const now = Date.now();
  if (Math.abs(now - tsMs) > maxDrift) return reject("CDICT_SIG_EXPIRED", "ts_drift");
  const nonceTtlMs = maxDrift + Math.max(0, tsMs - now);

  const canonical = [
    String(Math.trunc(tsNum)),
    nonce,
    installId,
    req.method.toUpperCase(),
    requestTarget,
    getRawBodyString(req),
  ].join("\n");
  const matched = secrets.find((candidate) => safeEqualHex(hmacHex(candidate.key, canonical), signature));
  if (!matched) return reject("CDICT_SIG_INVALID", "hmac_mismatch");

  void cdictNonceStore
    .claimNonceAsync(
      nonce,
      nonceTtlMs,
      req.ip,
      req.headers["user-agent"] as string | undefined,
    )
    .then((claimed) => {
      if (!claimed.success) {
        const isReplay = claimed.reason === "nonce_already_consumed";
        return reject(
          isReplay ? "CDICT_SIG_REPLAY" : "CDICT_SIG_NONCE_STORE",
          isReplay ? "nonce_replay" : claimed.reason || "nonce_store_unavailable",
        );
      }

      req.cdictClient = { trusted: true, installId, keyType: matched.keyType };
      res.setHeader("X-CDict-Sig-Result", "ok");
      next();
    })
    .catch((error) => {
      logger.error("[CDict Sig] nonce claim failed", {
        error: error instanceof Error ? error.message : String(error),
        path: requestTarget,
      });
      reject("CDICT_SIG_NONCE_STORE", "nonce_store_unavailable");
    });
}

export function isTrustedCdictClient(req: Request): boolean {
  return req.cdictClient?.trusted === true && Boolean(req.cdictClient.installId);
}

/**
 * NexAI request signature middleware (nexai-sig-v2).
 * B: HMAC key = Bearer access token when present.
 * C: HMAC key = NEXAI_APP_SIGN_SECRET for gated anonymous routes.
 */
export function nexaiRequestSignature(req: Request, res: Response, next: NextFunction): void {
  const path = getSignaturePath(req);
  if (path === "/api/cdict" || path.startsWith("/api/cdict/")) {
    return verifyCdictRequest(req, res, next, getCdictSignatureTarget(req));
  }

  // /api/nexai 有两个注册表挂载点（nexai-routes 与 nexai-security-routes），本中间件在
  // 第一个 router 未处理的请求上会跑第二遍。第二遍会把同一个 nonce 再消费一次，返回假的
  // NEXAI_SIG_REPLAY。只在第一遍确实通过（ok === true）时短路：第一遍真失败时仍要重跑，
  // 让真实的重放/无效签名在两遍上表现一致。
  if (req.nexaiSig?.ok === true) {
    return next();
  }

  const signingConfig = getSigningConfig();
  const mode = signingConfig.mode;

  if (mode === "off" || isSignatureExempt(req.method, path)) {
    req.nexaiSig = { mode, ok: true };
    return next();
  }

  const version = headerString(req.headers["x-nexai-sig-version"]);
  const ts = headerString(req.headers["x-nexai-ts"]);
  const nonce = headerString(req.headers["x-nexai-nonce"]);
  const signature = headerString(req.headers["x-nexai-sig"]).toLowerCase();

  const fail = (status: number, code: string, error: string, details?: Record<string, unknown>): void => {
    logger.warn("[NexAI Sig]", { code, path, ip: req.ip, mode, ...details });
    if (mode === "soft") {
      res.setHeader("X-NexAI-Sig-Result", "fail");
      res.setHeader("X-NexAI-Sig-Code", code);
      req.nexaiSig = { mode, ok: false };
      next();
      return;
    }
    sendNexaiError(res, status, {
      error,
      code,
      stage: "server_signature",
      details: { path, ...(details || {}) },
    });
  };

  if (!ts || !nonce || !signature) {
    return fail(400, "NEXAI_SIG_MISSING", "缺少请求签名参数 (X-NexAI-Ts / X-NexAI-Nonce / X-NexAI-Sig)");
  }

  if (version && version !== SIG_VERSION) {
    return fail(400, "NEXAI_SIG_VERSION", `不支持的签名版本: ${version}`, { sigVersion: version });
  }

  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum)) {
    return fail(400, "NEXAI_SIG_EXPIRED", "无效的时间戳格式");
  }

  // Accept seconds or milliseconds; normalize to ms for drift.
  const tsMs = tsNum < 1e12 ? tsNum * 1000 : tsNum;
  const drift = Math.abs(Date.now() - tsMs);
  const maxDrift = signingConfig.maxDriftMs || DEFAULT_MAX_DRIFT_MS;
  if (drift > maxDrift) {
    return fail(403, "NEXAI_SIG_EXPIRED", "请求已过期，请校准系统时间后重试", {
      driftMs: drift,
      maxDriftMs: maxDrift,
    });
  }

  if (nonce.length < MIN_NONCE_LENGTH) {
    return fail(400, "NEXAI_SIG_MISSING", `nonce 长度不足（最少 ${MIN_NONCE_LENGTH} 字符）`);
  }

  const body = getRawBodyString(req);
  const canonical = buildCanonical(String(Math.trunc(tsNum)), nonce, req.method, path, body);

  const bearer = getBearerToken(req);
  const keys: Array<{ key: string; keyType: "token" | "app" }> = [];

  if (bearer) {
    // Authed requests must bind to access token (B).
    keys.push({ key: bearer, keyType: "token" });
  } else {
    // Refresh: allow signing with the refreshToken in the raw body (B-variant).
    if (path === "/api/nexai/auth/refresh") {
      try {
        const parsed = body ? JSON.parse(body) : null;
        const refreshToken =
          parsed && typeof parsed.refreshToken === "string" ? parsed.refreshToken.trim() : "";
        if (refreshToken) {
          keys.push({ key: refreshToken, keyType: "token" });
        }
      } catch {
        // ignore JSON parse errors; will fall through to app secret / fail
      }
    }
    if (allowsAppSecret(path)) {
      for (const secret of getAppSecrets(signingConfig)) {
        keys.push({ key: secret, keyType: "app" });
      }
    }
  }

  if (keys.length === 0) {
    return fail(401, "NEXAI_SIG_KEY", "无法校验签名：缺少可用密钥（请登录或配置应用签名密钥）");
  }

  let matched: "token" | "app" | null = null;
  for (const candidate of keys) {
    const expected = hmacHex(candidate.key, canonical);
    if (safeEqualHex(expected, signature)) {
      matched = candidate.keyType;
      break;
    }
  }

  if (!matched) {
    return fail(403, "NEXAI_SIG_INVALID", "请求签名无效", {
      reason: "hmac_mismatch",
      sigVersion: SIG_VERSION,
    });
  }

  // G1-09: 验签通过后才消费 nonce（先验签再消费），避免无效签名的请求把有效 nonce
  // 烧掉造成拒绝服务；对合法请求的重放防护语义不变。
  const consumeResult = nonceStore.consume(nonce);
  if (!consumeResult.success) {
    if (consumeResult.reason === "nonce_not_found") {
      nonceStore.storeNonce(nonce, req.ip, req.headers["user-agent"] as string | undefined);
      const retry = nonceStore.consume(nonce);
      if (!retry.success) {
        return fail(403, "NEXAI_SIG_REPLAY", "检测到重放请求，请重试", { reason: retry.reason });
      }
    } else if (consumeResult.reason === "nonce_already_consumed") {
      return fail(403, "NEXAI_SIG_REPLAY", "检测到重放请求（nonce 已使用）");
    } else {
      return fail(403, "NEXAI_SIG_REPLAY", "nonce 校验失败", { reason: consumeResult.reason });
    }
  }

  res.setHeader("X-NexAI-Sig-Result", "ok");
  req.nexaiSig = { mode, ok: true, keyType: matched };
  return next();
}

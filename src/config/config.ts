import path from "node:path";
import dotenv from "dotenv";
import { BCRYPT_SALT_ROUNDS } from './passwordPolicy';
import { z } from "zod";
import { RuntimeConfigService } from "../services/runtimeConfig/runtimeConfigService";
import { KL, deriveSecretHex } from "./keyDerivation";
import {
  buildRuntimeConfigDefaults,
  type DeepLXRuntimeConfig,
  type AdminSecurityRuntimeConfig,
  type EmailRuntimeConfig,
  type GoogleAuthRuntimeConfig,
  type IpqsRuntimeConfig,
  type LinuxDoRuntimeConfig,
  type LinuxDoCreditRuntimeConfig,
  type NexaiRuntimeConfig,
  type NexaiSigningRuntimeConfig,
  type CdictSigningRuntimeConfig,
  type ProxycheckRuntimeConfig,
  type FirstVisitVerificationRuntimeConfig,
  type MobileTokenIntegrityRuntimeConfig,
  type MobileTokenRotationRiskRuntimeConfig,
  type AccountRiskRuntimeConfig,
  type SecuritySessionRuntimeConfig,
  type RegionPolicyRuntimeConfig,
  type TtsRuntimeConfig,
} from "./runtimeConfigDefaults";
import type { TtsProviderRuntimeConfig } from "./ttsProviderConfig";
import { buildCdictUpstreamDefaultsFromEnv, type CdictUpstreamRuntimeConfig } from "./cdictUpstreamConfig";
import { buildLumenConfigFromEnv } from "./lumen";
import { applyAdminEnvOverlay } from "./env";
import {
  isGenerationCodeConfigured,
  normalizeGenerationCode,
  validateGenerationCodeStrength,
} from "../utils/generationCodePolicy";

dotenv.config();

// G8-08: 下面的 envSchema.parse 是本进程对 process.env 的第一次快照，管理后台写的
// data/env.admin.json 必须在此之前重放，否则 config.* 永远只看到 .env 与真实环境变量。
applyAdminEnvOverlay();

const stringToBoolean = z
  .union([z.boolean(), z.string(), z.number()])
  .optional()
  .transform((value) => {
    if (typeof value === "boolean") return value;
    if (typeof value === "number") {
      if (value === 0 || value === 1) return value === 1;
      throw new Error("Invalid boolean configuration; use true or false");
    }
    if (typeof value === "string") {
      const normalized = value.trim().toLowerCase();
      if (["true", "1", "yes", "on"].includes(normalized)) return true;
      if (["false", "0", "no", "off", ""].includes(normalized)) return false;
      throw new Error("Invalid boolean configuration; use true or false");
    }
    return undefined;
  });

function parseCsv(value: string | undefined, fallback: string[]): string[] {
  if (!value) return fallback;
  const parsed = value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  return parsed.length > 0 ? parsed : fallback;
}

const optionalTrimmedString = z
  .union([z.string(), z.undefined()])
  .optional()
  .transform((value) => {
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  });

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).optional().default("development"),
    TZ: z.string().optional(),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    BASE_URL: z.string().url().optional(),
    VITE_API_URL: z.string().url().optional(),
    FRONTEND_URL: z.string().url().optional(),
    // Google Identity Services (Web application client IDs)
    GOOGLE_CLIENT_ID: optionalTrimmedString,
    NEXAI_GOOGLE_CLIENT_ID: optionalTrimmedString,
    SYNAPSE_ANDROID_PACKAGE_NAME: optionalTrimmedString,
    SYNAPSE_ANDROID_SHA256_CERT_FINGERPRINTS: optionalTrimmedString,
    SYNAPSE_ANDROID_GOOGLE_CLIENT_ID: optionalTrimmedString,
    SYNAPSE_ANDROID_DISABLED: stringToBoolean,
    NEXAI_GITHUB_CLIENT_ID: optionalTrimmedString,
    NEXAI_GITHUB_CLIENT_SECRET: optionalTrimmedString,
    NEXAI_FRONTEND_URL: z.string().url().optional(),
    // NexAI request-signature middleware. Kept as loose strings (not z.enum/z.coerce) so a
    // malformed value degrades to the safe default instead of crashing startup.
    NEXAI_REQUEST_SIGNING: optionalTrimmedString,
    NEXAI_APP_SIGN_SECRET: optionalTrimmedString,
    NEXAI_APP_SIGN_SECRET_PREV: optionalTrimmedString,
    NEXAI_SIG_MAX_DRIFT_MS: optionalTrimmedString,
    // CDict official-client signature middleware. Same loose-string treatment as NexAI:
    // a malformed value degrades to the safe default instead of crashing startup.
    CDICT_REQUEST_SIGNING: optionalTrimmedString,
    CDICT_APP_SIGN_SECRET: optionalTrimmedString,
    CDICT_APP_SIGN_SECRET_PREV: optionalTrimmedString,
    CDICT_SIG_MAX_DRIFT_MS: optionalTrimmedString,
    // Project Lumen server-side config. Same loose-string treatment as the signing
    // middleware: a malformed value degrades to the safe default, not a crash.
    LUMEN_ENABLED: stringToBoolean,
    LUMEN_ADMIN_USERNAME: optionalTrimmedString,
    LUMEN_ADMIN_PASSWORD: optionalTrimmedString,
    LUMEN_ADMIN_AUTOMATION_TOKEN: optionalTrimmedString,
    LUMEN_REQUEST_SIGNING_SECRET: optionalTrimmedString,
    LUMEN_REQUIRE_REQUEST_SIGNING: stringToBoolean,
    LUMEN_ACCEPT_UNVERIFIED_PURCHASES: stringToBoolean,
    LUMEN_OUTEMAIL_API_KEY: optionalTrimmedString,
    LUMEN_OUTEMAIL_API_URL: z.string().url().optional(),
    LUMEN_APP_VERSION: optionalTrimmedString,
    LUMEN_SESSION_TTL_DAYS: optionalTrimmedString,
    LUMEN_LOGIN_CODE_TTL_SECONDS: optionalTrimmedString,
    LUMEN_ADMIN_SESSION_TTL_SECONDS: optionalTrimmedString,
    LUMEN_ADMIN_REFRESH_TTL_SECONDS: optionalTrimmedString,
    LUMEN_ACCESS_TOKEN_TTL_SECONDS: optionalTrimmedString,
    LUMEN_REFRESH_TOKEN_TTL_SECONDS: optionalTrimmedString,
    LUMEN_DEV_LOGIN_CODE: optionalTrimmedString,
    LUMEN_REQUEST_TIMESTAMP_SKEW_SECONDS: optionalTrimmedString,
    LUMEN_ALLOW_PUBLIC_RELEASE_CHECK: stringToBoolean,
    LUMEN_OUTEMAIL_FROM: optionalTrimmedString,
    LUMEN_OUTEMAIL_DISPLAY_NAME: optionalTrimmedString,
    LUMEN_OUTEMAIL_DOMAIN: optionalTrimmedString,
    LUMEN_OUTEMAIL_TIMEOUT_SECONDS: optionalTrimmedString,
    LUMEN_OUTEMAIL_BASE_URL: z.string().url().optional(),
    OPENAI_API_KEY: optionalTrimmedString,
    OPENAI_KEY: optionalTrimmedString,
    OPENAI_BASE_URL: z.string().url().optional(),
    OPENAI_MODEL: z.string().optional().default("tts-1"),
    OPENAI_VOICE: z.string().optional().default("alloy"),
    OPENAI_RESPONSE_FORMAT: z.string().optional().default("mp3"),
    OPENAI_SPEED: z.string().optional().default("1.0"),
    TTS_PROVIDER: optionalTrimmedString,
    TTS_DEFAULT_MODEL: optionalTrimmedString,
    FISH_AUDIO_API_KEY: optionalTrimmedString,
    FISH_AUDIO_BASE_URL: optionalTrimmedString,
    FISH_AUDIO_REFERENCE_ID: optionalTrimmedString,
    FISH_AUDIO_MODEL: optionalTrimmedString,
    ADMIN_USERNAME: z.string().optional().default("admin"),
    ADMIN_PASSWORD: optionalTrimmedString,
    ADMIN_OPERATION_PASSWORD: optionalTrimmedString,
    // Empty = shared/anonymous generation-code gate not configured.
    // Never default to a predictable value such as "admin".
    GENERATION_CODE: optionalTrimmedString,
    JWT_SECRET: optionalTrimmedString,
    SIGN_SECRET_KEY: optionalTrimmedString,
    JWT_EXPIRES_IN: z
      .string()
      .trim()
      .regex(/^\d+(ms|s|m|h|d|w|y)$/i, "JWT_EXPIRES_IN must be a duration like 30d, 12h, or 90m")
      .optional()
      .default("30d"),
    PUBLIC_SHORT_URL_ENABLED: stringToBoolean,
    PUBLIC_SHORT_URL_PASSWORD: optionalTrimmedString,
    REDIS_URL: z.string().url().optional(),
    MONGO_URI: optionalTrimmedString,
    MONGODB_URI: optionalTrimmedString,
    MONGO_DB: z.string().optional().default("tts"),
    TURNSTILE_SECRET_KEY: z.string().optional().default(""),
    TURNSTILE_SITE_KEY: z.string().optional().default(""),
    WAF_ENABLED: stringToBoolean,
    ENABLE_FIRST_VISIT_VERIFICATION: stringToBoolean,
    AUDIT_LOG_MASKING: stringToBoolean,
    SERVER_PASSWORD: optionalTrimmedString,
    RESEND_API_KEY: optionalTrimmedString,
    RESEND_DOMAIN: z.string().optional().default("chloemlla.com"),
    OUTEMAIL_ENABLED: stringToBoolean,
    VITE_OUTEMAIL_ENABLED: stringToBoolean,
    RESEND_OUTEMAIL_ENABLED: stringToBoolean,
    OUTEMAIL_DOMAIN: optionalTrimmedString,
    RESEND_DOMAIN_OUT: optionalTrimmedString,
    OUTEMAIL_API_KEY: optionalTrimmedString,
    RESEND_API_OUT: optionalTrimmedString,
    // ============================================
    // IPFS / ImageBed 上传相关配置
    // 这些键同时支持 MongoDB shorturl_settings 动态覆盖；
    // 当数据库未配置时，回退到此处的环境变量值。
    // ============================================
    IPFS_UPLOAD_URL: optionalTrimmedString,
    IPFS_UA: optionalTrimmedString,
    IPFS_BYPASS_UA_KEYWORD: optionalTrimmedString,
    IPFS_ALLOW_ALL_FILE_TYPES: stringToBoolean,
    IPFS_DEV_SKIP_TURNSTILE: stringToBoolean,
    IMAGE_BED_API_URL: z.string().url().optional().default("https://img.scdn.io/api/v1.php"),
    IMAGE_BED_CDN_DOMAIN: optionalTrimmedString,
    IMAGE_BED_STORAGE_DESTINATION: z.enum(["local", "telegram", "r2"]).optional(),
    IMAGE_BED_OUTPUT_FORMAT: z
      .enum(["auto", "jpg", "jpeg", "png", "webp", "gif", "webp_animated"])
      .optional(),
    INTERNAL_SERVICE_TOKEN: optionalTrimmedString,
    // LINUX DO Credit (积分支付)
    LINUXDO_CREDIT_ENABLED: stringToBoolean,
    LINUXDO_CREDIT_PID: optionalTrimmedString,
    LINUXDO_CREDIT_KEY: optionalTrimmedString,
    LINUXDO_CREDIT_PROTOCOL: z.enum(["epay", "ldc"]).optional(),
    LINUXDO_CREDIT_GATEWAY_BASE: z.string().url().optional(),
    LINUXDO_CREDIT_PRIVATE_KEY: optionalTrimmedString,
    LINUXDO_CREDIT_RATE: z.coerce.number().positive().max(1_000_000).optional(),
    LINUXDO_CREDIT_MAX_MONEY: z.coerce.number().positive().max(1_000_000).optional(),
    LINUXDO_CREDIT_NOTIFY_URL: z.string().url().optional(),
    LINUXDO_CREDIT_RETURN_URL: z.string().url().optional(),
  })
  .superRefine((env, ctx) => {
    const generationCode = normalizeGenerationCode(env.GENERATION_CODE);
    if (generationCode) {
      const strength = validateGenerationCodeStrength(generationCode);
      if (!strength.ok) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["GENERATION_CODE"],
          message: strength.reason,
        });
      }
    }

    // Missing credentials must not prevent the HTTP process from starting. Security-critical
    // capabilities either use a process-local high-entropy secret (JWT) or remain disabled
    // until an administrator supplies the corresponding credential.
    if (!env.MONGO_URI && !env.MONGODB_URI) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["MONGO_URI"],
        message: "Application requires MONGO_URI or MONGODB_URI",
      });
    }

    // Production must not start without a master key. AES_KEY is the single master (all internal
    // signing/encryption keys derive from it); JWT_SECRET is accepted as a transitional fallback
    // source so existing deployments that only set JWT_SECRET still boot until AES_KEY is provisioned.
    if (env.NODE_ENV === "production") {
      const masterKey = (process.env.AES_KEY || "").trim() || (process.env.JWT_SECRET || "").trim();
      if (masterKey.length < 32) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["AES_KEY"],
          message: "AES_KEY must be set to at least 32 characters in production（统一主密钥；过渡期允许用旧 JWT_SECRET 回退）",
        });
      }
      const adminPassword = env.ADMIN_PASSWORD || "";
      const weakAdminPassword =
        !adminPassword ||
        adminPassword.length < 12 ||
        /^(admin|admin123|123456|password|passw0rd)$/i.test(adminPassword);
      if (weakAdminPassword) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["ADMIN_PASSWORD"],
          message:
            "ADMIN_PASSWORD must be set to a strong value (>=12 chars, not a known default) in production",
        });
      }
    }
  });

const parsedEnv = envSchema.parse(process.env);

const baseUrl = parsedEnv.VITE_API_URL || parsedEnv.BASE_URL || "https://chloemlla.com";
const frontendBaseUrl = parsedEnv.FRONTEND_URL || "https://chloemlla.com";
const openaiApiKey = parsedEnv.OPENAI_KEY || parsedEnv.OPENAI_API_KEY;
// 单一主密钥：JWT 签名密钥不再独立配置，统一由 AES_KEY 经 HKDF(KL.JWT) 派生。
// 旧 JWT_SECRET 仅作过渡兼容候选（部署时切换即一次性登出，已确认接受）。
const jwtSecretConfigured = Boolean((process.env.AES_KEY || "").trim() || (process.env.JWT_SECRET || "").trim());
const jwtSecret = deriveSecretHex(KL.JWT);
const signSecretKey = parsedEnv.SIGN_SECRET_KEY || "";
const adminPassword = parsedEnv.ADMIN_PASSWORD || "";
const adminOperationPassword = parsedEnv.ADMIN_OPERATION_PASSWORD || adminPassword;
const serverPassword = parsedEnv.SERVER_PASSWORD || "";
// Weak/default admin credentials are a common root cause of admin account
// takeover. Known defaults and short passwords are trivially guessed.
if (process.env.NODE_ENV === "production") {
  const weakAdminPassword =
    !adminOperationPassword ||
    adminOperationPassword.length < 12 ||
    /^(admin|admin123|123456|password|passw0rd)$/i.test(adminOperationPassword);
  if (weakAdminPassword) {
    console.warn(
      "[config] WARNING: ADMIN_PASSWORD is missing, a known default, or shorter than 12 characters. " +
        "The admin account is at risk of brute-force takeover. Set a long unique ADMIN_PASSWORD " +
        "(and ADMIN_OPERATION_PASSWORD) in production.",
    );
  }
  if (parsedEnv.ADMIN_USERNAME === "admin") {
    console.warn(
      "[config] WARNING: ADMIN_USERNAME is the default 'admin'. Consider setting a non-default admin username.",
    );
  }
}
const publicShortUrlEnabled = parsedEnv.PUBLIC_SHORT_URL_ENABLED === true;
const publicShortUrlPassword = parsedEnv.PUBLIC_SHORT_URL_PASSWORD;
const emailRuntimeDefaults: EmailRuntimeConfig = {
  enabled: Boolean(parsedEnv.RESEND_API_KEY),
  resendDomain: parsedEnv.RESEND_DOMAIN,
  resendApiKey: parsedEnv.RESEND_API_KEY || "",
  quotaTotal: Number(process.env.RESEND_QUOTA_TOTAL) || 100,
  outemailEnabled:
    parsedEnv.OUTEMAIL_ENABLED === true ||
    parsedEnv.VITE_OUTEMAIL_ENABLED === true ||
    parsedEnv.RESEND_OUTEMAIL_ENABLED === true,
  outemailDomain: parsedEnv.OUTEMAIL_DOMAIN || parsedEnv.RESEND_DOMAIN_OUT || parsedEnv.RESEND_DOMAIN,
  outemailApiKey: parsedEnv.OUTEMAIL_API_KEY || parsedEnv.RESEND_API_OUT || parsedEnv.RESEND_API_KEY || "",
  // The shared outemail code is managed by RuntimeConfigService / Env Manager,
  // not by process environment variables.
  outemailCode: "",
  outemailQuotaTotal: Number(process.env.OUTEMAIL_QUOTA_TOTAL || process.env.RESEND_QUOTA_TOTAL) || 100,
};

export const compileTimeConfig = Object.freeze({
  timezone: "Asia/Shanghai",
  audioDir: path.join(process.cwd(), "finish"),
  dataDir: path.join(process.cwd(), "data"),
  logsDir: path.join(process.cwd(), "logs"),
  runtimeMutableKeys: ["IPQS", "LINUXDO", "GOOGLE_AUTH", "DEEPLX", "NEXAI", "TTS", "TTS_PROVIDER", "EMAIL", "ADMIN_SECURITY", "SYNAPSE_ANDROID", "NEXAI_SIGNING", "CDICT_SIGNING", "CDICT_UPSTREAM", "QQ_GUARD_SIGNING", "LUMEN", "PROXYCHECK"] as const,
});

const runtimeDefaults = buildRuntimeConfigDefaults({
  baseUrl,
  frontendBaseUrl,
  jwtSecret,
  adminPassword: adminOperationPassword,
  serverStatusPassword: serverPassword,
  publicShortUrlEnabled,
  publicShortUrlPassword,
  generationCode: normalizeGenerationCode(parsedEnv.GENERATION_CODE),
  ttsProvider: parsedEnv.TTS_PROVIDER,
  ttsDefaultModel: parsedEnv.TTS_DEFAULT_MODEL,
  openAiDefaultModel: parsedEnv.OPENAI_MODEL,
  fishAudioApiKey: parsedEnv.FISH_AUDIO_API_KEY,
  fishAudioBaseUrl: parsedEnv.FISH_AUDIO_BASE_URL,
  fishAudioReferenceId: parsedEnv.FISH_AUDIO_REFERENCE_ID,
  fishAudioModel: parsedEnv.FISH_AUDIO_MODEL,
  email: emailRuntimeDefaults,
  googleClientId: parsedEnv.GOOGLE_CLIENT_ID,
  nexaiGoogleClientId: parsedEnv.NEXAI_GOOGLE_CLIENT_ID || parsedEnv.GOOGLE_CLIENT_ID,
  synapseAndroidPackageName: parsedEnv.SYNAPSE_ANDROID_PACKAGE_NAME,
  synapseAndroidSha256CertFingerprints: parseCsv(
    parsedEnv.SYNAPSE_ANDROID_SHA256_CERT_FINGERPRINTS,
    [],
  ),
  synapseAndroidGoogleClientId: parsedEnv.SYNAPSE_ANDROID_GOOGLE_CLIENT_ID,
  synapseAndroidDisabled: parsedEnv.SYNAPSE_ANDROID_DISABLED,
});

// LINUX DO Credit merchant credentials come from env (not Mongo runtime mutable keys).
runtimeDefaults.linuxdoCredit = {
  ...runtimeDefaults.linuxdoCredit,
  enabled: parsedEnv.LINUXDO_CREDIT_ENABLED === true,
  pid: parsedEnv.LINUXDO_CREDIT_PID || "",
  key: parsedEnv.LINUXDO_CREDIT_KEY || "",
  protocol: parsedEnv.LINUXDO_CREDIT_PROTOCOL || "epay",
  gatewayBase: (parsedEnv.LINUXDO_CREDIT_GATEWAY_BASE || runtimeDefaults.linuxdoCredit.gatewayBase).replace(
    /\/+$/,
    "",
  ),
  privateKey: (parsedEnv.LINUXDO_CREDIT_PRIVATE_KEY || "").replace(/\\n/g, "\n"),
  creditRate: parsedEnv.LINUXDO_CREDIT_RATE || runtimeDefaults.linuxdoCredit.creditRate,
  maxMoney: parsedEnv.LINUXDO_CREDIT_MAX_MONEY || runtimeDefaults.linuxdoCredit.maxMoney,
  notifyUrl: parsedEnv.LINUXDO_CREDIT_NOTIFY_URL || runtimeDefaults.linuxdoCredit.notifyUrl,
  returnUrl: parsedEnv.LINUXDO_CREDIT_RETURN_URL || runtimeDefaults.linuxdoCredit.returnUrl,
};

const linuxDoCreditConfig: LinuxDoCreditRuntimeConfig = { ...runtimeDefaults.linuxdoCredit };

// NexAI request-signature defaults come from env; a stored NEXAI_SIGNING doc overrides them
// at runtime (see src/middleware/nexaiRequestSignature.ts).
runtimeDefaults.nexaiSigning = {
  ...runtimeDefaults.nexaiSigning,
  mode: ((): NexaiSigningRuntimeConfig["mode"] => {
    const raw = (parsedEnv.NEXAI_REQUEST_SIGNING || "").toLowerCase();
    return raw === "off" || raw === "soft" || raw === "enforce" ? raw : runtimeDefaults.nexaiSigning.mode;
  })(),
  appSignSecret: parsedEnv.NEXAI_APP_SIGN_SECRET || "",
  appSignSecretPrev: parsedEnv.NEXAI_APP_SIGN_SECRET_PREV || "",
  maxDriftMs: ((): number => {
    const n = Number(parsedEnv.NEXAI_SIG_MAX_DRIFT_MS);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : runtimeDefaults.nexaiSigning.maxDriftMs;
  })(),
};

// CDict official-client signature defaults come from env; a stored CDICT_SIGNING doc
// overrides them at runtime. Without a secret, every client keeps the baseline IP tier.
runtimeDefaults.cdictSigning = {
  ...runtimeDefaults.cdictSigning,
  mode: ((): CdictSigningRuntimeConfig["mode"] => {
    const raw = (parsedEnv.CDICT_REQUEST_SIGNING || "").toLowerCase();
    return raw === "off" || raw === "soft" || raw === "enforce" ? raw : runtimeDefaults.cdictSigning.mode;
  })(),
  appSignSecret: parsedEnv.CDICT_APP_SIGN_SECRET || "",
  appSignSecretPrev: parsedEnv.CDICT_APP_SIGN_SECRET_PREV || "",
  maxDriftMs: ((): number => {
    const n = Number(parsedEnv.CDICT_SIG_MAX_DRIFT_MS);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : runtimeDefaults.cdictSigning.maxDriftMs;
  })(),
};

// Capture all five deployment knobs in runtime defaults, not just in module constants.
// Stored overrides (including an empty TTS key) survive the shared periodic DB refresh.
runtimeDefaults.cdictUpstream = buildCdictUpstreamDefaultsFromEnv(process.env);

// QQ 群纪律机器人控制通道共享密钥默认来自 env；已存 QQ_GUARD_SIGNING 文档覆盖之。
// 用 process.env（非 parsedEnv schema）是因为这两项尚未进入 env 校验白名单。
runtimeDefaults.qqGuardSigning = {
  ...runtimeDefaults.qqGuardSigning,
  token: process.env.QQ_GUARD_BOT_TOKEN || process.env.QQ_GUARD_SHARED_SECRET || "",
};

// proxycheck.io 的两把 key、官方响应验签密钥与自建 HMAC 主密钥默认来自 env；已存 PROXYCHECK 文档覆盖之。
// 同 qqGuardSigning：用 process.env（非 parsedEnv schema），这几项尚未进入 env 校验白名单。
runtimeDefaults.proxycheck = {
  ...runtimeDefaults.proxycheck,
  apiKey: process.env.PROXYCHECK_API_KEY || runtimeDefaults.proxycheck.apiKey,
  publicApiKey: process.env.PROXYCHECK_PUBLIC_API_KEY || "",
  payloadVerificationKey: process.env.PROXYCHECK_PAYLOAD_VERIFICATION_KEY || "",
  hmacSecret: process.env.PROXYCHECK_HMAC_SECRET || deriveSecretHex(KL.PROXYCHECK_HMAC),
};

// 注册邀请码闸门的默认值来自 env；已存 REGISTRATION_INVITE 文档覆盖之。
// 该开关仅支持在 env-manager 的「注册邀请码」分区配置，env 只是启动默认值（同 proxycheck）。
runtimeDefaults.registrationInvite = {
  ...runtimeDefaults.registrationInvite,
  required: (process.env.REGISTRATION_INVITE_REQUIRED || "").trim().toLowerCase() === "true",
};

// 首访验证闸门的默认值来自 env；已存 FIRST_VISIT_VERIFICATION 文档覆盖之。
// 该开关仅支持在 env-manager 的「首访验证闸门」分区配置，env 只是启动默认值（同注册邀请码）。
runtimeDefaults.firstVisitVerification = {
  ...runtimeDefaults.firstVisitVerification,
  enabled: parsedEnv.ENABLE_FIRST_VISIT_VERIFICATION ?? runtimeDefaults.firstVisitVerification.enabled,
};

/**
 * 环境变量里的 PEM 私钥常被压成一行（`\n` 是字面量），直接喂给 JWT 签名会失败。
 * 这里统一还原换行；已经是真多行的值原样保留。
 */
function normalizePlayIntegrityPrivateKey(raw: string | undefined): string {
  const value = (raw || "").trim();
  if (!value) return "";
  return value.includes("\\n") ? value.replace(/\\n/g, "\n") : value;
}

// Play Integrity 设备证明的默认值来自 env；已存 MOBILE_TOKEN_INTEGRITY 文档覆盖之。
// 私钥属于机密，用 process.env（非 parsedEnv schema），同 proxycheck。
// 注意：不在这里决定 mode —— 是否参与判定只能由运行时配置升档，避免某台机器
// 仅仅因为设了服务账号就把全网客户端挡在降级路径上。
runtimeDefaults.mobileTokenIntegrity = {
  ...runtimeDefaults.mobileTokenIntegrity,
  cloudProjectNumber: (process.env.PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER || "").trim(),
  packageName: (process.env.PLAY_INTEGRITY_PACKAGE_NAME || "").trim() || runtimeDefaults.mobileTokenIntegrity.packageName,
  serviceAccountEmail: (process.env.PLAY_INTEGRITY_SERVICE_ACCOUNT_EMAIL || "").trim(),
  serviceAccountPrivateKey: normalizePlayIntegrityPrivateKey(
    process.env.PLAY_INTEGRITY_SERVICE_ACCOUNT_PRIVATE_KEY,
  ),
};

// Project Lumen server-side config defaults come from env; a stored LUMEN doc
// overrides them at runtime (see src/config/lumen.ts).
runtimeDefaults.lumen = buildLumenConfigFromEnv();

RuntimeConfigService.configureDefaults(runtimeDefaults);

export const startupConfig = Object.freeze({
  nodeEnv: parsedEnv.NODE_ENV,
  port: parsedEnv.PORT,
  baseUrl,
  frontendBaseUrl,
  adminUsername: parsedEnv.ADMIN_USERNAME,
  adminPassword,
  jwtSecret,
  signSecretKey,
  configuredSecrets: {
    openaiApiKey: Boolean(openaiApiKey),
    jwtSecret: jwtSecretConfigured,
    signSecretKey: Boolean(parsedEnv.SIGN_SECRET_KEY),
    adminPassword: Boolean(parsedEnv.ADMIN_PASSWORD),
    adminOperationPassword: Boolean(parsedEnv.ADMIN_OPERATION_PASSWORD || parsedEnv.ADMIN_PASSWORD),
    serverPassword: Boolean(parsedEnv.SERVER_PASSWORD),
    passwordEncryptionKey: Boolean(process.env.PASSWORD_ENCRYPTION_KEY || process.env.AES_KEY || parsedEnv.JWT_SECRET),
  },
  jwtExpiresIn: parsedEnv.JWT_EXPIRES_IN,
  bcryptSaltRounds: BCRYPT_SALT_ROUNDS,
  localIps: ["127.0.0.1", "::1"],
  openai: {
    apiKey: openaiApiKey,
    baseUrl: parsedEnv.OPENAI_BASE_URL,
    model: parsedEnv.OPENAI_MODEL,
    voice: parsedEnv.OPENAI_VOICE,
    responseFormat: parsedEnv.OPENAI_RESPONSE_FORMAT,
    speed: parsedEnv.OPENAI_SPEED,
  },
  redis: {
    url: parsedEnv.REDIS_URL || "",
    enabled: Boolean(parsedEnv.REDIS_URL),
  },
  mongo: {
    uri: parsedEnv.MONGO_URI || parsedEnv.MONGODB_URI || "",
    database: parsedEnv.MONGO_DB,
  },
  turnstile: {
    secretKey: parsedEnv.TURNSTILE_SECRET_KEY,
    siteKey: parsedEnv.TURNSTILE_SITE_KEY,
  },
  security: {
    wafEnabled: parsedEnv.WAF_ENABLED ?? true,
    auditLogMasking: parsedEnv.AUDIT_LOG_MASKING ?? true,
    enableFirstVisitVerification: parsedEnv.ENABLE_FIRST_VISIT_VERIFICATION ?? true,
  },
  email: {
    resendApiKey: parsedEnv.RESEND_API_KEY,
    resendDomain: parsedEnv.RESEND_DOMAIN,
    outemail: {
      enabled:
        parsedEnv.OUTEMAIL_ENABLED === true ||
        parsedEnv.VITE_OUTEMAIL_ENABLED === true ||
        parsedEnv.RESEND_OUTEMAIL_ENABLED === true,
      domain: parsedEnv.OUTEMAIL_DOMAIN || parsedEnv.RESEND_DOMAIN_OUT || parsedEnv.RESEND_DOMAIN,
      apiKey: parsedEnv.OUTEMAIL_API_KEY || parsedEnv.RESEND_API_OUT || parsedEnv.RESEND_API_KEY,
    },
  },
  serverPassword,
  publicShortUrl: {
    enabled: publicShortUrlEnabled,
    password: publicShortUrlPassword,
  },
  ipBanStorage: parsedEnv.REDIS_URL ? ("redis" as const) : ("mongo" as const),
  ipfs: {
    uploadUrl: parsedEnv.IPFS_UPLOAD_URL,
    userAgent: parsedEnv.IPFS_UA,
    bypassUaKeyword: parsedEnv.IPFS_BYPASS_UA_KEYWORD,
    allowAllFileTypes: parsedEnv.IPFS_ALLOW_ALL_FILE_TYPES,
    devSkipTurnstile: parsedEnv.IPFS_DEV_SKIP_TURNSTILE,
  },
  imageBed: {
    apiUrl: parsedEnv.IMAGE_BED_API_URL,
    cdnDomain: parsedEnv.IMAGE_BED_CDN_DOMAIN,
    storageDestination: parsedEnv.IMAGE_BED_STORAGE_DESTINATION,
    outputFormat: parsedEnv.IMAGE_BED_OUTPUT_FORMAT,
  },
});

export const runtimeMutableConfig = {
  defaults: runtimeDefaults,
  get ipqs(): IpqsRuntimeConfig {
    return RuntimeConfigService.getCachedConfig().ipqs;
  },
  get proxycheck(): ProxycheckRuntimeConfig {
    return RuntimeConfigService.getCachedConfig().proxycheck;
  },
  get firstVisitVerification(): FirstVisitVerificationRuntimeConfig {
    return RuntimeConfigService.getCachedConfig().firstVisitVerification;
  },
  get mobileTokenIntegrity(): MobileTokenIntegrityRuntimeConfig {
    return RuntimeConfigService.getCachedConfig().mobileTokenIntegrity;
  },
  get mobileTokenRotationRisk(): MobileTokenRotationRiskRuntimeConfig {
    return RuntimeConfigService.getCachedConfig().mobileTokenRotationRisk;
  },
  get accountRisk(): AccountRiskRuntimeConfig {
    return RuntimeConfigService.getCachedConfig().accountRisk;
  },
  get securitySession(): SecuritySessionRuntimeConfig {
    return RuntimeConfigService.getCachedConfig().securitySession;
  },
  get regionPolicy(): RegionPolicyRuntimeConfig {
    return RuntimeConfigService.getCachedConfig().regionPolicy;
  },
  get linuxdo(): LinuxDoRuntimeConfig {
    return RuntimeConfigService.getCachedConfig().linuxdo;
  },
  get googleAuth(): GoogleAuthRuntimeConfig {
    return RuntimeConfigService.getCachedConfig().googleAuth;
  },
  get synapseAndroid() {
    return RuntimeConfigService.getCachedConfig().synapseAndroid;
  },
  get deeplx(): DeepLXRuntimeConfig {
    return RuntimeConfigService.getCachedConfig().deeplx;
  },
  get nexai(): NexaiRuntimeConfig {
    return RuntimeConfigService.getCachedConfig().nexai;
  },
  get nexaiSigning(): NexaiSigningRuntimeConfig {
    return RuntimeConfigService.getCachedConfig().nexaiSigning;
  },
  get cdictSigning(): CdictSigningRuntimeConfig {
    return RuntimeConfigService.getCachedConfig().cdictSigning;
  },
  get cdictUpstream(): CdictUpstreamRuntimeConfig {
    return RuntimeConfigService.getCachedConfig().cdictUpstream;
  },
  get tts(): TtsRuntimeConfig {
    return RuntimeConfigService.getCachedConfig().tts;
  },
  get ttsProvider(): TtsProviderRuntimeConfig {
    return RuntimeConfigService.getCachedConfig().ttsProvider;
  },
  get email(): EmailRuntimeConfig {
    return RuntimeConfigService.getCachedConfig().email;
  },
  get adminSecurity(): AdminSecurityRuntimeConfig {
    return RuntimeConfigService.getCachedConfig().adminSecurity;
  },
};

export const config = {
  port: startupConfig.port,
  openaiApiKey: startupConfig.openai.apiKey,
  openaiBaseUrl: startupConfig.openai.baseUrl,
  openaiModel: startupConfig.openai.model,
  openaiVoice: startupConfig.openai.voice,
  openaiResponseFormat: startupConfig.openai.responseFormat,
  openaiSpeed: startupConfig.openai.speed,
  audioDir: compileTimeConfig.audioDir,
  adminUsername: startupConfig.adminUsername,
  adminPassword: startupConfig.adminPassword,
  localIps: startupConfig.localIps,
  baseUrl: startupConfig.baseUrl,
  jwtSecret: startupConfig.jwtSecret,
  signSecretKey: startupConfig.signSecretKey,
  jwtExpiresIn: startupConfig.jwtExpiresIn,
  bcryptSaltRounds: startupConfig.bcryptSaltRounds,
  turnstile: startupConfig.turnstile,
  redis: startupConfig.redis,
  ipBanStorage: startupConfig.ipBanStorage,
  // 运行期可改：读 FIRST_VISIT_VERIFICATION 缓存，env-manager 保存后无需重启即生效（多实例 ≤ 10s 收敛）。
  // startupConfig.security.enableFirstVisitVerification 仍是启动时 env 声明值，只供诊断/日志用。
  get enableFirstVisitVerification() {
    return runtimeMutableConfig.firstVisitVerification.enabled;
  },
  frontendBaseUrl: startupConfig.frontendBaseUrl,
  auditLogMasking: startupConfig.security.auditLogMasking,
  get adminOperationPassword() {
    /** 明文操作口令；仅在「口令来自环境变量/启动默认、未在后台改过」时非空。 */
    return runtimeMutableConfig.adminSecurity.operationPassword;
  },
  get serverStatusPassword() {
    /** 明文服务器状态口令；同上，后台改过则为空（哈希在运行时配置里）。 */
    return runtimeMutableConfig.adminSecurity.serverStatusPassword;
  },
  get publicShortUrl() {
    const adminSecurity = runtimeMutableConfig.adminSecurity;
    return {
      enabled: adminSecurity.publicShortUrlEnabled,
      /**
       * 明文服务口令。R3-06 后，**在后台保存过的口令一律以 bcrypt 哈希入账**，
       * 此时本字段为空串 —— 任何「配了没」的判断请用 `hasPassword`（或
       * `RuntimeConfigService.hasAdminSecurityPassword`），不要用 `!password`，
       * 否则会把「已配置」误报成「未配置」。
       */
      password: adminSecurity.publicShortUrlPassword,
      hasPassword: Boolean(adminSecurity.publicShortUrlPassword || adminSecurity.publicShortUrlPasswordHash),
    };
  },
  get ipqs() {
    return runtimeMutableConfig.ipqs;
  },
  get proxycheck() {
    return runtimeMutableConfig.proxycheck;
  },
  get accountRisk() {
    return runtimeMutableConfig.accountRisk;
  },
  get mobileTokenRotationRisk() {
    return runtimeMutableConfig.mobileTokenRotationRisk;
  },
  get securitySession() {
    return runtimeMutableConfig.securitySession;
  },
  get regionPolicy() {
    return runtimeMutableConfig.regionPolicy;
  },
  get linuxdo() {
    return runtimeMutableConfig.linuxdo;
  },
  /** LINUX DO Credit merchant config (env-backed). */
  get linuxdoCredit(): LinuxDoCreditRuntimeConfig {
    return linuxDoCreditConfig;
  },
  get googleAuth() {
    return runtimeMutableConfig.googleAuth;
  },
  get synapseAndroid() {
    return runtimeMutableConfig.synapseAndroid;
  },
  get deeplx() {
    return runtimeMutableConfig.deeplx;
  },
  get nexai() {
    return runtimeMutableConfig.nexai;
  },
  get cdictUpstream() {
    return runtimeMutableConfig.cdictUpstream;
  },
  get tts() {
    return runtimeMutableConfig.tts;
  },
  get generationCode() {
    return runtimeMutableConfig.tts.generationCode;
  },
  get generationCodeConfigured() {
    return isGenerationCodeConfigured(runtimeMutableConfig.tts.generationCode);
  },
};

export type AppConfig = typeof config;

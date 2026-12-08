import bcrypt from "bcrypt";
import { BCRYPT_SALT_ROUNDS } from '../config/passwordPolicy';
import {
  buildRuntimeConfigDefaults,
  cloneRuntimeConfigDefaults,
  type AdminSecurityRuntimeConfig,
  type AccountRiskRuntimeConfig,
  type SecuritySessionRuntimeConfig,
  type RegionPolicyRuntimeConfig,
  type CdictSigningRuntimeConfig,
  type DeepLXRuntimeConfig,
  type EmailRuntimeConfig,
  type FirstVisitVerificationRuntimeConfig,
  type GoogleAuthRuntimeConfig,
  type IpqsRuntimeConfig,
  type LinuxDoRuntimeConfig,
  type LumenRuntimeConfig,
  type MobileTokenIntegrityRuntimeConfig,
  type MobileTokenRotationRiskRuntimeConfig,
  type NexaiRuntimeConfig,
  type NexaiSigningRuntimeConfig,
  type ProxycheckRuntimeConfig,
  type QqGuardSigningRuntimeConfig,
  type RegistrationInviteRuntimeConfig,
  type RuntimeConfigDefaults,
  type SynapseAndroidRuntimeConfig,
  type TicketAttachmentRuntimeConfig,
  type TtsRuntimeConfig,
} from "../config/runtimeConfigDefaults";
import {
  mergeTtsProviderAdminUpdate,
  normalizeTtsProviderRuntimeConfig,
  resolveEnabledTtsProviders,
  type TtsProviderOption,
  type TtsProviderRuntimeConfig,
} from "../config/ttsProviderConfig";
import {
  CdictUpstreamValidationError,
  maskedCdictUpstreamSetting,
  mergeCdictUpstreamUpdate,
  normalizeStoredCdictUpstreamConfig,
} from "../config/cdictUpstreamConfig";
import { validatePublicUrl } from "../utils/ssrfGuard";
import { formatFishAudioCatalogCurl } from "../config/fishAudioCatalog";
import { resolveEdgeVoiceOptions } from "../tts/edge/edge.voices";
import { type RuntimeConfigKey, RuntimeConfigModel } from "../models/runtimeConfigModel";
import { refreshLumenConfig } from "../config/lumen";
import {
  assertStrongGenerationCode,
  normalizeGenerationCode,
} from "../utils/generationCodePolicy";
import logger from "../utils/logger";
import { normalizeScamalyticsUser, validateScamalyticsUser } from "../utils/scamalytics";
import { timingSafeStringEqual } from "../utils/timingSafeCompare";
import {
  BilibiliExtensionBundleError,
  normalizeStoredExtensionConfig,
  parseExtensionConfigPatch,
  readLegacyExtensionConfig,
} from "./bilibiliExtensionBundle";
import { mongoose } from "./mongoService";
import { assessStoredVerificationKey, PROXYCHECK_HMAC_KEY_LENGTH } from "./proxycheckSignature";

const FALLBACK_BASE_URL = "https://chloemlla.com";
const FALLBACK_FRONTEND_URL = "https://chloemlla.com";
const DURATION_PATTERN = /^\d+[smhd]$/i;
const RESEND_API_KEY_PATTERN = /^re_\w{8,}/;
const DOMAIN_PATTERN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const TRUSTED_DEEPLX_BASE_URL = "https://api.deeplx.org";

let runtimeConfigDefaults: RuntimeConfigDefaults = buildRuntimeConfigDefaults({
  baseUrl: FALLBACK_BASE_URL,
  frontendBaseUrl: FALLBACK_FRONTEND_URL,
  jwtSecret: "",
  adminPassword: "",
  serverStatusPassword: "",
  publicShortUrlEnabled: false,
  publicShortUrlPassword: "",
  generationCode: "",
  email: {
    enabled: false,
    resendDomain: "chloemlla.com",
    resendApiKey: "",
    quotaTotal: 100,
    outemailEnabled: false,
    outemailDomain: "chloemlla.com",
    outemailApiKey: "",
    outemailCode: "",
    outemailQuotaTotal: 100,
  },
});

let runtimeConfigCache: RuntimeConfigDefaults = cloneRuntimeConfigDefaults(runtimeConfigDefaults);
const loadedKeys = new Set<RuntimeConfigKey>();
let initialized = false;
let bilibiliExtensionMigrationChecked = false;
let bilibiliExtensionWriteRevision = 0;

const HOT_CONFIG_CACHE_TTL_MS = 10_000;
// G5-03: 安全相关 key（各 signing 类密钥、adminSecurity）用更短的 TTL，尽量每次读库。
const SECURITY_CONFIG_CACHE_TTL_MS = 1_000;
const SECURITY_CONFIG_KEYS = new Set<RuntimeConfigKey>(["NEXAI_SIGNING", "CDICT_SIGNING", "QQ_GUARD_SIGNING", "ADMIN_SECURITY"]);
const hotConfigCacheExpiry = new Map<RuntimeConfigKey, number>();

function hotCacheTtlMs(key: RuntimeConfigKey): number {
  return SECURITY_CONFIG_KEYS.has(key) ? SECURITY_CONFIG_CACHE_TTL_MS : HOT_CONFIG_CACHE_TTL_MS;
}

function isHotCacheFresh(key: RuntimeConfigKey): boolean {
  const expiresAt = hotConfigCacheExpiry.get(key);
  return expiresAt !== undefined && expiresAt > Date.now();
}

function markHotCacheFresh(key: RuntimeConfigKey): void {
  hotConfigCacheExpiry.set(key, Date.now() + hotCacheTtlMs(key));
}

function invalidateHotCache(key: RuntimeConfigKey): void {
  hotConfigCacheExpiry.delete(key);
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function hasOwnKey(value: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function normalizeString(value: unknown, fallback: string, maxLength = 2048): string {
  if (typeof value !== "string") return fallback;
  return value.trim().slice(0, maxLength);
}

function normalizeOptionalString(value: unknown, fallback: string, maxLength = 2048): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, maxLength) : "";
}

function normalizeUrl(value: unknown, fallback: string): string {
  const candidate = normalizeString(value, fallback);
  if (!candidate) return fallback;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString().replace(/\/+$/, "");
    }
  } catch (_error) {
    return fallback;
  }

  return fallback;
}

function normalizeDomain(value: unknown, fallback: string): string {
  const candidate = normalizeOptionalString(value, fallback, 253).toLowerCase();
  if (!candidate) return fallback;
  return DOMAIN_PATTERN.test(candidate) ? candidate : fallback;
}

function normalizeDuration(value: unknown, fallback: string): string {
  const candidate = normalizeString(value, fallback, 32);
  return DURATION_PATTERN.test(candidate) ? candidate : fallback;
}

function normalizeInteger(value: unknown, fallback: number, min: number, max: number): number {
  const candidate = Number(value);
  if (!Number.isFinite(candidate)) return fallback;
  return Math.min(max, Math.max(min, Math.round(candidate)));
}

function normalizeBoolean(value: unknown, fallback: boolean): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["true", "1", "yes", "on"].includes(normalized)) return true;
    if (["false", "0", "no", "off"].includes(normalized)) return false;
  }
  return fallback;
}

function normalizeStringArray(value: unknown, fallback: string[]): string[] {
  const source = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[\r\n,]+/) : fallback;

  const normalized = source.map((item) => (typeof item === "string" ? item.trim() : "")).filter(Boolean);

  return Array.from(new Set(normalized));
}

function maskSecret(value: string): string {
  if (!value) return "";
  if (value.length <= 6) return "*".repeat(value.length);
  return `${value.slice(0, 2)}***${value.slice(-4)}`;
}

// Older settings pages submit the masked GET value along with unrelated edits.
// A display placeholder must never replace the credential used to send mail.
function preserveMaskedEmailSecret(input: unknown, current: string, maxLength: number): string {
  if (typeof input !== "string" || !input.trim()) return current;
  const candidate = input.trim();
  if (candidate === maskSecret(current) || /^\*+$/.test(candidate) || /^.{2}\*{3}.{4}$/.test(candidate)) {
    return current;
  }
  return candidate.slice(0, maxLength);
}

function buildDeepLXTranslateUrl(baseUrl: string, apiKey: string): string {
  const normalizedBaseUrl = baseUrl.replace(/\/+$/, "");
  const keySegment = apiKey.trim() || "<api-key>";
  return `${normalizedBaseUrl}/${keySegment}/translate`;
}

function normalizeDeepLXBaseUrl(value: unknown, fallback: string): string {
  const candidate = normalizeUrl(value, fallback);

  try {
    const parsed = new URL(candidate);
    if (
      parsed.protocol === "https:" &&
      parsed.hostname.toLowerCase() === "api.deeplx.org" &&
      !parsed.username &&
      !parsed.password &&
      (!parsed.pathname || parsed.pathname === "/")
    ) {
      return TRUSTED_DEEPLX_BASE_URL;
    }
  } catch {
    return fallback;
  }

  return fallback;
}

function normalizeStoredIpqsConfig(value: unknown, defaults = runtimeConfigDefaults.ipqs): IpqsRuntimeConfig {
  const raw = asObject(value);
  const apiKeys = normalizeStringArray(raw.apiKeys, defaults.apiKeys);
  const scamalyticsUser = normalizeScamalyticsUser(raw.scamalyticsUser, defaults.scamalyticsUser || "");
  const enabled = normalizeBoolean(raw.enabled, defaults.enabled);

  return {
    apiKeys,
    scamalyticsUser,
    enabled: enabled && (apiKeys.length > 0 || scamalyticsUser.length > 0),
    strictness: normalizeInteger(raw.strictness, defaults.strictness, 0, 3),
    allowPublicAccessPoints: normalizeBoolean(raw.allowPublicAccessPoints, defaults.allowPublicAccessPoints),
    lighterPenalties: normalizeBoolean(raw.lighterPenalties, defaults.lighterPenalties),
    timeoutMs: normalizeInteger(raw.timeoutMs, defaults.timeoutMs, 1000, 60000),
    monthlyQuotaPerKey: normalizeInteger(raw.monthlyQuotaPerKey, defaults.monthlyQuotaPerKey, 1, 1_000_000),
    challengeFraudScore: normalizeInteger(raw.challengeFraudScore, defaults.challengeFraudScore, 0, 100),
    tokenTtlMinutes: normalizeInteger(raw.tokenTtlMinutes, defaults.tokenTtlMinutes, 1, 1440),
    failOpen: normalizeBoolean(raw.failOpen, defaults.failOpen),
  };
}

function normalizeStoredLinuxDoConfig(value: unknown, defaults = runtimeConfigDefaults.linuxdo): LinuxDoRuntimeConfig {
  const raw = asObject(value);

  const normalizeLinuxDoFrontendCallbackUrl = (candidate: unknown, fallback: string): string => {
    const normalized = normalizeUrl(candidate, fallback);
    try {
      const url = new URL(normalized);
      url.pathname = "/auth/linuxdo/callback";
      url.search = "";
      url.hash = "";
      return url.toString();
    } catch {
      return fallback;
    }
  };

  return {
    clientId: normalizeOptionalString(raw.clientId, defaults.clientId, 512),
    clientSecret: normalizeOptionalString(raw.clientSecret, defaults.clientSecret, 1024),
    discoveryUrl: normalizeUrl(raw.discoveryUrl, defaults.discoveryUrl),
    scopes: normalizeString(raw.scopes, defaults.scopes, 512),
    authorizationEndpoint: normalizeUrl(raw.authorizationEndpoint, defaults.authorizationEndpoint),
    tokenEndpoint: normalizeUrl(raw.tokenEndpoint, defaults.tokenEndpoint),
    userEndpoint: normalizeUrl(raw.userEndpoint, defaults.userEndpoint),
    forumBaseUrl: normalizeUrl(raw.forumBaseUrl, defaults.forumBaseUrl),
    callbackUrl: normalizeUrl(raw.callbackUrl, defaults.callbackUrl),
    frontendCallbackUrl: normalizeLinuxDoFrontendCallbackUrl(
      raw.frontendCallbackUrl,
      defaults.frontendCallbackUrl,
    ),
  };
}

/** Google Identity Services requires a Web application OAuth client ID. */
export const GOOGLE_WEB_CLIENT_ID_PATTERN = /^[\w-]+\.apps\.googleusercontent\.com$/i;

export function isValidGoogleWebClientId(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  return GOOGLE_WEB_CLIENT_ID_PATTERN.test(trimmed);
}

/**
 * Extract client_id from admin form payloads or Google Cloud Console OAuth JSON.
 * Preference order follows GSI Web requirements:
 * 1) web.client_id (Web application)
 * 2) top-level clientId / client_id
 * 3) installed.client_id (Desktop) — last resort for diagnostics only
 */
export function extractGoogleAuthClientId(value: unknown): string {
  const raw = asObject(value);
  const web = asObject(raw.web);
  const installed = asObject(raw.installed);

  const webClientId = normalizeOptionalString(web.clientId ?? web.client_id, "", 512);
  if (webClientId) {
    return webClientId;
  }

  const plainClientId = normalizeOptionalString(raw.clientId ?? raw.client_id, "", 512);
  if (plainClientId) {
    return plainClientId;
  }

  return normalizeOptionalString(installed.clientId ?? installed.client_id, "", 512);
}

export function looksLikeGoogleOAuthClientJson(value: unknown): boolean {
  const raw = asObject(value);

  return hasOwnKey(raw, "web") || hasOwnKey(raw, "installed") || hasOwnKey(raw, "client_id") || hasOwnKey(raw, "clientId");
}

/**
 * Desktop/Installed-only OAuth client JSON is incompatible with GSI Web Sign-In.
 * Official guide: create a "Web application" OAuth client.
 */
export function isInstalledOnlyGoogleOAuthClientJson(value: unknown): boolean {
  const raw = asObject(value);
  if (!hasOwnKey(raw, "installed")) {
    return false;
  }
  if (hasOwnKey(raw, "web")) {
    return false;
  }

  const plainClientId = normalizeOptionalString(raw.clientId ?? raw.client_id, "", 512);
  return !plainClientId;
}

export function assertGoogleAuthClientIdForGsi(clientId: string, source: "json" | "form" = "form"): string {
  const normalized = clientId.trim();
  if (!normalized) {
    throw new Error(source === "json" ? "Google OAuth JSON 中缺少 client_id" : "Google Client ID 不能为空");
  }
  if (!isValidGoogleWebClientId(normalized)) {
    throw new Error(
      "Google Client ID 格式无效。GSI Web 登录需要形如 xxx.apps.googleusercontent.com 的 Web application Client ID。",
    );
  }
  return normalized;
}

function normalizeStoredGoogleAuthConfig(
  value: unknown,
  defaults = runtimeConfigDefaults.googleAuth,
): GoogleAuthRuntimeConfig {
  const extracted = extractGoogleAuthClientId(value);
  const candidate = extracted || defaults.clientId;
  return {
    clientId: isValidGoogleWebClientId(candidate) ? candidate.trim() : "",
  };
}

function normalizeStoredDeepLXConfig(value: unknown, defaults = runtimeConfigDefaults.deeplx): DeepLXRuntimeConfig {
  const raw = asObject(value);

  return {
    baseUrl: normalizeDeepLXBaseUrl(raw.baseUrl, defaults.baseUrl),
    apiKey: normalizeOptionalString(raw.apiKey, defaults.apiKey, 2048),
  };
}

function normalizeStoredNexaiConfig(value: unknown, defaults = runtimeConfigDefaults.nexai): NexaiRuntimeConfig {
  const raw = asObject(value);
  const google = asObject(raw.google);
  const github = asObject(raw.github);

  return {
    jwtSecret: normalizeOptionalString(raw.jwtSecret, defaults.jwtSecret, 1024),
    jwtExpiresIn: normalizeDuration(raw.jwtExpiresIn, defaults.jwtExpiresIn),
    refreshExpiresIn: normalizeDuration(raw.refreshExpiresIn, defaults.refreshExpiresIn),
    google: {
      clientId: normalizeOptionalString(google.clientId, defaults.google.clientId, 512),
    },
    github: {
      clientId: normalizeOptionalString(github.clientId, defaults.github.clientId, 512),
      clientSecret: normalizeOptionalString(github.clientSecret, defaults.github.clientSecret, 1024),
    },
    frontendUrl: normalizeUrl(raw.frontendUrl, defaults.frontendUrl),
  };
}

// 弱码告警节流：周期刷新每 10s 全量 normalize 会反复触发同一条告警，节流后每 5 分钟最多一条，
// 避免日志被刷屏；安全语义不变（弱码仍被拒绝，共享码闸门保持关闭）。
let lastWeakGenerationCodeWarnAt = 0;
const WEAK_GENERATION_CODE_WARN_INTERVAL_MS = 5 * 60 * 1000;

function normalizeStoredTtsConfig(value: unknown, defaults = runtimeConfigDefaults.tts): TtsRuntimeConfig {
  const raw = asObject(value);
  // 优先使用存储值（Mongo 是权威）；未配置时回退到运行时默认（env GENERATION_CODE）。
  // 存储值只可能来自写入路径（已强制强度校验）或历史遗留；弱值一律拒绝并关闭共享码闸门，
  // 不因环境默认值而放宽（2026-09-06 生产遗留弱码 "1145" 由数据层清空，见 audit 文档）。
  const candidate = normalizeGenerationCode(
    typeof raw.generationCode === "string" && raw.generationCode.trim().length > 0
      ? raw.generationCode
      : defaults.generationCode,
  );
  let generationCode = "";
  if (candidate) {
    try {
      generationCode = assertStrongGenerationCode(candidate, "generationCode");
    } catch {
      const now = Date.now();
      if (now - lastWeakGenerationCodeWarnAt >= WEAK_GENERATION_CODE_WARN_INTERVAL_MS) {
        lastWeakGenerationCodeWarnAt = now;
        logger.warn("[RuntimeConfig] Ignoring weak TTS generation code from storage/defaults");
      }
      generationCode = "";
    }
  }

  return {
    generationCode,
  };
}

function normalizeStoredTtsProviderConfig(
  value: unknown,
  defaults = runtimeConfigDefaults.ttsProvider,
): TtsProviderRuntimeConfig {
  return normalizeTtsProviderRuntimeConfig(value, defaults);
}

function normalizeStoredEmailConfig(value: unknown, defaults = runtimeConfigDefaults.email): EmailRuntimeConfig {
  const raw = asObject(value);

  return {
    enabled: normalizeBoolean(raw.enabled, defaults.enabled),
    resendDomain: normalizeDomain(raw.resendDomain, defaults.resendDomain),
    resendApiKey: normalizeOptionalString(raw.resendApiKey, defaults.resendApiKey, 2048),
    quotaTotal: normalizeInteger(raw.quotaTotal, defaults.quotaTotal, 1, 1_000_000),
    outemailEnabled: normalizeBoolean(raw.outemailEnabled, defaults.outemailEnabled),
    outemailDomain: normalizeDomain(raw.outemailDomain, defaults.outemailDomain),
    outemailApiKey: normalizeOptionalString(raw.outemailApiKey, defaults.outemailApiKey, 2048),
    outemailCode: normalizeOptionalString(raw.outemailCode, defaults.outemailCode, 256),
    outemailQuotaTotal: normalizeInteger(raw.outemailQuotaTotal, defaults.outemailQuotaTotal, 1, 1_000_000),
  };
}

function normalizeStoredAdminSecurityConfig(
  value: unknown,
  defaults = runtimeConfigDefaults.adminSecurity,
): AdminSecurityRuntimeConfig {
  const raw = asObject(value);

  return {
    operationPassword: normalizeOptionalString(raw.operationPassword, defaults.operationPassword, 1024),
    // bcrypt 摘要固定 60 字符；留 200 字节冗余。
    operationPasswordHash: normalizeOptionalString(
      raw.operationPasswordHash,
      defaults.operationPasswordHash ?? "",
      200,
    ),
    serverStatusPassword: normalizeOptionalString(raw.serverStatusPassword, defaults.serverStatusPassword, 1024),
    serverStatusPasswordHash: normalizeOptionalString(
      raw.serverStatusPasswordHash,
      defaults.serverStatusPasswordHash ?? "",
      200,
    ),
    publicShortUrlEnabled: normalizeBoolean(raw.publicShortUrlEnabled, defaults.publicShortUrlEnabled),
    publicShortUrlPassword: normalizeOptionalString(raw.publicShortUrlPassword, defaults.publicShortUrlPassword, 1024),
    publicShortUrlPasswordHash: normalizeOptionalString(
      raw.publicShortUrlPasswordHash,
      defaults.publicShortUrlPasswordHash ?? "",
      200,
    ),
  };
}

// G5-02: DB 键名（大写）→ 运行时缓存属性（camelCase）。与 applyCacheForKey 的 case 一一对应；
// 直接用 `runtimeConfigCache[key]` 索引会因键名大小写不同返回 undefined（且 TS2551）。
// Partial 是因为 RuntimeConfigKey 里的 CDICT_DONATION 没有对应缓存属性（applyCacheForKey 也走 default 告警）。
const RUNTIME_CONFIG_KEY_TO_PROP: Partial<Record<RuntimeConfigKey, keyof RuntimeConfigDefaults>> = {
  IPQS: "ipqs",
  LINUXDO: "linuxdo",
  GOOGLE_AUTH: "googleAuth",
  DEEPLX: "deeplx",
  TTS: "tts",
  TTS_PROVIDER: "ttsProvider",
  EMAIL: "email",
  ADMIN_SECURITY: "adminSecurity",
  SYNAPSE_ANDROID: "synapseAndroid",
  NEXAI_SIGNING: "nexaiSigning",
  CDICT_SIGNING: "cdictSigning",
  CDICT_UPSTREAM: "cdictUpstream",
  QQ_GUARD_SIGNING: "qqGuardSigning",
  PROXYCHECK: "proxycheck",
  REGISTRATION_INVITE: "registrationInvite",
  FIRST_VISIT_VERIFICATION: "firstVisitVerification",
  MOBILE_TOKEN_INTEGRITY: "mobileTokenIntegrity",
  MOBILE_TOKEN_ROTATION_RISK: "mobileTokenRotationRisk",
  ACCOUNT_RISK: "accountRisk",
  SECURITY_SESSION: "securitySession",
  REGION_POLICY: "regionPolicy",
  LUMEN: "lumen",
  NEXAI: "nexai",
  TICKET_ATTACHMENTS: "ticketAttachments",
  BILIBILI_EXTENSION: "bilibiliExtension",
};

function getCacheValueForKey(key: RuntimeConfigKey): Record<string, unknown> {
  const prop = RUNTIME_CONFIG_KEY_TO_PROP[key];
  if (!prop) {
    // 未映射的 key（CDICT_DONATION）当前没有 getter 与缓存属性，视为空存储值。
    return {};
  }
  return runtimeConfigCache[prop] as unknown as Record<string, unknown>;
}

async function readRuntimeConfigDoc(
  key: RuntimeConfigKey,
  options: {
    fallbackOnError?: () => { value: Record<string, unknown>; updatedAt?: Date } | null;
  } = {},
): Promise<{ value: Record<string, unknown>; updatedAt?: Date } | null> {
  // G5-02: Mongo 不可用 ≠ key 未配置。返回当前缓存值，避免 getter 落到 defaults 并写回缓存，
  // 那会把签名强制/IP 风控/管理口令等安全开关静默重置成默认值。
  if (mongoose.connection.readyState !== 1) {
    return { value: getCacheValueForKey(key) };
  }

  try {
    const doc = await RuntimeConfigModel.findOne({ key }).lean().exec();
    if (!doc?.value || typeof doc.value !== "object") return null;

    return {
      value: doc.value as Record<string, unknown>,
      updatedAt: doc.updatedAt,
    };
  } catch (error) {
    logger.warn("[RuntimeConfig] Failed to read runtime configuration", {
      configKey: key,
      error: error instanceof Error ? error.message : String(error),
      fallback: options.fallbackOnError ? "cache-or-defaults" : "none",
    });
    // G5-02: 读库抛错（抖动/超时）同样视为不可用，返回缓存，绝不落 defaults。
    return { value: getCacheValueForKey(key) };
  }
}

/**
 * G5-13: 带版本校验的写入（compare-and-swap）。
 * 以读到的 updatedAt 作为条件，两个管理员并发保存同一 key 时后写者匹配失败返回 409 语义的错误，
 * 避免"读-改-整体覆盖"互相吞更新（密钥类字段被覆盖回旧值尤其危险）。
 */
async function writeRuntimeConfigDoc(
  key: RuntimeConfigKey,
  nextValue: Record<string, unknown>,
  expectedUpdatedAt?: Date,
): Promise<{ updatedAt: Date }> {
  const now = new Date();
  const filter: Record<string, unknown> = { key };
  const hasVersion = expectedUpdatedAt !== undefined;
  if (hasVersion) filter.updatedAt = expectedUpdatedAt;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = await RuntimeConfigModel.findOneAndUpdate(filter as any, { value: nextValue, updatedAt: now }, {
    upsert: !hasVersion,
    returnDocument: "after",
  }).exec();

  if (!result) {
    throw new Error("配置已被其他管理员修改，请刷新后重试");
  }
  return { updatedAt: now };
}


function normalizeSha256FingerprintList(value: unknown, fallback: string[]): string[] {
  const items: string[] = [];
  if (Array.isArray(value)) {
    for (const entry of value) {
      if (typeof entry === "string" && entry.trim()) {
        items.push(entry.trim());
      }
    }
  } else if (typeof value === "string" && value.trim()) {
    for (const entry of value.split(/[\n,]+/)) {
      if (entry.trim()) items.push(entry.trim());
    }
  }

  const normalized = Array.from(
    new Set(
      items
        .map((item) => {
          const trimmed = item.trim();
          if (!trimmed) return "";
          if (trimmed.includes(":")) return trimmed.toUpperCase();
          const compact = trimmed.replace(/[^0-9a-fA-F]/g, "");
          if (compact.length === 64 && /^[0-9a-fA-F]+$/.test(compact)) {
            return compact
              .toUpperCase()
              .match(/.{1,2}/g)!
              .join(":");
          }
          return trimmed.toUpperCase();
        })
        .filter(Boolean),
    ),
  );

  return normalized.length > 0 ? normalized : [...fallback];
}

function normalizeStoredSynapseAndroidConfig(
  value: unknown,
  defaults = runtimeConfigDefaults.synapseAndroid,
): SynapseAndroidRuntimeConfig {
  const obj = asObject(value);
  const packageName = normalizeOptionalString(obj.packageName, defaults.packageName, 200) || defaults.packageName;
  const googleClientId = normalizeOptionalString(
    obj.googleClientId ?? obj.clientId,
    defaults.googleClientId,
    256,
  );
  const disabled =
    obj.disabled === true || obj.disabled === "true" || obj.disabled === 1 || obj.disabled === "1";

  return {
    packageName,
    sha256CertFingerprints: normalizeSha256FingerprintList(
      obj.sha256CertFingerprints ?? obj.fingerprints,
      defaults.sha256CertFingerprints,
    ),
    googleClientId,
    disabled: Boolean(disabled),
  };
}

const SIGNING_MODES = ["off", "soft", "enforce"] as const;
type SigningMode = (typeof SIGNING_MODES)[number];

function normalizeSigningMode(value: unknown, fallback: SigningMode): SigningMode {
  const candidate = typeof value === "string" ? value.trim().toLowerCase() : "";
  return (SIGNING_MODES as readonly string[]).includes(candidate)
    ? (candidate as SigningMode)
    : fallback;
}

function normalizeStoredNexaiSigningConfig(
  value: unknown,
  defaults = runtimeConfigDefaults.nexaiSigning,
): NexaiSigningRuntimeConfig {
  const raw = asObject(value);

  return {
    mode: normalizeSigningMode(raw.mode, defaults.mode),
    appSignSecret: normalizeOptionalString(raw.appSignSecret, defaults.appSignSecret, 1024),
    appSignSecretPrev: normalizeOptionalString(raw.appSignSecretPrev, defaults.appSignSecretPrev, 1024),
    maxDriftMs: normalizeInteger(raw.maxDriftMs, defaults.maxDriftMs, 1000, 24 * 60 * 60 * 1000),
  };
}

function normalizeStoredCdictSigningConfig(
  value: unknown,
  defaults = runtimeConfigDefaults.cdictSigning,
): CdictSigningRuntimeConfig {
  const raw = asObject(value);

  return {
    mode: normalizeSigningMode(raw.mode, defaults.mode),
    appSignSecret: normalizeOptionalString(raw.appSignSecret, defaults.appSignSecret, 1024),
    appSignSecretPrev: normalizeOptionalString(raw.appSignSecretPrev, defaults.appSignSecretPrev, 1024),
    maxDriftMs: normalizeInteger(raw.maxDriftMs, defaults.maxDriftMs, 1000, 24 * 60 * 60 * 1000),
  };
}

function normalizeStoredQqGuardSigningConfig(
  value: unknown,
  defaults = runtimeConfigDefaults.qqGuardSigning,
): QqGuardSigningRuntimeConfig {
  const raw = asObject(value);

  return {
    token: normalizeOptionalString(raw.token, defaults.token, 1024),
    alertEmails: normalizeOptionalString(raw.alertEmails, defaults.alertEmails, 2000),
  };
}

/** 载入时体检只告警一次：周期刷新每 10s 跑一遍，逐次打日志会把日志淹没。 */
let proxycheckStoredKeyWarningLogged = false;

function normalizeStoredProxycheckConfig(
  value: unknown,
  defaults = runtimeConfigDefaults.proxycheck,
): ProxycheckRuntimeConfig {
  const raw = asObject(value);
  const hmacSecret = normalizeOptionalString(raw.hmacSecret, defaults.hmacSecret, 1024);
  // 保存路径会拒绝「长度不对」与「与 hmacSecret 同串」，但存量文档不经过保存路径。
  // 2026-10-02 的线上文档就是 payloadVerificationKey === hmacSecret，之后每次查询都因
  // 上游没带 http_x_signature 抛 proxycheck_signature_header_missing，风控整段 fail_open。
  // 载入时按同一判据当作「未配置」（只依赖 TLS），风险判定立即恢复。
  const verificationKey = assessStoredVerificationKey(
    normalizeOptionalString(raw.payloadVerificationKey, defaults.payloadVerificationKey, 1024),
    hmacSecret,
  );
  if (verificationKey.rejected && !proxycheckStoredKeyWarningLogged) {
    proxycheckStoredKeyWarningLogged = true;
    logger.warn("[RuntimeConfig] PROXYCHECK 的 payloadVerificationKey 不可用，已按未配置处理", {
      reason: verificationKey.rejected,
      consequence: "上游响应不再验签，仅依赖 TLS；请到「IP 风险」分区清除或改为 Dashboard 生成的密钥",
    });
  }

  return {
    enabled: normalizeBoolean(raw.enabled, defaults.enabled),
    apiKey: normalizeOptionalString(raw.apiKey, defaults.apiKey, 1024),
    publicApiKey: normalizeOptionalString(raw.publicApiKey, defaults.publicApiKey, 1024),
    payloadVerificationKey: verificationKey.key,
    hmacSecret,
    cacheTtlHours: normalizeInteger(raw.cacheTtlHours, defaults.cacheTtlHours, 1, 168),
    timeoutMs: normalizeInteger(raw.timeoutMs, defaults.timeoutMs, 1000, 15000),
    dailyQuotaPerKey: normalizeInteger(raw.dailyQuotaPerKey, defaults.dailyQuotaPerKey, 100, 1000000),
    challengeRiskScore: normalizeInteger(raw.challengeRiskScore, defaults.challengeRiskScore, 0, 100),
    blockRiskScore: normalizeInteger(raw.blockRiskScore, defaults.blockRiskScore, 0, 100),
    failOpen: normalizeBoolean(raw.failOpen, defaults.failOpen),
    usePublicKeyForClient: normalizeBoolean(raw.usePublicKeyForClient, defaults.usePublicKeyForClient),
    // 存量文档没有这个字段 -> 回落默认 false，行为与改版前一致。
    trustUnverifiedUpstream: normalizeBoolean(raw.trustUnverifiedUpstream, defaults.trustUnverifiedUpstream),
  };
}

/**
 * Merge a stored LUMEN doc over the current (env-seeded) defaults, so fields the
 * admin did not override keep their env/deployment values.
 */
function normalizeStoredLumenConfig(value: unknown, defaults: LumenRuntimeConfig): LumenRuntimeConfig {
  const raw = asObject(value);

  return {
    enabled: normalizeBoolean(raw.enabled, defaults.enabled),
    adminUsername: normalizeOptionalString(raw.adminUsername, defaults.adminUsername, 256),
    adminPassword: normalizeOptionalString(raw.adminPassword, defaults.adminPassword, 1024),
    adminAutomationToken: normalizeOptionalString(raw.adminAutomationToken, defaults.adminAutomationToken, 1024),
    requestSigningSecret: normalizeOptionalString(raw.requestSigningSecret, defaults.requestSigningSecret, 1024),
    requireRequestSigning: normalizeBoolean(raw.requireRequestSigning, defaults.requireRequestSigning),
    acceptUnverifiedPurchases: normalizeBoolean(raw.acceptUnverifiedPurchases, defaults.acceptUnverifiedPurchases),
    outemailApiKey: normalizeOptionalString(raw.outemailApiKey, defaults.outemailApiKey, 2048),
    outemailApiUrl: normalizeUrl(raw.outemailApiUrl, defaults.outemailApiUrl),
    appVersion: normalizeString(raw.appVersion, defaults.appVersion, 64),
    sessionTtlDays: normalizeInteger(raw.sessionTtlDays, defaults.sessionTtlDays, 1, 3650),
    loginCodeTtlSeconds: normalizeInteger(raw.loginCodeTtlSeconds, defaults.loginCodeTtlSeconds, 30, 86400),
    adminSessionTtlSeconds: normalizeInteger(raw.adminSessionTtlSeconds, defaults.adminSessionTtlSeconds, 60, 86400),
    adminRefreshTtlSeconds: normalizeInteger(raw.adminRefreshTtlSeconds, defaults.adminRefreshTtlSeconds, 60, 31536000),
    accessTokenTtlSeconds: normalizeInteger(raw.accessTokenTtlSeconds, defaults.accessTokenTtlSeconds, 60, 7200),
    refreshTokenTtlSeconds: normalizeInteger(raw.refreshTokenTtlSeconds, defaults.refreshTokenTtlSeconds, 60, 2592000),
    devLoginCode: normalizeOptionalString(raw.devLoginCode, "", 256),
    requestTimestampSkewSeconds: normalizeInteger(raw.requestTimestampSkewSeconds, defaults.requestTimestampSkewSeconds, 1, 300),
    allowPublicReleaseCheck: normalizeBoolean(raw.allowPublicReleaseCheck, defaults.allowPublicReleaseCheck),
    outemailFrom: normalizeOptionalString(raw.outemailFrom, defaults.outemailFrom, 256),
    outemailDisplayName: normalizeOptionalString(raw.outemailDisplayName, defaults.outemailDisplayName, 256),
    outemailDomain: normalizeOptionalString(raw.outemailDomain, defaults.outemailDomain, 253),
    outemailTimeoutSeconds: normalizeInteger(raw.outemailTimeoutSeconds, defaults.outemailTimeoutSeconds, 1, 120),
    outemailBaseUrl: normalizeUrl(raw.outemailBaseUrl, defaults.outemailBaseUrl),
  };
}

function normalizeStoredRegistrationInviteConfig(
  value: unknown,
  defaults = runtimeConfigDefaults.registrationInvite,
): RegistrationInviteRuntimeConfig {
  const raw = asObject(value);

  return {
    required: normalizeBoolean(raw.required, defaults.required),
  };
}

/**
 * 单个授权的普通用户最多这么多条：这是一个「例外名单」，不是等级体系。
 * 上限存在的意义是让误传的大数组不能把运行时配置文档撑大（它会被每个请求读缓存）。
 */
const MAX_TICKET_ATTACHMENT_GRANTED_USERS = 200;
/** 用户 ID 的实际形态是 `Date.now().toString()`，但历史导入的 ID 可能带其它字符。 */
const TICKET_ATTACHMENT_GRANTED_USER_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * 归一化「单独授权上传附件的普通用户」名单。
 *
 * 三条硬规则：
 * - **只收合法 ID 形态**：非法条目直接丢弃而不是原样落库 —— 落库后再被读出来当成 ID 比较，
 *   会让一个脏字符串长期占着位置，排查时很难看出它是脏的；
 * - **去重且保序**：管理员看到的顺序就是他添加的顺序；
 * - **超出上限截断而不是整份拒绝**：名单本身是宽松授权，截断只会少授权（fail-closed 方向），
 *   而整份拒绝会让管理员一次粘贴 300 个用户时连前 200 个也存不进去。
 */
export function normalizeTicketAttachmentGrantedUserIds(value: unknown): string[] {
  const source = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[\n,]+/) : [];
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const item of source) {
    if (typeof item !== "string") continue;
    const id = item.trim();
    if (!TICKET_ATTACHMENT_GRANTED_USER_ID_PATTERN.test(id)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length >= MAX_TICKET_ATTACHMENT_GRANTED_USERS) break;
  }
  return ids;
}

function normalizeStoredTicketAttachmentConfig(
  value: unknown,
  defaults = runtimeConfigDefaults.ticketAttachments,
): TicketAttachmentRuntimeConfig {
  const raw = asObject(value);

  return {
    userUploadEnabled: normalizeBoolean(raw.userUploadEnabled, defaults.userUploadEnabled),
    userUploadAllowedUserIds: hasOwnKey(raw, "userUploadAllowedUserIds")
      ? normalizeTicketAttachmentGrantedUserIds(raw.userUploadAllowedUserIds)
      : [...(defaults.userUploadAllowedUserIds ?? [])],
  };
}

function normalizeStoredFirstVisitVerificationConfig(
  value: unknown,
  defaults = runtimeConfigDefaults.firstVisitVerification,
): FirstVisitVerificationRuntimeConfig {
  const raw = asObject(value);

  return {
    enabled: normalizeBoolean(raw.enabled, defaults.enabled),
  };
}

const DEVICE_INTEGRITY_LEVELS = [
  "MEETS_BASIC_INTEGRITY",
  "MEETS_DEVICE_INTEGRITY",
  "MEETS_STRONG_INTEGRITY",
] as const;

const INTEGRITY_MODES = ["off", "observe", "enforce"] as const;

function normalizeStoredMobileTokenIntegrityConfig(
  value: unknown,
  defaults = runtimeConfigDefaults.mobileTokenIntegrity,
): MobileTokenIntegrityRuntimeConfig {
  const raw = asObject(value);
  const mode = typeof raw.mode === "string" ? raw.mode.trim().toLowerCase() : "";
  const minDeviceIntegrity =
    typeof raw.minDeviceIntegrity === "string" &&
    (DEVICE_INTEGRITY_LEVELS as readonly string[]).includes(raw.minDeviceIntegrity.trim().toUpperCase())
      ? (raw.minDeviceIntegrity.trim().toUpperCase() as MobileTokenIntegrityRuntimeConfig["minDeviceIntegrity"])
      : defaults.minDeviceIntegrity;

  return {
    mode:
      mode === "observe" || mode === "enforce" || mode === "off"
        ? (mode as MobileTokenIntegrityRuntimeConfig["mode"])
        : defaults.mode,
    packageName: normalizeOptionalString(raw.packageName, defaults.packageName, 255),
    cloudProjectNumber: normalizeOptionalString(raw.cloudProjectNumber, defaults.cloudProjectNumber, 32),
    serviceAccountEmail: normalizeOptionalString(raw.serviceAccountEmail, defaults.serviceAccountEmail, 320),
    // 私钥是多行 PEM，normalizeOptionalString 会 trim 掉首尾空白但保留内部换行。
    serviceAccountPrivateKey: normalizeOptionalString(
      raw.serviceAccountPrivateKey,
      defaults.serviceAccountPrivateKey,
      8192,
    ),
    minDeviceIntegrity,
    requirePlayRecognizedApp: normalizeBoolean(raw.requirePlayRecognizedApp, defaults.requirePlayRecognizedApp),
    requireLicensedAccount: normalizeBoolean(raw.requireLicensedAccount, defaults.requireLicensedAccount),
    nonceTtlSeconds: normalizeInteger(raw.nonceTtlSeconds, defaults.nonceTtlSeconds, 30, 3600),
    timeoutMs: normalizeInteger(raw.timeoutMs, defaults.timeoutMs, 1000, 30_000),
    failOpen: normalizeBoolean(raw.failOpen, defaults.failOpen),
    downgradedTtlHours: normalizeInteger(raw.downgradedTtlHours, defaults.downgradedTtlHours, 1, 720),
    maxTokenAgeSeconds: normalizeInteger(raw.maxTokenAgeSeconds, defaults.maxTokenAgeSeconds, 60, 86_400),
  };
}

const ROTATION_RISK_GEO_SCOPES = ["country", "region"] as const;

function normalizeStoredMobileTokenRotationRiskConfig(
  value: unknown,
  defaults = runtimeConfigDefaults.mobileTokenRotationRisk,
): MobileTokenRotationRiskRuntimeConfig {
  const raw = asObject(value);
  const scope =
    typeof raw.geoJumpScope === "string" &&
    (ROTATION_RISK_GEO_SCOPES as readonly string[]).includes(raw.geoJumpScope.trim().toLowerCase())
      ? (raw.geoJumpScope.trim().toLowerCase() as MobileTokenRotationRiskRuntimeConfig["geoJumpScope"])
      : defaults.geoJumpScope;

  return {
    enabled: normalizeBoolean(raw.enabled, defaults.enabled),
    // 上限 24 小时：再长就没有"提级"的意义了。
    elevatedIntervalMinutes: normalizeInteger(
      raw.elevatedIntervalMinutes,
      defaults.elevatedIntervalMinutes,
      5,
      1440,
    ),
    geoJumpEnabled: normalizeBoolean(raw.geoJumpEnabled, defaults.geoJumpEnabled),
    geoJumpScope: scope,
    newDeviceTrustHours: normalizeInteger(raw.newDeviceTrustHours, defaults.newDeviceTrustHours, 1, 720),
    carryOverVerificationPending: normalizeBoolean(
      raw.carryOverVerificationPending,
      defaults.carryOverVerificationPending,
    ),
  };
}

const ACCOUNT_RISK_AUTO_CAPS = ["watch", "restricted"] as const;
const ACCOUNT_RISK_STEP_UP_MODES = ["sensitive", "all-writes", "all"] as const;

function normalizeStoredAccountRiskConfig(
  value: unknown,
  defaults = runtimeConfigDefaults.accountRisk,
): AccountRiskRuntimeConfig {
  const raw = asObject(value);
  const cap =
    typeof raw.autoEscalationCap === "string" &&
    (ACCOUNT_RISK_AUTO_CAPS as readonly string[]).includes(raw.autoEscalationCap.trim().toLowerCase())
      ? (raw.autoEscalationCap.trim().toLowerCase() as AccountRiskRuntimeConfig["autoEscalationCap"])
      : defaults.autoEscalationCap;
  const stepUpMode =
    typeof raw.stepUpMode === "string" &&
    (ACCOUNT_RISK_STEP_UP_MODES as readonly string[]).includes(raw.stepUpMode.trim().toLowerCase())
      ? (raw.stepUpMode.trim().toLowerCase() as AccountRiskRuntimeConfig["stepUpMode"])
      : defaults.stepUpMode;

  const watchScoreThreshold = normalizeInteger(raw.watchScoreThreshold, defaults.watchScoreThreshold, 0, 100);
  const restrictedScoreThreshold = normalizeInteger(
    raw.restrictedScoreThreshold,
    defaults.restrictedScoreThreshold,
    0,
    100,
  );
  const dangerScoreThreshold = normalizeInteger(raw.dangerScoreThreshold, defaults.dangerScoreThreshold, 0, 100);

  return {
    enabled: normalizeBoolean(raw.enabled, defaults.enabled),
    evaluateOnLogin: normalizeBoolean(raw.evaluateOnLogin, defaults.evaluateOnLogin),
    windowDays: normalizeInteger(raw.windowDays, defaults.windowDays, 1, 365),
    ipSignalRetentionDays: normalizeInteger(raw.ipSignalRetentionDays, defaults.ipSignalRetentionDays, 7, 3650),
    highRiskIpScore: normalizeInteger(raw.highRiskIpScore, defaults.highRiskIpScore, 1, 100),
    minDistinctHighRiskIps: normalizeInteger(raw.minDistinctHighRiskIps, defaults.minDistinctHighRiskIps, 1, 100),
    // 单调性兜底：三个阈值必须非递减，否则“高分升低档”会出现不可解释的档位抖动。
    // 不报错是因为这三个值常被一起保存，逐个拒绝会把“改到一半”的配置卡在半路。
    watchScoreThreshold,
    restrictedScoreThreshold: Math.max(restrictedScoreThreshold, watchScoreThreshold),
    dangerScoreThreshold: Math.max(dangerScoreThreshold, restrictedScoreThreshold, watchScoreThreshold),
    autoEscalationCap: cap,
    newAccountWatchDays: normalizeInteger(raw.newAccountWatchDays, defaults.newAccountWatchDays, 0, 365),
    stepUpTtlSeconds: normalizeInteger(raw.stepUpTtlSeconds, defaults.stepUpTtlSeconds, 60, 7 * 24 * 3600),
    stepUpMode,
    stepUpEnabled: normalizeBoolean(raw.stepUpEnabled, defaults.stepUpEnabled),
    stepUpChallengeTtlSeconds: normalizeInteger(
      raw.stepUpChallengeTtlSeconds,
      defaults.stepUpChallengeTtlSeconds,
      30,
      3600,
    ),
    stepUpGrantTtlSeconds: normalizeInteger(raw.stepUpGrantTtlSeconds, defaults.stepUpGrantTtlSeconds, 5, 600),
    stepUpGrantMaxUses: normalizeInteger(raw.stepUpGrantMaxUses, defaults.stepUpGrantMaxUses, 1, 5),
    ipRecheckEnabled: normalizeBoolean(raw.ipRecheckEnabled, defaults.ipRecheckEnabled),
    sharingDetectionEnabled: normalizeBoolean(raw.sharingDetectionEnabled, defaults.sharingDetectionEnabled),
    sharingSessionWindowMinutes: normalizeInteger(
      raw.sharingSessionWindowMinutes,
      defaults.sharingSessionWindowMinutes,
      1,
      120,
    ),
    sharingMinDevices: normalizeInteger(raw.sharingMinDevices, defaults.sharingMinDevices, 2, 50),
    sharingMinCountries: normalizeInteger(raw.sharingMinCountries, defaults.sharingMinCountries, 2, 20),
    sharingMinConcurrentSessions: normalizeInteger(
      raw.sharingMinConcurrentSessions,
      defaults.sharingMinConcurrentSessions,
      2,
      50,
    ),
    sharingScoreWeight: normalizeInteger(raw.sharingScoreWeight, defaults.sharingScoreWeight, 0, 100),
    fingerprintComponentsEnabled: normalizeBoolean(
      raw.fingerprintComponentsEnabled,
      defaults.fingerprintComponentsEnabled,
    ),
  };
}

function normalizeStoredSecuritySessionConfig(
  value: unknown,
  defaults = runtimeConfigDefaults.securitySession,
): SecuritySessionRuntimeConfig {
  const raw = asObject(value);
  return {
    // 3～5 分钟是审计给的区间；下限 60s 只是因为运维可能为了排障临时压得更短。
    ttlSeconds: normalizeInteger(raw.ttlSeconds, defaults.ttlSeconds, 60, 3600),
    bindUserAgent: normalizeBoolean(raw.bindUserAgent, defaults.bindUserAgent),
    revokeOnGeoJump: normalizeBoolean(raw.revokeOnGeoJump, defaults.revokeOnGeoJump),
  };
}

const REGION_POLICY_MODES = ["off", "challenge", "block"] as const;

/** 国家码归一化：只保留 2～3 位字母并大写（ISO 3166-1 alpha-2/3）。 */
function normalizeCountryList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const result = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const code = entry.trim().toUpperCase();
    if (/^[A-Z]{2,3}$/.test(code)) result.add(code);
    if (result.size >= 300) break;
  }
  return [...result];
}

function normalizeStoredRegionPolicyConfig(
  value: unknown,
  defaults = runtimeConfigDefaults.regionPolicy,
): RegionPolicyRuntimeConfig {
  const raw = asObject(value);
  const mode =
    typeof raw.mode === "string" && (REGION_POLICY_MODES as readonly string[]).includes(raw.mode.trim().toLowerCase())
      ? (raw.mode.trim().toLowerCase() as RegionPolicyRuntimeConfig["mode"])
      : defaults.mode;
  return {
    mode,
    allowedCountries: normalizeCountryList(raw.allowedCountries),
    blockedCountries: normalizeCountryList(raw.blockedCountries),
    failOpen: normalizeBoolean(raw.failOpen, defaults.failOpen),
  };
}

// G5-37: 纯函数——只写传入的 target 缓存，不在遍历中改在用的 runtimeConfigCache。
function applyCacheForKey(target: RuntimeConfigDefaults, key: RuntimeConfigKey, value: unknown): void {
  switch (key) {
    case "IPQS":
      target.ipqs = normalizeStoredIpqsConfig(value);
      return;
    case "LINUXDO":
      target.linuxdo = normalizeStoredLinuxDoConfig(value);
      return;
    case "GOOGLE_AUTH":
      target.googleAuth = normalizeStoredGoogleAuthConfig(value);
      return;
    case "DEEPLX":
      target.deeplx = normalizeStoredDeepLXConfig(value);
      return;
    case "TTS":
      target.tts = normalizeStoredTtsConfig(value);
      return;
    case "TTS_PROVIDER":
      target.ttsProvider = normalizeStoredTtsProviderConfig(value);
      return;
    case "EMAIL":
      target.email = normalizeStoredEmailConfig(value);
      return;
    case "ADMIN_SECURITY":
      target.adminSecurity = normalizeStoredAdminSecurityConfig(value);
      return;
    case "SYNAPSE_ANDROID":
      target.synapseAndroid = normalizeStoredSynapseAndroidConfig(value);
      return;
    case "NEXAI_SIGNING":
      target.nexaiSigning = normalizeStoredNexaiSigningConfig(value);
      return;
    case "CDICT_SIGNING":
      target.cdictSigning = normalizeStoredCdictSigningConfig(value);
      return;
    case "CDICT_UPSTREAM":
      target.cdictUpstream = normalizeStoredCdictUpstreamConfig(value, runtimeConfigDefaults.cdictUpstream);
      return;
    case "QQ_GUARD_SIGNING":
      target.qqGuardSigning = normalizeStoredQqGuardSigningConfig(value);
      return;
    case "PROXYCHECK":
      target.proxycheck = normalizeStoredProxycheckConfig(value);
      return;
    case "REGISTRATION_INVITE":
      target.registrationInvite = normalizeStoredRegistrationInviteConfig(value);
      return;
    case "BILIBILI_EXTENSION":
      target.bilibiliExtension = normalizeStoredExtensionConfig(value);
      return;
    case "TICKET_ATTACHMENTS":
      target.ticketAttachments = normalizeStoredTicketAttachmentConfig(value);
      return;
    case "FIRST_VISIT_VERIFICATION":
      target.firstVisitVerification = normalizeStoredFirstVisitVerificationConfig(value);
      return;
    case "MOBILE_TOKEN_INTEGRITY":
      target.mobileTokenIntegrity = normalizeStoredMobileTokenIntegrityConfig(value);
      return;
    case "MOBILE_TOKEN_ROTATION_RISK":
      target.mobileTokenRotationRisk = normalizeStoredMobileTokenRotationRiskConfig(value);
      return;
    case "ACCOUNT_RISK":
      target.accountRisk = normalizeStoredAccountRiskConfig(value);
      return;
    case "SECURITY_SESSION":
      target.securitySession = normalizeStoredSecuritySessionConfig(value);
      return;
    case "REGION_POLICY":
      target.regionPolicy = normalizeStoredRegionPolicyConfig(value);
      return;
    case "LUMEN": {
      const config = normalizeStoredLumenConfig(value, target.lumen);
      target.lumen = config;
      refreshLumenConfig(config);
      return;
    }
    case "NEXAI":
      target.nexai = normalizeStoredNexaiConfig(value);
      return;
    default:
      // 未收录的 key 绝不当作 NEXAI 配置解析，避免新增配置项悄悄清空包含 jwtSecret 的 nexai 缓存。
      logger.warn("[RuntimeConfig] 未知 runtime config key", { key });
  }
}

// G5-37: $in 列表与 applyCacheForKey 的 case 保持同一份常量，避免两处漂移。
const RUNTIME_CONFIG_KEYS: readonly RuntimeConfigKey[] = [
  "IPQS",
  "LINUXDO",
  "GOOGLE_AUTH",
  "DEEPLX",
  "NEXAI",
  "TTS",
  "TTS_PROVIDER",
  "EMAIL",
  "ADMIN_SECURITY",
  "SYNAPSE_ANDROID",
  "NEXAI_SIGNING",
  "CDICT_SIGNING",
  "CDICT_UPSTREAM",
  "QQ_GUARD_SIGNING",
  "LUMEN",
  "PROXYCHECK",
  "REGISTRATION_INVITE",
  "FIRST_VISIT_VERIFICATION",
  "MOBILE_TOKEN_INTEGRITY",
  "MOBILE_TOKEN_ROTATION_RISK",
  "ACCOUNT_RISK",
  "SECURITY_SESSION",
  "REGION_POLICY",
  "TICKET_ATTACHMENTS",
  "BILIBILI_EXTENSION",
];

// G5-03: 周期刷新定时器——多实例部署下每个实例每 ~10s 重载一次 DB 配置，
// 让 getCachedConfig() 在所有实例上收敛到最新值（替代 Redis pub/sub 失效通道）。
let periodicRefreshTimer: NodeJS.Timeout | null = null;
const PERIODIC_REFRESH_INTERVAL_MS = 10_000;

async function migrateBilibiliExtensionSetting() {
  const value = readLegacyExtensionConfig(process.env);
  if (!value) return null;
  // Only the first instance inserts; an existing override (including cleared fields) always wins.
  return RuntimeConfigModel.findOneAndUpdate(
    { key: "BILIBILI_EXTENSION" },
    { $setOnInsert: { value, updatedAt: new Date() } },
    { upsert: true, returnDocument: "after" },
  ).lean().exec();
}

function ensurePeriodicRefresh(): void {
  if (periodicRefreshTimer) return;
  periodicRefreshTimer = setInterval(() => {
    if (mongoose.connection.readyState === 1) {
      // force=true: 已初始化后仍强制重载，否则 initialize(false) 会因 initialized 短路不生效。
      RuntimeConfigService.initialize(true).catch((error) => {
        logger.warn("[RuntimeConfig] 周期刷新失败", {
          error: error instanceof Error ? error.message : String(error),
        });
      });
    }
  }, PERIODIC_REFRESH_INTERVAL_MS);
  periodicRefreshTimer.unref?.();
}

export class RuntimeConfigService {
  static configureDefaults(defaults: RuntimeConfigDefaults): void {
    runtimeConfigDefaults = cloneRuntimeConfigDefaults(defaults);
    hotConfigCacheExpiry.clear();

    if (!loadedKeys.has("IPQS")) {
      runtimeConfigCache.ipqs = cloneRuntimeConfigDefaults(defaults).ipqs;
    }
    if (!loadedKeys.has("LINUXDO")) {
      runtimeConfigCache.linuxdo = cloneRuntimeConfigDefaults(defaults).linuxdo;
    }
    if (!loadedKeys.has("GOOGLE_AUTH")) {
      runtimeConfigCache.googleAuth = cloneRuntimeConfigDefaults(defaults).googleAuth;
    }
    if (!loadedKeys.has("DEEPLX")) {
      runtimeConfigCache.deeplx = cloneRuntimeConfigDefaults(defaults).deeplx;
    }
    if (!loadedKeys.has("NEXAI")) {
      runtimeConfigCache.nexai = cloneRuntimeConfigDefaults(defaults).nexai;
    }
    if (!loadedKeys.has("TTS")) {
      runtimeConfigCache.tts = cloneRuntimeConfigDefaults(defaults).tts;
    }
    if (!loadedKeys.has("TTS_PROVIDER")) {
      runtimeConfigCache.ttsProvider = cloneRuntimeConfigDefaults(defaults).ttsProvider;
    }
    if (!loadedKeys.has("EMAIL")) {
      runtimeConfigCache.email = cloneRuntimeConfigDefaults(defaults).email;
    }
    if (!loadedKeys.has("ADMIN_SECURITY")) {
      runtimeConfigCache.adminSecurity = cloneRuntimeConfigDefaults(defaults).adminSecurity;
    }
    if (!loadedKeys.has("SYNAPSE_ANDROID")) {
      runtimeConfigCache.synapseAndroid = cloneRuntimeConfigDefaults(defaults).synapseAndroid;
    }
    if (!loadedKeys.has("NEXAI_SIGNING")) {
      runtimeConfigCache.nexaiSigning = cloneRuntimeConfigDefaults(defaults).nexaiSigning;
    }
    if (!loadedKeys.has("CDICT_SIGNING")) {
      runtimeConfigCache.cdictSigning = cloneRuntimeConfigDefaults(defaults).cdictSigning;
    }
    if (!loadedKeys.has("CDICT_UPSTREAM")) {
      runtimeConfigCache.cdictUpstream = { ...defaults.cdictUpstream };
    }
    if (!loadedKeys.has("QQ_GUARD_SIGNING")) {
      runtimeConfigCache.qqGuardSigning = cloneRuntimeConfigDefaults(defaults).qqGuardSigning;
    }
    if (!loadedKeys.has("PROXYCHECK")) {
      runtimeConfigCache.proxycheck = cloneRuntimeConfigDefaults(defaults).proxycheck;
    }
    if (!loadedKeys.has("REGISTRATION_INVITE")) {
      runtimeConfigCache.registrationInvite = cloneRuntimeConfigDefaults(defaults).registrationInvite;
    }
    if (!loadedKeys.has("TICKET_ATTACHMENTS")) {
      runtimeConfigCache.ticketAttachments = cloneRuntimeConfigDefaults(defaults).ticketAttachments;
    }
    if (!loadedKeys.has("FIRST_VISIT_VERIFICATION")) {
      runtimeConfigCache.firstVisitVerification = cloneRuntimeConfigDefaults(defaults).firstVisitVerification;
    }
    if (!loadedKeys.has("MOBILE_TOKEN_INTEGRITY")) {
      runtimeConfigCache.mobileTokenIntegrity = cloneRuntimeConfigDefaults(defaults).mobileTokenIntegrity;
    }
    if (!loadedKeys.has("MOBILE_TOKEN_ROTATION_RISK")) {
      runtimeConfigCache.mobileTokenRotationRisk = cloneRuntimeConfigDefaults(defaults).mobileTokenRotationRisk;
    }
    if (!loadedKeys.has("ACCOUNT_RISK")) {
      runtimeConfigCache.accountRisk = cloneRuntimeConfigDefaults(defaults).accountRisk;
    }
    if (!loadedKeys.has("SECURITY_SESSION")) {
      runtimeConfigCache.securitySession = cloneRuntimeConfigDefaults(defaults).securitySession;
    }
    if (!loadedKeys.has("REGION_POLICY")) {
      runtimeConfigCache.regionPolicy = cloneRuntimeConfigDefaults(defaults).regionPolicy;
    }
    if (!loadedKeys.has("LUMEN")) {
      runtimeConfigCache.lumen = cloneRuntimeConfigDefaults(defaults).lumen;
      refreshLumenConfig(runtimeConfigCache.lumen);
    }
  }

  static getCachedConfig(): RuntimeConfigDefaults {
    return runtimeConfigCache;
  }

  static async initialize(force = false): Promise<void> {
    if (mongoose.connection.readyState !== 1) return;
    if (initialized && !force) return;

    const extensionRevision = bilibiliExtensionWriteRevision;
    const docs = await RuntimeConfigModel.find({
      key: { $in: [...RUNTIME_CONFIG_KEYS] },
    })
      .lean()
      .exec();

    if (!bilibiliExtensionMigrationChecked) {
      try {
        if (!docs.some((doc) => doc.key === "BILIBILI_EXTENSION")) {
          const migrated = await migrateBilibiliExtensionSetting();
          if (migrated) docs.push(migrated);
        }
        bilibiliExtensionMigrationChecked = true;
      } catch (error) {
        // 此设置迁移失败不能让其他运行时配置失效；数据库暂时不可用则在下次刷新时重试。
        bilibiliExtensionMigrationChecked = error instanceof BilibiliExtensionBundleError;
        logger.warn("[RuntimeConfig] 未能迁移 B 站扩展配置", {
          reason: bilibiliExtensionMigrationChecked ? "invalid_legacy_config" : "storage_error",
        });
      }
    }

    const nextCache = cloneRuntimeConfigDefaults(runtimeConfigDefaults);
    loadedKeys.clear();

    // G5-37: 一次性原子替换 runtimeConfigCache，遍历期间读者看不到"一半新一半旧"的混合配置；
    // 不再从旧缓存回抄（避免 DB 已删除的 key 被"复活"）。
    for (const doc of docs) {
      if (!doc?.key) continue;
      applyCacheForKey(nextCache, doc.key as RuntimeConfigKey, doc.value);
      loadedKeys.add(doc.key as RuntimeConfigKey);
    }

    // 正在刷新旧快照时，本实例保存成功的新值不能被覆盖回旧状态。
    if (extensionRevision !== bilibiliExtensionWriteRevision) {
      nextCache.bilibiliExtension = runtimeConfigCache.bilibiliExtension;
      loadedKeys.add("BILIBILI_EXTENSION");
    }
    runtimeConfigCache = nextCache;
    hotConfigCacheExpiry.clear();
    initialized = true;
    ensurePeriodicRefresh();
    logger.info("[RuntimeConfig] Loaded runtime config from MongoDB", {
      loadedKeys: Array.from(loadedKeys),
    });
  }

  static getBilibiliExtensionSetting() {
    const { publicKey, clientId, baseUrl } = runtimeConfigCache.bilibiliExtension;
    return {
      configured: { publicKey: Boolean(publicKey), clientId: Boolean(clientId), baseUrl: Boolean(baseUrl) },
    };
  }

  static async setBilibiliExtensionSetting(input: unknown): Promise<void> {
    const patch = parseExtensionConfigPatch(input);
    if (mongoose.connection.readyState !== 1) throw new Error("MongoDB unavailable");
    // 分字段原子写入，避免并行保存不同项互相覆盖。清除后保留文档，重启不会重新导入旧值。
    const fields = Object.fromEntries(Object.entries(patch).map(([field, value]) => [`value.${field}`, value]));
    const doc = await RuntimeConfigModel.findOneAndUpdate(
      { key: "BILIBILI_EXTENSION" },
      { $set: { ...fields, updatedAt: new Date() } },
      { upsert: true, returnDocument: "after" },
    ).lean().exec();
    if (!doc) throw new Error("Bilibili extension setting was not persisted");
    runtimeConfigCache.bilibiliExtension = normalizeStoredExtensionConfig(doc.value);
    loadedKeys.add("BILIBILI_EXTENSION");
    bilibiliExtensionWriteRevision += 1;
  }

  static async getIpqsSetting(): Promise<{
    setting: {
      config: Omit<IpqsRuntimeConfig, "apiKeys"> & {
        apiKeyCount: number;
        apiKeysMasked: string[];
      };
      updatedAt?: string;
    };
  }> {
    const doc = await readRuntimeConfigDoc("IPQS");
    const config = doc ? normalizeStoredIpqsConfig(doc.value) : runtimeConfigDefaults.ipqs;
    runtimeConfigCache.ipqs = config;

    return {
      setting: {
        config: {
          enabled: config.enabled,
          scamalyticsUser: config.scamalyticsUser,
          strictness: config.strictness,
          allowPublicAccessPoints: config.allowPublicAccessPoints,
          lighterPenalties: config.lighterPenalties,
          timeoutMs: config.timeoutMs,
          monthlyQuotaPerKey: config.monthlyQuotaPerKey,
          challengeFraudScore: config.challengeFraudScore,
          tokenTtlMinutes: config.tokenTtlMinutes,
          failOpen: config.failOpen,
          apiKeyCount: config.apiKeys.length,
          apiKeysMasked: config.apiKeys.map(maskSecret),
        },
        updatedAt: doc?.updatedAt?.toISOString(),
      },
    };
  }

  static async setIpqsSetting(input: Partial<IpqsRuntimeConfig>): Promise<{ updatedAt: string }> {
    const currentDoc = await readRuntimeConfigDoc("IPQS");
    const current = currentDoc ? normalizeStoredIpqsConfig(currentDoc.value) : runtimeConfigCache.ipqs;
    const apiKeys =
      input.apiKeys === undefined ? current.apiKeys : normalizeStringArray(input.apiKeys, current.apiKeys);
    const scamalyticsUser =
      input.scamalyticsUser === undefined
        ? current.scamalyticsUser
        : validateScamalyticsUser(input.scamalyticsUser) ||
          normalizeScamalyticsUser(runtimeConfigDefaults.ipqs.scamalyticsUser, "");
    const enabled = normalizeBoolean(input.enabled, current.enabled);

    if (enabled && apiKeys.length === 0 && !scamalyticsUser) {
      throw new Error("启用 IP 验证前至少需要配置一个 API Key 或 Scamalytics 用户名");
    }

    const nextConfig: IpqsRuntimeConfig = {
      apiKeys,
      scamalyticsUser,
      enabled: enabled && (apiKeys.length > 0 || !!scamalyticsUser),
      strictness: normalizeInteger(input.strictness, current.strictness, 0, 3),
      allowPublicAccessPoints: normalizeBoolean(input.allowPublicAccessPoints, current.allowPublicAccessPoints),
      lighterPenalties: normalizeBoolean(input.lighterPenalties, current.lighterPenalties),
      timeoutMs: normalizeInteger(input.timeoutMs, current.timeoutMs, 1000, 60000),
      monthlyQuotaPerKey: normalizeInteger(input.monthlyQuotaPerKey, current.monthlyQuotaPerKey, 1, 1_000_000),
      challengeFraudScore: normalizeInteger(input.challengeFraudScore, current.challengeFraudScore, 0, 100),
      tokenTtlMinutes: normalizeInteger(input.tokenTtlMinutes, current.tokenTtlMinutes, 1, 1440),
      failOpen: normalizeBoolean(input.failOpen, current.failOpen),
    };

    const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
      "IPQS",
      nextConfig as unknown as Record<string, unknown>,
      currentDoc?.updatedAt,
    );

    runtimeConfigCache.ipqs = nextConfig;
    loadedKeys.add("IPQS");
    invalidateHotCache("IPQS");
    initialized = true;

    return { updatedAt: persistedAt.toISOString() };
  }

  static async deleteIpqsSetting(): Promise<void> {
    await RuntimeConfigModel.deleteOne({ key: "IPQS" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
    runtimeConfigCache.ipqs = cloneRuntimeConfigDefaults(runtimeConfigDefaults).ipqs;
    loadedKeys.delete("IPQS");
    invalidateHotCache("IPQS");
  }

  static async getLinuxDoSetting(): Promise<{
    setting: {
      config: Omit<LinuxDoRuntimeConfig, "clientSecret"> & {
        clientSecret: string;
      };
      updatedAt?: string;
    };
  }> {
    const doc = await readRuntimeConfigDoc("LINUXDO");
    const config = doc ? normalizeStoredLinuxDoConfig(doc.value) : runtimeConfigDefaults.linuxdo;
    runtimeConfigCache.linuxdo = config;

    return {
      setting: {
        config: {
          clientId: config.clientId,
          clientSecret: maskSecret(config.clientSecret),
          discoveryUrl: config.discoveryUrl,
          scopes: config.scopes,
          authorizationEndpoint: config.authorizationEndpoint,
          tokenEndpoint: config.tokenEndpoint,
          userEndpoint: config.userEndpoint,
          forumBaseUrl: config.forumBaseUrl,
          callbackUrl: config.callbackUrl,
          frontendCallbackUrl: config.frontendCallbackUrl,
        },
        updatedAt: doc?.updatedAt?.toISOString(),
      },
    };
  }

  static async setLinuxDoSetting(input: Partial<LinuxDoRuntimeConfig>): Promise<{ updatedAt: string }> {
    const currentDoc = await readRuntimeConfigDoc("LINUXDO");
    const current = currentDoc ? normalizeStoredLinuxDoConfig(currentDoc.value) : runtimeConfigCache.linuxdo;

    const nextConfig: LinuxDoRuntimeConfig = {
      clientId: normalizeOptionalString(input.clientId, current.clientId, 512),
      clientSecret:
        typeof input.clientSecret === "string" && input.clientSecret.trim().length > 0
          ? input.clientSecret.trim().slice(0, 1024)
          : current.clientSecret,
      discoveryUrl: normalizeUrl(input.discoveryUrl, current.discoveryUrl),
      scopes: normalizeString(input.scopes, current.scopes, 512),
      authorizationEndpoint: normalizeUrl(input.authorizationEndpoint, current.authorizationEndpoint),
      tokenEndpoint: normalizeUrl(input.tokenEndpoint, current.tokenEndpoint),
      userEndpoint: normalizeUrl(input.userEndpoint, current.userEndpoint),
      forumBaseUrl: normalizeUrl(input.forumBaseUrl, current.forumBaseUrl),
      callbackUrl: normalizeUrl(input.callbackUrl, current.callbackUrl),
      frontendCallbackUrl: normalizeStoredLinuxDoConfig({
        ...current,
        frontendCallbackUrl: input.frontendCallbackUrl ?? current.frontendCallbackUrl,
      }).frontendCallbackUrl,
    };

    const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
      "LINUXDO",
      nextConfig as unknown as Record<string, unknown>,
      currentDoc?.updatedAt,
    );

    runtimeConfigCache.linuxdo = nextConfig;
    loadedKeys.add("LINUXDO");
    invalidateHotCache("LINUXDO");
    initialized = true;

    return { updatedAt: persistedAt.toISOString() };
  }

  static async deleteLinuxDoSetting(): Promise<void> {
    await RuntimeConfigModel.deleteOne({ key: "LINUXDO" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
    runtimeConfigCache.linuxdo = cloneRuntimeConfigDefaults(runtimeConfigDefaults).linuxdo;
    loadedKeys.delete("LINUXDO");
    invalidateHotCache("LINUXDO");
  }

  static async getGoogleAuthSetting(): Promise<{
    setting: {
      config: GoogleAuthRuntimeConfig;
      updatedAt?: string;
    };
  }> {
    const doc = await readRuntimeConfigDoc("GOOGLE_AUTH");
    const config = doc ? normalizeStoredGoogleAuthConfig(doc.value) : runtimeConfigDefaults.googleAuth;
    runtimeConfigCache.googleAuth = config;

    return {
      setting: {
        config: {
          clientId: config.clientId,
        },
        updatedAt: doc?.updatedAt?.toISOString(),
      },
    };
  }

  static async setGoogleAuthSetting(
    input: Partial<GoogleAuthRuntimeConfig> | Record<string, unknown>,
  ): Promise<{ updatedAt: string }> {
    const currentDoc = await readRuntimeConfigDoc("GOOGLE_AUTH");
    const current = currentDoc ? normalizeStoredGoogleAuthConfig(currentDoc.value) : runtimeConfigCache.googleAuth;
    if (isInstalledOnlyGoogleOAuthClientJson(input)) {
      throw new Error(
        "当前 JSON 是 Desktop/Installed 客户端。Google Identity Services (GSI) 需要「Web application」类型的 OAuth 客户端：在 Google Cloud Console → API 和服务 → 凭据 → 创建 OAuth 客户端 ID → 应用类型选择「Web 应用」，配置 Authorized JavaScript origins 后下载 web 类型 JSON 再导入。",
      );
    }

    const extractedClientId = extractGoogleAuthClientId(input);
    if (looksLikeGoogleOAuthClientJson(input) || extractedClientId) {
      if (!extractedClientId) {
        throw new Error("Google OAuth JSON 中缺少 client_id");
      }
      assertGoogleAuthClientIdForGsi(extractedClientId, looksLikeGoogleOAuthClientJson(input) ? "json" : "form");
    }

    const nextClientId = extractedClientId
      ? assertGoogleAuthClientIdForGsi(extractedClientId, "form")
      : current.clientId;
    const nextConfig: GoogleAuthRuntimeConfig = {
      clientId: nextClientId,
    };

    const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
      "GOOGLE_AUTH",
      nextConfig as unknown as Record<string, unknown>,
      currentDoc?.updatedAt,
    );

    runtimeConfigCache.googleAuth = nextConfig;
    loadedKeys.add("GOOGLE_AUTH");
    invalidateHotCache("GOOGLE_AUTH");
    initialized = true;

    return { updatedAt: persistedAt.toISOString() };
  }

  static async deleteGoogleAuthSetting(): Promise<void> {
    await RuntimeConfigModel.deleteOne({ key: "GOOGLE_AUTH" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
    runtimeConfigCache.googleAuth = cloneRuntimeConfigDefaults(runtimeConfigDefaults).googleAuth;
    loadedKeys.delete("GOOGLE_AUTH");
    invalidateHotCache("GOOGLE_AUTH");
  }

  static async getSynapseAndroidSetting(): Promise<{
    setting: {
      config: SynapseAndroidRuntimeConfig;
      updatedAt?: string;
      assetlinksPath: string;
    };
  }> {
    const doc = await readRuntimeConfigDoc("SYNAPSE_ANDROID");
    const config = doc ? normalizeStoredSynapseAndroidConfig(doc.value) : runtimeConfigDefaults.synapseAndroid;
    runtimeConfigCache.synapseAndroid = config;

    return {
      setting: {
        config: {
          packageName: config.packageName,
          sha256CertFingerprints: [...config.sha256CertFingerprints],
          googleClientId: config.googleClientId,
          disabled: config.disabled,
        },
        updatedAt: doc?.updatedAt?.toISOString(),
        assetlinksPath: "/.well-known/assetlinks.json",
      },
    };
  }

  static async setSynapseAndroidSetting(
    input: Partial<SynapseAndroidRuntimeConfig> | Record<string, unknown>,
  ): Promise<{ updatedAt: string }> {
    const currentDoc = await readRuntimeConfigDoc("SYNAPSE_ANDROID");
    const current = currentDoc
      ? normalizeStoredSynapseAndroidConfig(currentDoc.value)
      : runtimeConfigCache.synapseAndroid;
    const obj = asObject(input);

    const nextPackageName = hasOwnKey(obj, "packageName")
      ? normalizeOptionalString(obj.packageName, current.packageName, 200) || current.packageName
      : current.packageName;

    const nextFingerprints =
      hasOwnKey(obj, "sha256CertFingerprints") || hasOwnKey(obj, "fingerprints")
        ? normalizeSha256FingerprintList(
            obj.sha256CertFingerprints ?? obj.fingerprints,
            current.sha256CertFingerprints,
          )
        : current.sha256CertFingerprints;

    const nextGoogleClientId =
      hasOwnKey(obj, "googleClientId") || hasOwnKey(obj, "clientId")
        ? normalizeOptionalString(obj.googleClientId ?? obj.clientId, "", 256)
        : current.googleClientId;

    if (nextGoogleClientId && !/^[\w-]+\.apps\.googleusercontent\.com$/i.test(nextGoogleClientId)) {
      throw new Error("SYNAPSE_ANDROID_GOOGLE_CLIENT_ID 格式无效，需为 xxx.apps.googleusercontent.com");
    }

    if (!nextPackageName || !/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(nextPackageName)) {
      throw new Error("ANDROID_PACKAGE_NAME 格式无效");
    }

    if (nextFingerprints.length === 0) {
      throw new Error("至少需要一个 SHA-256 证书指纹");
    }

    const nextDisabled = hasOwnKey(obj, "disabled")
      ? obj.disabled === true || obj.disabled === "true" || obj.disabled === 1 || obj.disabled === "1"
      : current.disabled;

    const nextConfig: SynapseAndroidRuntimeConfig = {
      packageName: nextPackageName,
      sha256CertFingerprints: nextFingerprints,
      googleClientId: nextGoogleClientId,
      disabled: Boolean(nextDisabled),
    };

    const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
      "SYNAPSE_ANDROID",
      nextConfig as unknown as Record<string, unknown>,
      currentDoc?.updatedAt,
    );

    runtimeConfigCache.synapseAndroid = nextConfig;
    loadedKeys.add("SYNAPSE_ANDROID");
    invalidateHotCache("SYNAPSE_ANDROID");
    initialized = true;

    return { updatedAt: persistedAt.toISOString() };
  }

  static async deleteSynapseAndroidSetting(): Promise<void> {
    await RuntimeConfigModel.deleteOne({ key: "SYNAPSE_ANDROID" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
    runtimeConfigCache.synapseAndroid = cloneRuntimeConfigDefaults(runtimeConfigDefaults).synapseAndroid;
    loadedKeys.delete("SYNAPSE_ANDROID");
    invalidateHotCache("SYNAPSE_ANDROID");
  }

  /**
   * Runtime-mutable request-signature settings. The middleware reads the in-memory cache
   * on every request, so successful saves take effect without restarting this process.
   */
  static async getNexaiSigningSetting(): Promise<{
    setting: {
      config: {
        mode: NexaiSigningRuntimeConfig["mode"];
        appSignSecret: string;
        appSignSecretPrev: string;
        hasAppSignSecret: boolean;
        hasAppSignSecretPrev: boolean;
        maxDriftMs: number;
      };
      updatedAt?: string;
    };
  }> {
    const doc = await readRuntimeConfigDoc("NEXAI_SIGNING");
    const config = doc ? normalizeStoredNexaiSigningConfig(doc.value) : runtimeConfigDefaults.nexaiSigning;
    runtimeConfigCache.nexaiSigning = config;

    return {
      setting: {
        config: {
          mode: config.mode,
          appSignSecret: maskSecret(config.appSignSecret),
          appSignSecretPrev: maskSecret(config.appSignSecretPrev),
          hasAppSignSecret: config.appSignSecret.length > 0,
          hasAppSignSecretPrev: config.appSignSecretPrev.length > 0,
          maxDriftMs: config.maxDriftMs,
        },
        updatedAt: doc?.updatedAt?.toISOString(),
      },
    };
  }

  static async setNexaiSigningSetting(
    input: Partial<NexaiSigningRuntimeConfig> | Record<string, unknown>,
  ): Promise<{ updatedAt: string }> {
    const currentDoc = await readRuntimeConfigDoc("NEXAI_SIGNING");
    const current = currentDoc
      ? normalizeStoredNexaiSigningConfig(currentDoc.value)
      : runtimeConfigCache.nexaiSigning;
    const obj = asObject(input);

    const nextMode = hasOwnKey(obj, "mode") ? normalizeSigningMode(obj.mode, current.mode) : current.mode;

    // Secret fields: leaving the field blank preserves the currently stored secret,
    // matching the SecretKeySection UX convention used elsewhere in this admin UI.
    const nextAppSignSecret =
      typeof obj.appSignSecret === "string" && obj.appSignSecret.trim().length > 0
        ? obj.appSignSecret.trim().slice(0, 1024)
        : current.appSignSecret;

    const nextAppSignSecretPrev =
      typeof obj.appSignSecretPrev === "string" && obj.appSignSecretPrev.trim().length > 0
        ? obj.appSignSecretPrev.trim().slice(0, 1024)
        : current.appSignSecretPrev;

    const nextMaxDriftMs = hasOwnKey(obj, "maxDriftMs")
      ? normalizeInteger(obj.maxDriftMs, current.maxDriftMs, 1000, 24 * 60 * 60 * 1000)
      : current.maxDriftMs;

    const nextConfig: NexaiSigningRuntimeConfig = {
      mode: nextMode,
      appSignSecret: nextAppSignSecret,
      appSignSecretPrev: nextAppSignSecretPrev,
      maxDriftMs: nextMaxDriftMs,
    };

    const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
      "NEXAI_SIGNING",
      nextConfig as unknown as Record<string, unknown>,
      currentDoc?.updatedAt,
    );

    runtimeConfigCache.nexaiSigning = nextConfig;
    loadedKeys.add("NEXAI_SIGNING");
    invalidateHotCache("NEXAI_SIGNING");
    initialized = true;

    return { updatedAt: persistedAt.toISOString() };
  }

  static async deleteNexaiSigningSetting(): Promise<void> {
    await RuntimeConfigModel.deleteOne({ key: "NEXAI_SIGNING" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
    runtimeConfigCache.nexaiSigning = cloneRuntimeConfigDefaults(runtimeConfigDefaults).nexaiSigning;
    loadedKeys.delete("NEXAI_SIGNING");
    invalidateHotCache("NEXAI_SIGNING");
  }

  /**
   * QQ 群纪律机器人控制通道共享密钥。verifyQqGuardSignature 每次请求读内存缓存，
   * 保存后无需重启进程即可生效；getter 永不回显明文（token 一律脱敏）。
   */
  static async getQqGuardSigningSetting(): Promise<{
    setting: {
      config: {
        hasToken: boolean;
        token: string;
        alertEmails: string;
      };
      updatedAt?: string;
    };
  }> {
    const doc = await readRuntimeConfigDoc("QQ_GUARD_SIGNING");
    const config = doc ? normalizeStoredQqGuardSigningConfig(doc.value) : runtimeConfigDefaults.qqGuardSigning;
    runtimeConfigCache.qqGuardSigning = config;

    return {
      setting: {
        config: {
          hasToken: config.token.length > 0,
          token: maskSecret(config.token),
          alertEmails: config.alertEmails,
        },
        updatedAt: doc?.updatedAt?.toISOString(),
      },
    };
  }

  static async setQqGuardSigningSetting(
    input: Partial<QqGuardSigningRuntimeConfig> | Record<string, unknown>,
  ): Promise<{ updatedAt: string }> {
    const currentDoc = await readRuntimeConfigDoc("QQ_GUARD_SIGNING");
    const current = currentDoc
      ? normalizeStoredQqGuardSigningConfig(currentDoc.value)
      : runtimeConfigCache.qqGuardSigning;
    const obj = asObject(input);

    // Secret field 留空 = 保留已存值，与 Env Manager 其它密钥段的约定一致。
    const nextToken =
      typeof obj.token === "string" && obj.token.trim().length > 0
        ? obj.token.trim().slice(0, 1024)
        : current.token;

    // alertEmails 独立于 token 保留式合并：显式传空串 = 清除；undefined = 保留已存值。
    // 这样「保存密钥」与「保存邮箱」两个动作互不覆盖。
    const nextAlertEmails =
      typeof obj.alertEmails === "string" ? obj.alertEmails.trim().slice(0, 2000) : current.alertEmails;

    const nextConfig: QqGuardSigningRuntimeConfig = { token: nextToken, alertEmails: nextAlertEmails };

    const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
      "QQ_GUARD_SIGNING",
      nextConfig as unknown as Record<string, unknown>,
      currentDoc?.updatedAt,
    );

    runtimeConfigCache.qqGuardSigning = nextConfig;
    loadedKeys.add("QQ_GUARD_SIGNING");
    invalidateHotCache("QQ_GUARD_SIGNING");
    initialized = true;

    return { updatedAt: persistedAt.toISOString() };
  }

  static async deleteQqGuardSigningSetting(): Promise<void> {
    await RuntimeConfigModel.deleteOne({ key: "QQ_GUARD_SIGNING" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
    runtimeConfigCache.qqGuardSigning = cloneRuntimeConfigDefaults(runtimeConfigDefaults).qqGuardSigning;
    loadedKeys.delete("QQ_GUARD_SIGNING");
    invalidateHotCache("QQ_GUARD_SIGNING");
  }

  /**
   * proxycheck.io IP 风险查询配置。四把密钥一律脱敏回显。其中
   * payloadVerificationKey（验上游响应）与 hmacSecret（验浏览器上报）都是服务端专用，
   * 绝不下发到浏览器（前端探测走 probeKey 派生密钥）。
   */
  static async getProxycheckSetting(): Promise<{
    setting: {
      config: {
        enabled: boolean;
        apiKey: string;
        hasApiKey: boolean;
        publicApiKey: string;
        hasPublicApiKey: boolean;
        payloadVerificationKey: string;
        hasPayloadVerificationKey: boolean;
        hmacSecret: string;
        hasHmacSecret: boolean;
        cacheTtlHours: number;
        timeoutMs: number;
        dailyQuotaPerKey: number;
        challengeRiskScore: number;
        blockRiskScore: number;
        failOpen: boolean;
        usePublicKeyForClient: boolean;
        trustUnverifiedUpstream: boolean;
      };
      updatedAt?: string;
    };
  }> {
    const doc = await readRuntimeConfigDoc("PROXYCHECK");
    const config = doc ? normalizeStoredProxycheckConfig(doc.value) : runtimeConfigDefaults.proxycheck;
    runtimeConfigCache.proxycheck = config;

    return {
      setting: {
        config: {
          enabled: config.enabled,
          apiKey: maskSecret(config.apiKey),
          hasApiKey: config.apiKey.length > 0,
          publicApiKey: maskSecret(config.publicApiKey),
          hasPublicApiKey: config.publicApiKey.length > 0,
          payloadVerificationKey: maskSecret(config.payloadVerificationKey),
          hasPayloadVerificationKey: config.payloadVerificationKey.length > 0,
          hmacSecret: maskSecret(config.hmacSecret),
          hasHmacSecret: config.hmacSecret.length > 0,
          cacheTtlHours: config.cacheTtlHours,
          timeoutMs: config.timeoutMs,
          dailyQuotaPerKey: config.dailyQuotaPerKey,
          challengeRiskScore: config.challengeRiskScore,
          blockRiskScore: config.blockRiskScore,
          failOpen: config.failOpen,
          usePublicKeyForClient: config.usePublicKeyForClient,
          trustUnverifiedUpstream: config.trustUnverifiedUpstream,
        },
        updatedAt: doc?.updatedAt?.toISOString(),
      },
    };
  }

  static async setProxycheckSetting(
    input: Partial<ProxycheckRuntimeConfig> | Record<string, unknown>,
  ): Promise<{ updatedAt: string }> {
    const currentDoc = await readRuntimeConfigDoc("PROXYCHECK");
    const current = currentDoc ? normalizeStoredProxycheckConfig(currentDoc.value) : runtimeConfigCache.proxycheck;
    const obj = asObject(input);

    // 四把 key 均遵循「留空 = 保留已存值」，与 Env Manager 其它密钥段的约定一致。
    // 例外：显式传 null（JSON 的清除开关）表示「清空该密钥」——否则误填的 key 只能靠
    // DELETE 整段 PROXYCHECK 才能清掉（那是线上事故的唯一补救通路，代价过大）。
    const updateSecret = (
      key: "apiKey" | "publicApiKey" | "payloadVerificationKey" | "hmacSecret",
      currentValue: string,
    ): string => {
      if (!hasOwnKey(obj, key)) return currentValue;
      const raw = obj[key];
      if (raw === null) return "";
      if (typeof raw !== "string") throw new Error(`${key} 必须是字符串`);
      const value = raw.trim();
      if (!value) return currentValue;
      return value.slice(0, 1024);
    };

    const nextConfig: ProxycheckRuntimeConfig = {
      enabled: hasOwnKey(obj, "enabled") ? normalizeBoolean(obj.enabled, current.enabled) : current.enabled,
      apiKey: updateSecret("apiKey", current.apiKey),
      publicApiKey: updateSecret("publicApiKey", current.publicApiKey),
      payloadVerificationKey: updateSecret("payloadVerificationKey", current.payloadVerificationKey),
      hmacSecret: updateSecret("hmacSecret", current.hmacSecret),
      cacheTtlHours: hasOwnKey(obj, "cacheTtlHours")
        ? normalizeInteger(obj.cacheTtlHours, current.cacheTtlHours, 1, 168)
        : current.cacheTtlHours,
      timeoutMs: hasOwnKey(obj, "timeoutMs")
        ? normalizeInteger(obj.timeoutMs, current.timeoutMs, 1000, 15000)
        : current.timeoutMs,
      dailyQuotaPerKey: hasOwnKey(obj, "dailyQuotaPerKey")
        ? normalizeInteger(obj.dailyQuotaPerKey, current.dailyQuotaPerKey, 100, 1000000)
        : current.dailyQuotaPerKey,
      challengeRiskScore: hasOwnKey(obj, "challengeRiskScore")
        ? normalizeInteger(obj.challengeRiskScore, current.challengeRiskScore, 0, 100)
        : current.challengeRiskScore,
      blockRiskScore: hasOwnKey(obj, "blockRiskScore")
        ? normalizeInteger(obj.blockRiskScore, current.blockRiskScore, 0, 100)
        : current.blockRiskScore,
      failOpen: hasOwnKey(obj, "failOpen") ? normalizeBoolean(obj.failOpen, current.failOpen) : current.failOpen,
      usePublicKeyForClient: hasOwnKey(obj, "usePublicKeyForClient")
        ? normalizeBoolean(obj.usePublicKeyForClient, current.usePublicKeyForClient)
        : current.usePublicKeyForClient,
      trustUnverifiedUpstream: hasOwnKey(obj, "trustUnverifiedUpstream")
        ? normalizeBoolean(obj.trustUnverifiedUpstream, current.trustUnverifiedUpstream)
        : current.trustUnverifiedUpstream,
    };

    // 跨字段校验：payloadVerificationKey 是 proxycheck 官方 Dashboard 生成的 64 字符密钥。
    // 线上事故的形态正是把它填成了本服务的 hmacSecret —— 长度与来源都不对，每一次验签都失败。
    // 注意 usePublicKeyForClient=true 而 publicApiKey 为空时不在这里阻断（保持既有降级语义），
    // 该矛盾由前端提示，不升级为保存失败。
    if (nextConfig.payloadVerificationKey) {
      if (nextConfig.payloadVerificationKey.length !== PROXYCHECK_HMAC_KEY_LENGTH) {
        throw new Error(
          `payloadVerificationKey 必须是 proxycheck 官方 Dashboard 生成的 ${PROXYCHECK_HMAC_KEY_LENGTH} 字符密钥` +
            `（当前长度 ${nextConfig.payloadVerificationKey.length}）`,
        );
      }
      if (nextConfig.payloadVerificationKey === nextConfig.hmacSecret) {
        throw new Error(
          "payloadVerificationKey 必须是 proxycheck 官方 Dashboard 生成的 64 字符密钥（不是本服务的 hmacSecret）",
        );
      }
    }

    const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
      "PROXYCHECK",
      nextConfig as unknown as Record<string, unknown>,
      currentDoc?.updatedAt,
    );

    runtimeConfigCache.proxycheck = nextConfig;
    loadedKeys.add("PROXYCHECK");
    invalidateHotCache("PROXYCHECK");
    initialized = true;

    return { updatedAt: persistedAt.toISOString() };
  }

  static async deleteProxycheckSetting(): Promise<void> {
    await RuntimeConfigModel.deleteOne({ key: "PROXYCHECK" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
    runtimeConfigCache.proxycheck = cloneRuntimeConfigDefaults(runtimeConfigDefaults).proxycheck;
    loadedKeys.delete("PROXYCHECK");
    invalidateHotCache("PROXYCHECK");
  }

  // 注册邀请码闸门（REGISTRATION_INVITE）。只能在 env-manager 的「注册邀请码」分区改；
  // 保存后 isRegistrationInviteRequired() 立即读到新缓存值，注册接口无需重启即生效。
  static async getRegistrationInviteSetting(): Promise<{
    setting: {
      config: RegistrationInviteRuntimeConfig;
      updatedAt?: string;
    };
  }> {
    const doc = await readRuntimeConfigDoc("REGISTRATION_INVITE");
    const config = doc
      ? normalizeStoredRegistrationInviteConfig(doc.value)
      : runtimeConfigDefaults.registrationInvite;
    runtimeConfigCache.registrationInvite = config;

    return {
      setting: {
        config: {
          required: config.required,
        },
        updatedAt: doc?.updatedAt?.toISOString(),
      },
    };
  }

  static async setRegistrationInviteSetting(
    input: Partial<RegistrationInviteRuntimeConfig> | Record<string, unknown>,
  ): Promise<{ updatedAt: string }> {
    const currentDoc = await readRuntimeConfigDoc("REGISTRATION_INVITE");
    const current = currentDoc
      ? normalizeStoredRegistrationInviteConfig(currentDoc.value)
      : runtimeConfigCache.registrationInvite;
    const raw = asObject(input);

    const nextConfig: RegistrationInviteRuntimeConfig = {
      required: hasOwnKey(raw, "required") ? normalizeBoolean(raw.required, current.required) : current.required,
    };

    const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
      "REGISTRATION_INVITE",
      nextConfig as unknown as Record<string, unknown>,
      currentDoc?.updatedAt,
    );

    runtimeConfigCache.registrationInvite = nextConfig;
    loadedKeys.add("REGISTRATION_INVITE");
    invalidateHotCache("REGISTRATION_INVITE");
    initialized = true;

    return { updatedAt: persistedAt.toISOString() };
  }

  static async deleteRegistrationInviteSetting(): Promise<void> {
    await RuntimeConfigModel.deleteOne({ key: "REGISTRATION_INVITE" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
    runtimeConfigCache.registrationInvite = cloneRuntimeConfigDefaults(runtimeConfigDefaults).registrationInvite;
    loadedKeys.delete("REGISTRATION_INVITE");
    invalidateHotCache("REGISTRATION_INVITE");
  }

  // 工单附件开关（TICKET_ATTACHMENTS）。默认关闭：普通用户只能提交附件链接；
  // 开启后上传接口才放行。保存后 getCachedConfig().ticketAttachments 立即生效（多实例 ≤ 10s 收敛）。
  static async getTicketAttachmentSetting(): Promise<{
    setting: {
      config: TicketAttachmentRuntimeConfig;
      updatedAt?: string;
    };
  }> {
    const doc = await readRuntimeConfigDoc("TICKET_ATTACHMENTS");
    const config = doc
      ? normalizeStoredTicketAttachmentConfig(doc.value)
      : runtimeConfigDefaults.ticketAttachments;
    runtimeConfigCache.ticketAttachments = config;

    return {
      setting: {
        config: {
          userUploadEnabled: config.userUploadEnabled,
          userUploadAllowedUserIds: [...config.userUploadAllowedUserIds],
        },
        updatedAt: doc?.updatedAt?.toISOString(),
      },
    };
  }

  static async setTicketAttachmentSetting(
    input: Partial<TicketAttachmentRuntimeConfig> | Record<string, unknown>,
  ): Promise<{ updatedAt: string }> {
    const currentDoc = await readRuntimeConfigDoc("TICKET_ATTACHMENTS");
    const current = currentDoc
      ? normalizeStoredTicketAttachmentConfig(currentDoc.value)
      : runtimeConfigCache.ticketAttachments;
    const raw = asObject(input);

    const nextConfig: TicketAttachmentRuntimeConfig = {
      userUploadEnabled: hasOwnKey(raw, "userUploadEnabled")
        ? normalizeBoolean(raw.userUploadEnabled, current.userUploadEnabled)
        : current.userUploadEnabled,
      // 名单是**整体替换**而不是增量合并：调用方每次提交完整清单，
      // 增量语义会让「移除某人」变成不可能（前端只能靠传空数组表达清空）。
      userUploadAllowedUserIds: hasOwnKey(raw, "userUploadAllowedUserIds")
        ? normalizeTicketAttachmentGrantedUserIds(raw.userUploadAllowedUserIds)
        : [...current.userUploadAllowedUserIds],
    };

    const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
      "TICKET_ATTACHMENTS",
      nextConfig as unknown as Record<string, unknown>,
      currentDoc?.updatedAt,
    );

    runtimeConfigCache.ticketAttachments = nextConfig;
    loadedKeys.add("TICKET_ATTACHMENTS");
    invalidateHotCache("TICKET_ATTACHMENTS");
    initialized = true;

    return { updatedAt: persistedAt.toISOString() };
  }

  static async deleteTicketAttachmentSetting(): Promise<void> {
    // 这里删的是**运行时配置**而不是用户数据（与相邻的 deleteXxxSetting 同族），
    // 软删除无意义：配置行的存亡就是它的全部语义。
    await RuntimeConfigModel.deleteOne({ key: "TICKET_ATTACHMENTS" }).exec(); // soft-delete-exempt: 重置运行时配置项，非用户数据
    runtimeConfigCache.ticketAttachments = cloneRuntimeConfigDefaults(runtimeConfigDefaults).ticketAttachments;
    loadedKeys.delete("TICKET_ATTACHMENTS");
    invalidateHotCache("TICKET_ATTACHMENTS");
  }

  // 首访验证闸门（FIRST_VISIT_VERIFICATION）。只能在 env-manager 的「首访验证闸门」分区改；
  // 保存后 config.enableFirstVisitVerification 立即读到新缓存值，无需重启即生效。
  // 它是所有「未验证是否要卡」判据的同一个开关（/api/ip-verification 中间件、Turnstile/hCaptcha
  // 校验、访问令牌签发、以及 proxycheck 的 first_visit_gate），所以这里不提供任何「只关某一环」的细粒度字段。
  static async getFirstVisitVerificationSetting(): Promise<{
    setting: {
      config: FirstVisitVerificationRuntimeConfig;
      updatedAt?: string;
    };
  }> {
    const doc = await readRuntimeConfigDoc("FIRST_VISIT_VERIFICATION");
    const config = doc
      ? normalizeStoredFirstVisitVerificationConfig(doc.value)
      : runtimeConfigDefaults.firstVisitVerification;
    runtimeConfigCache.firstVisitVerification = config;

    return {
      setting: {
        config: {
          enabled: config.enabled,
        },
        updatedAt: doc?.updatedAt?.toISOString(),
      },
    };
  }

  static async setFirstVisitVerificationSetting(
    input: Partial<FirstVisitVerificationRuntimeConfig> | Record<string, unknown>,
  ): Promise<{ updatedAt: string }> {
    const currentDoc = await readRuntimeConfigDoc("FIRST_VISIT_VERIFICATION");
    const current = currentDoc
      ? normalizeStoredFirstVisitVerificationConfig(currentDoc.value)
      : runtimeConfigCache.firstVisitVerification;
    const raw = asObject(input);

    const nextConfig: FirstVisitVerificationRuntimeConfig = {
      enabled: hasOwnKey(raw, "enabled") ? normalizeBoolean(raw.enabled, current.enabled) : current.enabled,
    };

    const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
      "FIRST_VISIT_VERIFICATION",
      nextConfig as unknown as Record<string, unknown>,
      currentDoc?.updatedAt,
    );

    runtimeConfigCache.firstVisitVerification = nextConfig;
    loadedKeys.add("FIRST_VISIT_VERIFICATION");
    invalidateHotCache("FIRST_VISIT_VERIFICATION");
    initialized = true;

    return { updatedAt: persistedAt.toISOString() };
  }

  static async deleteFirstVisitVerificationSetting(): Promise<void> {
    await RuntimeConfigModel.deleteOne({ key: "FIRST_VISIT_VERIFICATION" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
    runtimeConfigCache.firstVisitVerification = cloneRuntimeConfigDefaults(
      runtimeConfigDefaults,
    ).firstVisitVerification;
    loadedKeys.delete("FIRST_VISIT_VERIFICATION");
    invalidateHotCache("FIRST_VISIT_VERIFICATION");
  }

  // Play Integrity 设备证明（MOBILE_TOKEN_INTEGRITY）。mode 只能从这里升档：
  // off → observe（只记日志）→ enforce（判定并降级），保存后 ≤10s 在多实例收敛。
  static async getMobileTokenIntegritySetting(): Promise<{
    setting: {
      config: {
        mode: MobileTokenIntegrityRuntimeConfig["mode"];
        packageName: string;
        cloudProjectNumber: string;
        serviceAccountEmail: string;
        serviceAccountPrivateKey: string;
        hasServiceAccountPrivateKey: boolean;
        minDeviceIntegrity: MobileTokenIntegrityRuntimeConfig["minDeviceIntegrity"];
        requirePlayRecognizedApp: boolean;
        requireLicensedAccount: boolean;
        nonceTtlSeconds: number;
        timeoutMs: number;
        failOpen: boolean;
        downgradedTtlHours: number;
        maxTokenAgeSeconds: number;
      };
      updatedAt?: string;
    };
  }> {
    const doc = await readRuntimeConfigDoc("MOBILE_TOKEN_INTEGRITY");
    const config = doc
      ? normalizeStoredMobileTokenIntegrityConfig(doc.value)
      : runtimeConfigDefaults.mobileTokenIntegrity;
    runtimeConfigCache.mobileTokenIntegrity = config;

    return {
      setting: {
        config: {
          mode: config.mode,
          packageName: config.packageName,
          cloudProjectNumber: config.cloudProjectNumber,
          serviceAccountEmail: config.serviceAccountEmail,
          // PEM 的掩码没有信息量，反而会漏出首尾；这里只回"配了没有"。
          serviceAccountPrivateKey: config.serviceAccountPrivateKey ? "********" : "",
          hasServiceAccountPrivateKey: config.serviceAccountPrivateKey.length > 0,
          minDeviceIntegrity: config.minDeviceIntegrity,
          requirePlayRecognizedApp: config.requirePlayRecognizedApp,
          requireLicensedAccount: config.requireLicensedAccount,
          nonceTtlSeconds: config.nonceTtlSeconds,
          timeoutMs: config.timeoutMs,
          failOpen: config.failOpen,
          downgradedTtlHours: config.downgradedTtlHours,
          maxTokenAgeSeconds: config.maxTokenAgeSeconds,
        },
        updatedAt: doc?.updatedAt?.toISOString(),
      },
    };
  }

  static async setMobileTokenIntegritySetting(
    input: Partial<MobileTokenIntegrityRuntimeConfig> | Record<string, unknown>,
  ): Promise<{ updatedAt: string }> {
    const currentDoc = await readRuntimeConfigDoc("MOBILE_TOKEN_INTEGRITY");
    const current = currentDoc
      ? normalizeStoredMobileTokenIntegrityConfig(currentDoc.value)
      : runtimeConfigCache.mobileTokenIntegrity;
    const raw = asObject(input);

    let nextMode = current.mode;
    if (hasOwnKey(raw, "mode")) {
      const candidate = typeof raw.mode === "string" ? raw.mode.trim().toLowerCase() : "";
      if (!(INTEGRITY_MODES as readonly string[]).includes(candidate)) {
        throw new Error("MOBILE_TOKEN_INTEGRITY_MODE 必须是 off、observe 或 enforce");
      }
      nextMode = candidate as MobileTokenIntegrityRuntimeConfig["mode"];
    }

    const updateSecret = (key: string, currentValue: string): string => {
      if (!hasOwnKey(raw, key)) return currentValue;
      if (typeof raw[key] !== "string") throw new Error(`${key} 必须是字符串`);
      const value = (raw[key] as string).trim();
      if (!value) return currentValue;
      if (!value.includes("BEGIN") || !value.includes("PRIVATE KEY")) {
        throw new Error("serviceAccountPrivateKey 必须是含 BEGIN/END PRIVATE KEY 的 PEM 私钥");
      }
      return value.slice(0, 8192);
    };

    // 掩码回显值会被原样提交回来，不能拿它当新密钥写库。
    const submittedKey = typeof raw.serviceAccountPrivateKey === "string" ? raw.serviceAccountPrivateKey.trim() : "";
    const keepExistingKey = !submittedKey || submittedKey === "********";
    const nextConfig = normalizeStoredMobileTokenIntegrityConfig(
      {
        ...raw,
        serviceAccountPrivateKey: raw.clearServiceAccountPrivateKey === true
          ? ""
          : keepExistingKey
            ? current.serviceAccountPrivateKey
            : updateSecret("serviceAccountPrivateKey", current.serviceAccountPrivateKey),
      },
      current,
    );

    if (nextConfig.mode !== "off") {
      // 缺配置时本层只会恒判"无法判定"，升档等于骗自己，直接拒绝。
      const missing = [
        nextConfig.packageName ? "" : "packageName",
        nextConfig.cloudProjectNumber ? "" : "cloudProjectNumber",
        nextConfig.serviceAccountEmail ? "" : "serviceAccountEmail",
        nextConfig.serviceAccountPrivateKey ? "" : "serviceAccountPrivateKey",
      ].filter(Boolean);
      if (missing.length > 0) {
        throw new Error(`启用设备证明前需要先补齐：${missing.join("、")}`);
      }
    }

    const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
      "MOBILE_TOKEN_INTEGRITY",
      nextConfig as unknown as Record<string, unknown>,
      currentDoc?.updatedAt,
    );

    runtimeConfigCache.mobileTokenIntegrity = nextConfig;
    loadedKeys.add("MOBILE_TOKEN_INTEGRITY");
    invalidateHotCache("MOBILE_TOKEN_INTEGRITY");
    initialized = true;

    return { updatedAt: persistedAt.toISOString() };
  }

  static async deleteMobileTokenIntegritySetting(): Promise<void> {
    await RuntimeConfigModel.deleteOne({ key: "MOBILE_TOKEN_INTEGRITY" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
    runtimeConfigCache.mobileTokenIntegrity = cloneRuntimeConfigDefaults(
      runtimeConfigDefaults,
    ).mobileTokenIntegrity;
    loadedKeys.delete("MOBILE_TOKEN_INTEGRITY");
    invalidateHotCache("MOBILE_TOKEN_INTEGRITY");
  }

  // 风险分级轮换（MOBILE_TOKEN_ROTATION_RISK）：全是阈值，没有机密字段，
  // 保存后 ≤10s 在多实例收敛；关掉即回到 24 小时节奏。
  static async getMobileTokenRotationRiskSetting(): Promise<{
    setting: {
      config: MobileTokenRotationRiskRuntimeConfig;
      updatedAt?: string;
    };
  }> {
    const doc = await readRuntimeConfigDoc("MOBILE_TOKEN_ROTATION_RISK");
    const config = doc
      ? normalizeStoredMobileTokenRotationRiskConfig(doc.value)
      : runtimeConfigDefaults.mobileTokenRotationRisk;
    runtimeConfigCache.mobileTokenRotationRisk = config;

    return {
      setting: {
        config: { ...config },
        updatedAt: doc?.updatedAt?.toISOString(),
      },
    };
  }

  static async setMobileTokenRotationRiskSetting(
    input: Partial<MobileTokenRotationRiskRuntimeConfig> | Record<string, unknown>,
  ): Promise<{ updatedAt: string }> {
    const currentDoc = await readRuntimeConfigDoc("MOBILE_TOKEN_ROTATION_RISK");
    const current = currentDoc
      ? normalizeStoredMobileTokenRotationRiskConfig(currentDoc.value)
      : runtimeConfigCache.mobileTokenRotationRisk;
    const raw = asObject(input);

    const nextConfig = normalizeStoredMobileTokenRotationRiskConfig(raw, current);

    if (nextConfig.enabled && nextConfig.elevatedIntervalMinutes >= 24 * 60) {
      // 提级间隔不小于默认节奏，开了等于没开，直接拒绝而不是静默接受。
      throw new Error("提级轮换间隔必须小于 1440 分钟（默认节奏），否则开关没有意义");
    }

    const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
      "MOBILE_TOKEN_ROTATION_RISK",
      nextConfig as unknown as Record<string, unknown>,
      currentDoc?.updatedAt,
    );

    runtimeConfigCache.mobileTokenRotationRisk = nextConfig;
    loadedKeys.add("MOBILE_TOKEN_ROTATION_RISK");
    invalidateHotCache("MOBILE_TOKEN_ROTATION_RISK");
    initialized = true;

    return { updatedAt: persistedAt.toISOString() };
  }

  static async deleteMobileTokenRotationRiskSetting(): Promise<void> {
    await RuntimeConfigModel.deleteOne({ key: "MOBILE_TOKEN_ROTATION_RISK" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
    runtimeConfigCache.mobileTokenRotationRisk = cloneRuntimeConfigDefaults(
      runtimeConfigDefaults,
    ).mobileTokenRotationRisk;
    loadedKeys.delete("MOBILE_TOKEN_ROTATION_RISK");
    invalidateHotCache("MOBILE_TOKEN_ROTATION_RISK");
  }

  // 账户风险聚合与逐步验证（ACCOUNT_RISK / RC-06 / RC-12 / RC-02）。纯阈值与开关，
  // 没有机密字段（与 signing 类不同），因此读也要管理员、写要超管。
  static async getAccountRiskSetting(): Promise<{
    setting: {
      config: AccountRiskRuntimeConfig;
      updatedAt?: string;
    };
  }> {
    const doc = await readRuntimeConfigDoc("ACCOUNT_RISK");
    const config = doc ? normalizeStoredAccountRiskConfig(doc.value) : runtimeConfigDefaults.accountRisk;
    runtimeConfigCache.accountRisk = config;

    return {
      setting: {
        config: { ...config },
        updatedAt: doc?.updatedAt?.toISOString(),
      },
    };
  }

  static async setAccountRiskSetting(
    input: Partial<AccountRiskRuntimeConfig> | Record<string, unknown>,
  ): Promise<{ updatedAt: string }> {
    const currentDoc = await readRuntimeConfigDoc("ACCOUNT_RISK");
    const current = currentDoc ? normalizeStoredAccountRiskConfig(currentDoc.value) : runtimeConfigCache.accountRisk;
    const raw = asObject(input);

    const nextConfig = normalizeStoredAccountRiskConfig(raw, current);

    if (nextConfig.enabled && nextConfig.autoEscalationCap === "restricted" && nextConfig.windowDays < 7) {
      // 7 天是信息论下限：窗口比新号观察期还短时，“多次命中”根本来不及累积。
      throw new Error("窗口小于 7 天不能开启 restricted 级自动升档：观察样本不足，必然误报");
    }

    const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
      "ACCOUNT_RISK",
      nextConfig as unknown as Record<string, unknown>,
      currentDoc?.updatedAt,
    );

    runtimeConfigCache.accountRisk = nextConfig;
    loadedKeys.add("ACCOUNT_RISK");
    invalidateHotCache("ACCOUNT_RISK");
    initialized = true;

    return { updatedAt: persistedAt.toISOString() };
  }

  static async deleteAccountRiskSetting(): Promise<void> {
    await RuntimeConfigModel.deleteOne({ key: "ACCOUNT_RISK" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
    runtimeConfigCache.accountRisk = cloneRuntimeConfigDefaults(runtimeConfigDefaults).accountRisk;
    loadedKeys.delete("ACCOUNT_RISK");
    invalidateHotCache("ACCOUNT_RISK");
  }

  // 安全会话（SECURITY_SESSION / RC-40 / RC-41）。纯阈值与开关，读要管理员、写要超管。
  static async getSecuritySessionSetting(): Promise<{
    setting: { config: SecuritySessionRuntimeConfig; updatedAt?: string };
  }> {
    const doc = await readRuntimeConfigDoc("SECURITY_SESSION");
    const config = doc ? normalizeStoredSecuritySessionConfig(doc.value) : runtimeConfigDefaults.securitySession;
    runtimeConfigCache.securitySession = config;
    return { setting: { config: { ...config }, updatedAt: doc?.updatedAt?.toISOString() } };
  }

  static async setSecuritySessionSetting(
    input: Partial<SecuritySessionRuntimeConfig> | Record<string, unknown>,
  ): Promise<{ updatedAt: string }> {
    const currentDoc = await readRuntimeConfigDoc("SECURITY_SESSION");
    const current = currentDoc
      ? normalizeStoredSecuritySessionConfig(currentDoc.value)
      : runtimeConfigCache.securitySession;
    const nextConfig = normalizeStoredSecuritySessionConfig(asObject(input), current);

    const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
      "SECURITY_SESSION",
      nextConfig as unknown as Record<string, unknown>,
      currentDoc?.updatedAt,
    );

    runtimeConfigCache.securitySession = nextConfig;
    loadedKeys.add("SECURITY_SESSION");
    invalidateHotCache("SECURITY_SESSION");
    initialized = true;
    return { updatedAt: persistedAt.toISOString() };
  }

  static async deleteSecuritySessionSetting(): Promise<void> {
    await RuntimeConfigModel.deleteOne({ key: "SECURITY_SESSION" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
    runtimeConfigCache.securitySession = cloneRuntimeConfigDefaults(runtimeConfigDefaults).securitySession;
    loadedKeys.delete("SECURITY_SESSION");
    invalidateHotCache("SECURITY_SESSION");
  }

  // 地区限制（REGION_POLICY / RC-13）。
  static async getRegionPolicySetting(): Promise<{
    setting: { config: RegionPolicyRuntimeConfig; updatedAt?: string };
  }> {
    const doc = await readRuntimeConfigDoc("REGION_POLICY");
    const config = doc ? normalizeStoredRegionPolicyConfig(doc.value) : runtimeConfigDefaults.regionPolicy;
    runtimeConfigCache.regionPolicy = config;
    return { setting: { config: { ...config }, updatedAt: doc?.updatedAt?.toISOString() } };
  }

  static async setRegionPolicySetting(
    input: Partial<RegionPolicyRuntimeConfig> | Record<string, unknown>,
  ): Promise<{ updatedAt: string }> {
    const currentDoc = await readRuntimeConfigDoc("REGION_POLICY");
    const current = currentDoc ? normalizeStoredRegionPolicyConfig(currentDoc.value) : runtimeConfigCache.regionPolicy;
    const nextConfig = normalizeStoredRegionPolicyConfig(asObject(input), current);

    if (nextConfig.mode !== "off" && nextConfig.allowedCountries.length === 0 && nextConfig.blockedCountries.length === 0) {
      // 开了限制却两份名单都空 = “所有地区都不可用”。判据没配置就不该生效，显式报错而不是静默锁死全站。
      throw new Error("开启地区限制前必须先配置至少一个国家（白名单或黑名单）");
    }

    const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
      "REGION_POLICY",
      nextConfig as unknown as Record<string, unknown>,
      currentDoc?.updatedAt,
    );
    runtimeConfigCache.regionPolicy = nextConfig;
    loadedKeys.add("REGION_POLICY");
    invalidateHotCache("REGION_POLICY");
    initialized = true;
    return { updatedAt: persistedAt.toISOString() };
  }

  static async deleteRegionPolicySetting(): Promise<void> {
    await RuntimeConfigModel.deleteOne({ key: "REGION_POLICY" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
    runtimeConfigCache.regionPolicy = cloneRuntimeConfigDefaults(runtimeConfigDefaults).regionPolicy;
    loadedKeys.delete("REGION_POLICY");
    invalidateHotCache("REGION_POLICY");
  }

  static async getCdictUpstreamSetting() {
    const doc = await readRuntimeConfigDoc("CDICT_UPSTREAM");
    const config = normalizeStoredCdictUpstreamConfig(doc?.value, runtimeConfigDefaults.cdictUpstream);
    runtimeConfigCache.cdictUpstream = config;
    return { setting: { config: maskedCdictUpstreamSetting(config), updatedAt: doc?.updatedAt?.toISOString() } };
  }

  static async setCdictUpstreamSetting(input: unknown): Promise<{ updatedAt: string }> {
    const doc = await readRuntimeConfigDoc("CDICT_UPSTREAM");
    const current = normalizeStoredCdictUpstreamConfig(doc?.value, runtimeConfigDefaults.cdictUpstream);
    const next = mergeCdictUpstreamUpdate(input, current);
    // Save-time DNS validation gives administrators immediate feedback. Transport also
    // checks the actual socket lookup, so rebinding after saving cannot bypass this.
    for (const url of [next.translateBaseUrl, next.ttsUrl]) {
      if (!(await validatePublicUrl(url)).ok) {
        throw new CdictUpstreamValidationError("上游地址必须指向可解析的公网 HTTPS 服务");
      }
    }
    const { updatedAt } = await writeRuntimeConfigDoc(
      "CDICT_UPSTREAM", next as unknown as Record<string, unknown>, doc?.updatedAt,
    ).catch(() => {
      // Mongo validation/write errors can include the update document. Do not let
      // a caller accidentally log or expose the credential-bearing exception.
      throw new Error("保存 CDict 上游配置失败，请刷新后重试");
    });
    runtimeConfigCache.cdictUpstream = next;
    loadedKeys.add("CDICT_UPSTREAM");
    invalidateHotCache("CDICT_UPSTREAM");
    initialized = true;
    return { updatedAt: updatedAt.toISOString() };
  }

  static async deleteCdictUpstreamSetting(): Promise<void> {
    await RuntimeConfigModel.deleteOne({ key: "CDICT_UPSTREAM" }).exec(); // soft-delete-exempt: 重置部署默认配置，非用户数据
    runtimeConfigCache.cdictUpstream = { ...runtimeConfigDefaults.cdictUpstream };
    loadedKeys.delete("CDICT_UPSTREAM");
    invalidateHotCache("CDICT_UPSTREAM");
  }

  static async getCdictSigningSetting(): Promise<{
    setting: {
      config: {
        mode: CdictSigningRuntimeConfig["mode"];
        appSignSecret: string;
        appSignSecretPrev: string;
        hasAppSignSecret: boolean;
        hasAppSignSecretPrev: boolean;
        maxDriftMs: number;
      };
      updatedAt?: string;
    };
  }> {
    const doc = await readRuntimeConfigDoc("CDICT_SIGNING");
    const config = doc ? normalizeStoredCdictSigningConfig(doc.value) : runtimeConfigDefaults.cdictSigning;
    runtimeConfigCache.cdictSigning = config;

    return {
      setting: {
        config: {
          mode: config.mode,
          appSignSecret: maskSecret(config.appSignSecret),
          appSignSecretPrev: maskSecret(config.appSignSecretPrev),
          hasAppSignSecret: config.appSignSecret.length > 0,
          hasAppSignSecretPrev: config.appSignSecretPrev.length > 0,
          maxDriftMs: config.maxDriftMs,
        },
        updatedAt: doc?.updatedAt?.toISOString(),
      },
    };
  }

  static async setCdictSigningSetting(
    input: Partial<CdictSigningRuntimeConfig> | Record<string, unknown>,
  ): Promise<{ updatedAt: string }> {
    const currentDoc = await readRuntimeConfigDoc("CDICT_SIGNING");
    const current = currentDoc
      ? normalizeStoredCdictSigningConfig(currentDoc.value)
      : runtimeConfigCache.cdictSigning;
    const obj = asObject(input);

    let nextMode = current.mode;
    if (hasOwnKey(obj, "mode")) {
      const candidate = typeof obj.mode === "string" ? obj.mode.trim().toLowerCase() : "";
      if (!(SIGNING_MODES as readonly string[]).includes(candidate)) {
        throw new Error("CDICT_REQUEST_SIGNING 必须是 off、soft 或 enforce");
      }
      nextMode = candidate as CdictSigningRuntimeConfig["mode"];
    }

    const updateSecret = (key: "appSignSecret" | "appSignSecretPrev", currentValue: string): string => {
      if (!hasOwnKey(obj, key)) return currentValue;
      if (typeof obj[key] !== "string") throw new Error(`${key} 必须是字符串`);
      const value = obj[key].trim();
      if (!value) return currentValue;
      if (value.length < 32) throw new Error(`${key} 至少需要 32 个字符`);
      return value.slice(0, 1024);
    };

    const nextAppSignSecret = updateSecret("appSignSecret", current.appSignSecret);
    const nextAppSignSecretPrev = obj.clearAppSignSecretPrev === true
      ? ""
      : updateSecret("appSignSecretPrev", current.appSignSecretPrev);

    let nextMaxDriftMs = current.maxDriftMs;
    if (hasOwnKey(obj, "maxDriftMs")) {
      const value = Number(obj.maxDriftMs);
      if (!Number.isInteger(value) || value < 1000 || value > 24 * 60 * 60 * 1000) {
        throw new Error("CDICT_SIG_MAX_DRIFT_MS 必须是 1000 到 86400000 之间的整数");
      }
      nextMaxDriftMs = value;
    }

    const nextConfig: CdictSigningRuntimeConfig = {
      mode: nextMode,
      appSignSecret: nextAppSignSecret,
      appSignSecretPrev: nextAppSignSecretPrev,
      maxDriftMs: nextMaxDriftMs,
    };

    const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
      "CDICT_SIGNING",
      nextConfig as unknown as Record<string, unknown>,
      currentDoc?.updatedAt,
    );

    runtimeConfigCache.cdictSigning = nextConfig;
    loadedKeys.add("CDICT_SIGNING");
    invalidateHotCache("CDICT_SIGNING");
    initialized = true;

    return { updatedAt: persistedAt.toISOString() };
  }

  static async deleteCdictSigningSetting(): Promise<void> {
    await RuntimeConfigModel.deleteOne({ key: "CDICT_SIGNING" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
    runtimeConfigCache.cdictSigning = cloneRuntimeConfigDefaults(runtimeConfigDefaults).cdictSigning;
    loadedKeys.delete("CDICT_SIGNING");
    invalidateHotCache("CDICT_SIGNING");
  }

  static async getDeepLXSetting(): Promise<{
    setting: {
      config: {
        baseUrl: string;
        apiKey: string;
        requestUrl: string;
      };
      updatedAt?: string;
    };
  }> {
    const doc = await readRuntimeConfigDoc("DEEPLX");
    const config = doc ? normalizeStoredDeepLXConfig(doc.value) : runtimeConfigDefaults.deeplx;
    runtimeConfigCache.deeplx = config;

    return {
      setting: {
        config: {
          baseUrl: config.baseUrl,
          apiKey: maskSecret(config.apiKey),
          requestUrl: buildDeepLXTranslateUrl(config.baseUrl, maskSecret(config.apiKey)),
        },
        updatedAt: doc?.updatedAt?.toISOString(),
      },
    };
  }

  static async setDeepLXSetting(input: Partial<DeepLXRuntimeConfig>): Promise<{ updatedAt: string }> {
    const currentDoc = await readRuntimeConfigDoc("DEEPLX");
    const current = currentDoc ? normalizeStoredDeepLXConfig(currentDoc.value) : runtimeConfigCache.deeplx;
    const requestedBaseUrl =
      input.baseUrl === undefined ? current.baseUrl : normalizeUrl(input.baseUrl, current.baseUrl);

    if (requestedBaseUrl !== TRUSTED_DEEPLX_BASE_URL) {
      throw new Error(`DeepLX Base URL 仅允许 ${TRUSTED_DEEPLX_BASE_URL}`);
    }

    const nextConfig: DeepLXRuntimeConfig = {
      baseUrl: TRUSTED_DEEPLX_BASE_URL,
      apiKey:
        typeof input.apiKey === "string" && input.apiKey.trim().length > 0
          ? input.apiKey.trim().slice(0, 2048)
          : current.apiKey,
    };

    const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
      "DEEPLX",
      nextConfig as unknown as Record<string, unknown>,
      currentDoc?.updatedAt,
    );

    runtimeConfigCache.deeplx = nextConfig;
    loadedKeys.add("DEEPLX");
    invalidateHotCache("DEEPLX");
    initialized = true;

    return { updatedAt: persistedAt.toISOString() };
  }

  static async deleteDeepLXSetting(): Promise<void> {
    await RuntimeConfigModel.deleteOne({ key: "DEEPLX" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
    runtimeConfigCache.deeplx = cloneRuntimeConfigDefaults(runtimeConfigDefaults).deeplx;
    loadedKeys.delete("DEEPLX");
    invalidateHotCache("DEEPLX");
  }

  static async getNexaiSetting(): Promise<{
    setting: {
      config: Omit<NexaiRuntimeConfig, "jwtSecret" | "github"> & {
        jwtSecret: string;
        github: {
          clientId: string;
          clientSecret: string;
        };
      };
      updatedAt?: string;
    };
  }> {
    const doc = await readRuntimeConfigDoc("NEXAI");
    const config = doc ? normalizeStoredNexaiConfig(doc.value) : runtimeConfigDefaults.nexai;
    runtimeConfigCache.nexai = config;

    return {
      setting: {
        config: {
          jwtSecret: maskSecret(config.jwtSecret),
          jwtExpiresIn: config.jwtExpiresIn,
          refreshExpiresIn: config.refreshExpiresIn,
          google: {
            clientId: config.google.clientId,
          },
          github: {
            clientId: config.github.clientId,
            clientSecret: maskSecret(config.github.clientSecret),
          },
          frontendUrl: config.frontendUrl,
        },
        updatedAt: doc?.updatedAt?.toISOString(),
      },
    };
  }

  static async setNexaiSetting(input: Partial<NexaiRuntimeConfig>): Promise<{ updatedAt: string }> {
    const currentDoc = await readRuntimeConfigDoc("NEXAI");
    const current = currentDoc ? normalizeStoredNexaiConfig(currentDoc.value) : runtimeConfigCache.nexai;
    const inputGoogle = asObject(input.google);
    const inputGithub = asObject(input.github);

    const nextConfig: NexaiRuntimeConfig = {
      jwtSecret:
        typeof input.jwtSecret === "string" && input.jwtSecret.trim().length > 0
          ? input.jwtSecret.trim().slice(0, 1024)
          : current.jwtSecret,
      jwtExpiresIn: normalizeDuration(input.jwtExpiresIn, current.jwtExpiresIn),
      refreshExpiresIn: normalizeDuration(input.refreshExpiresIn, current.refreshExpiresIn),
      google: {
        clientId: normalizeOptionalString(inputGoogle.clientId, current.google.clientId, 512),
      },
      github: {
        clientId: normalizeOptionalString(inputGithub.clientId, current.github.clientId, 512),
        clientSecret:
          typeof inputGithub.clientSecret === "string" && inputGithub.clientSecret.trim().length > 0
            ? inputGithub.clientSecret.trim().slice(0, 1024)
            : current.github.clientSecret,
      },
      frontendUrl: normalizeUrl(input.frontendUrl, current.frontendUrl),
    };

    const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
      "NEXAI",
      nextConfig as unknown as Record<string, unknown>,
      currentDoc?.updatedAt,
    );

    runtimeConfigCache.nexai = nextConfig;
    loadedKeys.add("NEXAI");
    invalidateHotCache("NEXAI");
    initialized = true;

    return { updatedAt: persistedAt.toISOString() };
  }

  static async deleteNexaiSetting(): Promise<void> {
    await RuntimeConfigModel.deleteOne({ key: "NEXAI" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
    runtimeConfigCache.nexai = cloneRuntimeConfigDefaults(runtimeConfigDefaults).nexai;
    loadedKeys.delete("NEXAI");
    invalidateHotCache("NEXAI");
  }

  static async getTtsSetting(): Promise<{
    setting: {
      config: {
        generationCode: string;
      };
      updatedAt?: string;
    } | null;
  }> {
    const doc = await readRuntimeConfigDoc("TTS");
    const config = doc ? normalizeStoredTtsConfig(doc.value) : runtimeConfigDefaults.tts;
    runtimeConfigCache.tts = config;

    if (!config.generationCode) {
      return { setting: null };
    }

    return {
      setting: {
        config: {
          generationCode:
            config.generationCode.length > 8
              ? `${config.generationCode.slice(0, 2)}***${config.generationCode.slice(-4)}`
              : "***",
        },
        updatedAt: doc?.updatedAt?.toISOString(),
      },
    };
  }

  static async getRawTtsConfig(): Promise<TtsRuntimeConfig> {
    if (isHotCacheFresh("TTS")) return runtimeConfigCache.tts;

    const doc = await readRuntimeConfigDoc("TTS");
    const config = doc ? normalizeStoredTtsConfig(doc.value) : runtimeConfigDefaults.tts;
    runtimeConfigCache.tts = config;
    markHotCacheFresh("TTS");
    return config;
  }

  static async setTtsSetting(input: Partial<TtsRuntimeConfig>): Promise<{ updatedAt: string }> {
    const currentDoc = await readRuntimeConfigDoc("TTS");
    const current = currentDoc ? normalizeStoredTtsConfig(currentDoc.value) : runtimeConfigCache.tts;

    const rawGenerationCode =
      typeof input.generationCode === "string" && input.generationCode.trim().length > 0
        ? input.generationCode
        : current.generationCode;

    // Empty is not allowed on explicit set — admin must provide a high-entropy code.
    const generationCode = assertStrongGenerationCode(rawGenerationCode, "生成码");
    if (!generationCode) {
      throw new Error("生成码不能为空");
    }

    const nextConfig: TtsRuntimeConfig = {
      generationCode,
    };

    const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
      "TTS",
      nextConfig as unknown as Record<string, unknown>,
      currentDoc?.updatedAt,
    );

    runtimeConfigCache.tts = nextConfig;
    loadedKeys.add("TTS");
    invalidateHotCache("TTS");
    initialized = true;

    return { updatedAt: persistedAt.toISOString() };
  }

  static async deleteTtsSetting(): Promise<void> {
    await RuntimeConfigModel.deleteOne({ key: "TTS" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
    runtimeConfigCache.tts = cloneRuntimeConfigDefaults(runtimeConfigDefaults).tts;
    loadedKeys.delete("TTS");
    invalidateHotCache("TTS");
  }

  static async getRawTtsProviderConfig(): Promise<TtsProviderRuntimeConfig> {
    if (isHotCacheFresh("TTS_PROVIDER")) return runtimeConfigCache.ttsProvider;

    const doc = await readRuntimeConfigDoc("TTS_PROVIDER", {
      fallbackOnError: () =>
        loadedKeys.has("TTS_PROVIDER")
          ? { value: runtimeConfigCache.ttsProvider as unknown as Record<string, unknown> }
          : null,
    });
    const config = doc
      ? normalizeStoredTtsProviderConfig(doc.value)
      : cloneRuntimeConfigDefaults(runtimeConfigDefaults).ttsProvider;
    runtimeConfigCache.ttsProvider = config;
    markHotCacheFresh("TTS_PROVIDER");
    return config;
  }

  static async getTtsProviderSetting(): Promise<{
    config: {
      provider: TtsProviderRuntimeConfig["provider"];
      enabledProviders: NonNullable<TtsProviderRuntimeConfig["enabledProviders"]>;
      defaultModel: string;
      fish: {
        baseUrl: string;
        referenceId: string;
        apiKeyConfigured: boolean;
        modelCurl: string;
        defaultVoicesCurl: string;
      };
      edge: {
        baseUrl: string;
        defaultVoice: string;
        voiceSource: "snapshot" | "refreshed";
        voiceCount: number;
        voicesUpdatedAt?: string;
      };
      updatedAt?: string;
    };
  }> {
    const doc = await readRuntimeConfigDoc("TTS_PROVIDER", {
      fallbackOnError: () =>
        loadedKeys.has("TTS_PROVIDER")
          ? { value: runtimeConfigCache.ttsProvider as unknown as Record<string, unknown> }
          : null,
    });
    const config = doc
      ? normalizeStoredTtsProviderConfig(doc.value)
      : cloneRuntimeConfigDefaults(runtimeConfigDefaults).ttsProvider;
    runtimeConfigCache.ttsProvider = config;

    return {
      config: {
        provider: config.provider,
        enabledProviders: resolveEnabledTtsProviders(config),
        defaultModel: config.defaultModel,
        fish: {
          baseUrl: config.fish.baseUrl,
          referenceId: config.fish.referenceId,
          apiKeyConfigured: Boolean(config.fish.apiKey),
          modelCurl: formatFishAudioCatalogCurl(config.fish.catalog?.modelRequest),
          defaultVoicesCurl: formatFishAudioCatalogCurl(config.fish.catalog?.defaultVoicesRequest),
        },
        edge: {
          baseUrl: config.edge.baseUrl,
          defaultVoice: config.edge.defaultVoice,
          voiceSource: config.edge.voices.length ? "refreshed" : "snapshot",
          voiceCount: resolveEdgeVoiceOptions(config.edge.voices).length,
          ...(config.edge.voicesUpdatedAt ? { voicesUpdatedAt: config.edge.voicesUpdatedAt } : {}),
        },
        updatedAt: doc?.updatedAt?.toISOString(),
      },
    };
  }

  static async setTtsProviderSetting(input: unknown): Promise<{ updatedAt: string }> {
    const currentDoc = await readRuntimeConfigDoc("TTS_PROVIDER");
    const current = currentDoc
      ? normalizeStoredTtsProviderConfig(currentDoc.value)
      : runtimeConfigCache.ttsProvider;
    const nextConfig = mergeTtsProviderAdminUpdate(current, input);

    const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
      "TTS_PROVIDER",
      nextConfig as unknown as Record<string, unknown>,
      currentDoc?.updatedAt,
    );

    runtimeConfigCache.ttsProvider = nextConfig;
    loadedKeys.add("TTS_PROVIDER");
    invalidateHotCache("TTS_PROVIDER");
    initialized = true;
    return { updatedAt: persistedAt.toISOString() };
  }

  /** 写入刷新到的微软语音音色清单；管理端的保存路径不会触碰该字段。 */
  static async setEdgeVoiceCatalog(
    catalog: TtsProviderOption[],
  ): Promise<{ count: number; updatedAt: string }> {
    const currentDoc = await readRuntimeConfigDoc("TTS_PROVIDER");
    const current = currentDoc
      ? normalizeStoredTtsProviderConfig(currentDoc.value)
      : cloneRuntimeConfigDefaults(runtimeConfigDefaults).ttsProvider;

    const nextConfig: TtsProviderRuntimeConfig = {
      ...current,
      edge: {
        ...current.edge,
        voices: catalog,
        voicesUpdatedAt: new Date().toISOString(),
      },
    };

    const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
      "TTS_PROVIDER",
      nextConfig as unknown as Record<string, unknown>,
      currentDoc?.updatedAt,
    );

    runtimeConfigCache.ttsProvider = nextConfig;
    loadedKeys.add("TTS_PROVIDER");
    invalidateHotCache("TTS_PROVIDER");
    initialized = true;
    return { count: catalog.length, updatedAt: persistedAt.toISOString() };
  }

  static async getEmailSetting(): Promise<{
    setting: {
      config: Omit<EmailRuntimeConfig, "resendApiKey" | "outemailApiKey" | "outemailCode"> & {
        resendApiKey: string;
        outemailApiKey: string;
        outemailCode: string;
      };
      updatedAt?: string;
    };
  }> {
    const doc = await readRuntimeConfigDoc("EMAIL");
    const config = doc ? normalizeStoredEmailConfig(doc.value) : runtimeConfigDefaults.email;
    runtimeConfigCache.email = config;

    return {
      setting: {
        config: {
          enabled: config.enabled,
          resendDomain: config.resendDomain,
          resendApiKey: maskSecret(config.resendApiKey),
          quotaTotal: config.quotaTotal,
          outemailEnabled: config.outemailEnabled,
          outemailDomain: config.outemailDomain,
          outemailApiKey: maskSecret(config.outemailApiKey),
          outemailCode: maskSecret(config.outemailCode),
          outemailQuotaTotal: config.outemailQuotaTotal,
        },
        updatedAt: doc?.updatedAt?.toISOString(),
      },
    };
  }

  static async setEmailSetting(input: Partial<EmailRuntimeConfig>): Promise<{ updatedAt: string }> {
    const currentDoc = await readRuntimeConfigDoc("EMAIL");
    const current = currentDoc ? normalizeStoredEmailConfig(currentDoc.value) : runtimeConfigCache.email;

    const nextConfig: EmailRuntimeConfig = {
      enabled: normalizeBoolean(input.enabled, current.enabled),
      resendDomain: normalizeDomain(input.resendDomain, current.resendDomain),
      resendApiKey: preserveMaskedEmailSecret(input.resendApiKey, current.resendApiKey, 2048),
      quotaTotal: normalizeInteger(input.quotaTotal, current.quotaTotal, 1, 1_000_000),
      outemailEnabled: normalizeBoolean(input.outemailEnabled, current.outemailEnabled),
      outemailDomain: normalizeDomain(input.outemailDomain, current.outemailDomain),
      outemailApiKey: preserveMaskedEmailSecret(input.outemailApiKey, current.outemailApiKey, 2048),
      outemailCode: preserveMaskedEmailSecret(input.outemailCode, current.outemailCode, 256),
      outemailQuotaTotal: normalizeInteger(input.outemailQuotaTotal, current.outemailQuotaTotal, 1, 1_000_000),
    };

    if (nextConfig.enabled) {
      if (!nextConfig.resendDomain || !DOMAIN_PATTERN.test(nextConfig.resendDomain)) {
        throw new Error("主邮件发信域名格式不正确");
      }
      if (!RESEND_API_KEY_PATTERN.test(nextConfig.resendApiKey)) {
        throw new Error("主邮件 API Key 必须以 re_ 开头且长度有效");
      }
    }

    if (nextConfig.outemailEnabled) {
      if (!nextConfig.outemailDomain || !DOMAIN_PATTERN.test(nextConfig.outemailDomain)) {
        throw new Error("对外邮件发信域名格式不正确");
      }
      if (!RESEND_API_KEY_PATTERN.test(nextConfig.outemailApiKey)) {
        throw new Error("对外邮件 API Key 必须以 re_ 开头且长度有效");
      }
    }

    const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
      "EMAIL",
      nextConfig as unknown as Record<string, unknown>,
      currentDoc?.updatedAt,
    );

    runtimeConfigCache.email = nextConfig;
    loadedKeys.add("EMAIL");
    invalidateHotCache("EMAIL");
    initialized = true;

    return { updatedAt: persistedAt.toISOString() };
  }

  static async deleteEmailSetting(): Promise<void> {
    await RuntimeConfigModel.deleteOne({ key: "EMAIL" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
    runtimeConfigCache.email = cloneRuntimeConfigDefaults(runtimeConfigDefaults).email;
    loadedKeys.delete("EMAIL");
    invalidateHotCache("EMAIL");
  }

  static async getAdminSecuritySetting(): Promise<{
    setting: {
      config: Omit<AdminSecurityRuntimeConfig, "operationPassword" | "serverStatusPassword" | "publicShortUrlPassword"> & {
        operationPassword: string;
        serverStatusPassword: string;
        publicShortUrlPassword: string;
      };
      updatedAt?: string;
    };
  }> {
    const doc = await readRuntimeConfigDoc("ADMIN_SECURITY");
    const config = doc ? normalizeStoredAdminSecurityConfig(doc.value) : runtimeConfigDefaults.adminSecurity;
    runtimeConfigCache.adminSecurity = config;

    // 已哈希化时明文为空，这里给一个固定掩码而不是空串：空串会被 UI 当成「未配置」。
    const display = (plain: string, hash?: string): string =>
      plain ? maskSecret(plain) : hash ? "********" : "";

    return {
      setting: {
        config: {
          operationPassword: display(config.operationPassword, config.operationPasswordHash),
          serverStatusPassword: display(config.serverStatusPassword, config.serverStatusPasswordHash),
          publicShortUrlEnabled: config.publicShortUrlEnabled,
          publicShortUrlPassword: display(config.publicShortUrlPassword, config.publicShortUrlPasswordHash),
        },
        updatedAt: doc?.updatedAt?.toISOString(),
      },
    };
  }

  /**
   * 该字段是否已配置（哈希或明文任一非空）。
   *
   * 存在的意义：口令改存 bcrypt 后，「已配置」不再等于「读到的明文非空」，
   * 调用方（公共短链 503 判据、配置体检提示）需要准确的「配了没」而不是值本身。
   */
  static async hasAdminSecurityPassword(
    field: "operationPassword" | "serverStatusPassword" | "publicShortUrlPassword",
  ): Promise<boolean> {
    const stored = await readRuntimeConfigDoc("ADMIN_SECURITY");
    const config = stored
      ? normalizeStoredAdminSecurityConfig(stored.value)
      : runtimeConfigCache.adminSecurity;

    if (field === "operationPassword") {
      return Boolean(config.operationPassword || config.operationPasswordHash);
    }
    if (field === "serverStatusPassword") {
      return Boolean(config.serverStatusPassword || config.serverStatusPasswordHash);
    }
    return Boolean(config.publicShortUrlPassword || config.publicShortUrlPasswordHash);
  }

  /**
   * 校验后台保存的管理员口令（bcrypt）或环境变量默认明文。
   *
   * 顺序：先比哈希（本轮新写入的形态），再退到明文（环境变量默认值 / 旧版遗留行），
   * 两者都不命中才判否 —— 这样升级过程不需要任何数据迁移。
   */
  static async verifyAdminSecurityPassword(
    field: "operationPassword" | "serverStatusPassword" | "publicShortUrlPassword",
    candidate: unknown,
  ): Promise<boolean> {
    if (typeof candidate !== "string" || !candidate) return false;

    const stored = await readRuntimeConfigDoc("ADMIN_SECURITY");
    const config = stored
      ? normalizeStoredAdminSecurityConfig(stored.value)
      : runtimeConfigCache.adminSecurity;

    const hashField =
      field === "operationPassword"
        ? config.operationPasswordHash
        : field === "serverStatusPassword"
          ? config.serverStatusPasswordHash
          : config.publicShortUrlPasswordHash;

    if (hashField) {
      try {
        if (await bcrypt.compare(candidate, hashField)) return true;
      } catch (error) {
        logger.warn("[RuntimeConfig] 管理员口令哈希比对失败", { field, error });
      }
    }

    const plainField =
      field === "operationPassword"
        ? config.operationPassword
        : field === "serverStatusPassword"
          ? config.serverStatusPassword
          : config.publicShortUrlPassword;

    return Boolean(plainField) && timingSafeStringEqual(candidate, plainField);
  }

  static async setAdminSecuritySetting(input: Partial<AdminSecurityRuntimeConfig>): Promise<{ updatedAt: string }> {
    const currentDoc = await readRuntimeConfigDoc("ADMIN_SECURITY");
    const current = currentDoc
      ? normalizeStoredAdminSecurityConfig(currentDoc.value)
      : runtimeConfigCache.adminSecurity;

    // R3-06：后台写入的口令一律落 bcrypt 哈希；明文位清空。留空 = 保留已存值。
    const resolveSecret = async (
      incoming: unknown,
      currentPlain: string,
      currentHash: string | undefined,
    ): Promise<{ plain: string; hash: string }> => {
      if (typeof incoming === "string" && incoming.trim().length > 0) {
        const value = incoming.trim().slice(0, 1024);
        return { plain: "", hash: await bcrypt.hash(value, BCRYPT_SALT_ROUNDS) };
      }
      return { plain: currentPlain, hash: currentHash ?? "" };
    };

    const operationSecret = await resolveSecret(
      input.operationPassword,
      current.operationPassword,
      current.operationPasswordHash,
    );
    const serverStatusSecret = await resolveSecret(
      input.serverStatusPassword,
      current.serverStatusPassword,
      current.serverStatusPasswordHash,
    );
    const publicShortUrlSecret = await resolveSecret(
      input.publicShortUrlPassword,
      current.publicShortUrlPassword,
      current.publicShortUrlPasswordHash,
    );

    const nextConfig: AdminSecurityRuntimeConfig = {
      operationPassword: operationSecret.plain,
      operationPasswordHash: operationSecret.hash,
      serverStatusPassword: serverStatusSecret.plain,
      serverStatusPasswordHash: serverStatusSecret.hash,
      publicShortUrlEnabled: normalizeBoolean(input.publicShortUrlEnabled, current.publicShortUrlEnabled),
      publicShortUrlPassword: publicShortUrlSecret.plain,
      publicShortUrlPasswordHash: publicShortUrlSecret.hash,
    };

    // 「已配置」的判据要同时看哈希与明文，否则把口令改存哈希后会被误判为空。
    if (!nextConfig.operationPassword && !nextConfig.operationPasswordHash) {
      throw new Error("管理员操作密码不能为空");
    }
    if (!nextConfig.serverStatusPassword && !nextConfig.serverStatusPasswordHash) {
      throw new Error("服务器状态密码不能为空");
    }
    if (nextConfig.publicShortUrlEnabled && !nextConfig.publicShortUrlPassword && !nextConfig.publicShortUrlPasswordHash) {
      throw new Error("启用公共短链创建前需要配置服务密码");
    }

    const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
      "ADMIN_SECURITY",
      nextConfig as unknown as Record<string, unknown>,
      currentDoc?.updatedAt,
    );

    runtimeConfigCache.adminSecurity = nextConfig;
    loadedKeys.add("ADMIN_SECURITY");
    invalidateHotCache("ADMIN_SECURITY");
    initialized = true;

    return { updatedAt: persistedAt.toISOString() };
  }

  static async deleteAdminSecuritySetting(): Promise<void> {
    await RuntimeConfigModel.deleteOne({ key: "ADMIN_SECURITY" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
    runtimeConfigCache.adminSecurity = cloneRuntimeConfigDefaults(runtimeConfigDefaults).adminSecurity;
    loadedKeys.delete("ADMIN_SECURITY");
    invalidateHotCache("ADMIN_SECURITY");
  }

  /**
   * Project Lumen server-side config (the LUMEN_* environment variables). The
   * stored doc overrides the env-seeded defaults; lumenConfig in
   * src/config/lumen.ts is hot-refreshed so the running process picks it up.
   */
  static async getLumenSetting(): Promise<{
    setting: {
      config: {
        enabled: boolean;
        adminUsername: string;
        adminPassword: string;
        hasAdminPassword: boolean;
        adminAutomationToken: string;
        hasAdminAutomationToken: boolean;
        requestSigningSecret: string;
        hasRequestSigningSecret: boolean;
        requireRequestSigning: boolean;
        acceptUnverifiedPurchases: boolean;
        outemailApiKey: string;
        hasOutemailApiKey: boolean;
        outemailApiUrl: string;
        appVersion: string;
        sessionTtlDays: number;
        loginCodeTtlSeconds: number;
        adminSessionTtlSeconds: number;
        adminRefreshTtlSeconds: number;
        accessTokenTtlSeconds: number;
        refreshTokenTtlSeconds: number;
        devLoginCodeConfigured: boolean;
        requestTimestampSkewSeconds: number;
        allowPublicReleaseCheck: boolean;
        outemailFrom: string;
        outemailDisplayName: string;
        outemailDomain: string;
        outemailTimeoutSeconds: number;
        outemailBaseUrl: string;
      };
      updatedAt?: string;
    };
  }> {
    const doc = await readRuntimeConfigDoc("LUMEN");
    const config = doc
      ? normalizeStoredLumenConfig(doc.value, runtimeConfigCache.lumen)
      : cloneRuntimeConfigDefaults(runtimeConfigCache).lumen;
    runtimeConfigCache.lumen = config;
    refreshLumenConfig(config);

    return {
      setting: {
        config: {
          enabled: config.enabled,
          adminUsername: config.adminUsername,
          adminPassword: maskSecret(config.adminPassword),
          hasAdminPassword: config.adminPassword.length > 0,
          adminAutomationToken: maskSecret(config.adminAutomationToken),
          hasAdminAutomationToken: config.adminAutomationToken.length > 0,
          requestSigningSecret: maskSecret(config.requestSigningSecret),
          hasRequestSigningSecret: config.requestSigningSecret.length > 0,
          requireRequestSigning: config.requireRequestSigning,
          acceptUnverifiedPurchases: config.acceptUnverifiedPurchases,
          outemailApiKey: maskSecret(config.outemailApiKey),
          hasOutemailApiKey: config.outemailApiKey.length > 0,
          outemailApiUrl: config.outemailApiUrl,
          appVersion: config.appVersion,
          sessionTtlDays: config.sessionTtlDays,
          loginCodeTtlSeconds: config.loginCodeTtlSeconds,
          adminSessionTtlSeconds: config.adminSessionTtlSeconds,
          adminRefreshTtlSeconds: config.adminRefreshTtlSeconds,
          accessTokenTtlSeconds: config.accessTokenTtlSeconds,
          refreshTokenTtlSeconds: config.refreshTokenTtlSeconds,
          devLoginCodeConfigured: config.devLoginCode.length > 0,
          requestTimestampSkewSeconds: config.requestTimestampSkewSeconds,
          allowPublicReleaseCheck: config.allowPublicReleaseCheck,
          outemailFrom: config.outemailFrom,
          outemailDisplayName: config.outemailDisplayName,
          outemailDomain: config.outemailDomain,
          outemailTimeoutSeconds: config.outemailTimeoutSeconds,
          outemailBaseUrl: config.outemailBaseUrl,
        },
        updatedAt: doc?.updatedAt?.toISOString(),
      },
    };
  }

  static async setLumenSetting(input: unknown): Promise<{ updatedAt: string }> {
    const obj = asObject(input);
    const currentDoc = await readRuntimeConfigDoc("LUMEN");
    const current = currentDoc
      ? normalizeStoredLumenConfig(currentDoc.value, runtimeConfigCache.lumen)
      : cloneRuntimeConfigDefaults(runtimeConfigCache).lumen;

    const enabled = hasOwnKey(obj, "enabled")
      ? normalizeBoolean(obj.enabled, current.enabled)
      : current.enabled;

    const updateSecret = (key: string, currentValue: string, minLen: number, label: string): string => {
      if (!hasOwnKey(obj, key)) return currentValue;
      if (typeof obj[key] !== "string") throw new Error(`${label} 必须是字符串`);
      const value = obj[key].trim();
      if (!value) return currentValue;
      if (value.length < minLen) throw new Error(`${label} 至少需要 ${minLen} 个字符`);
      return value.slice(0, 1024);
    };

    const adminPassword = updateSecret("adminPassword", current.adminPassword, 12, "LUMEN_ADMIN_PASSWORD");
    const requestSigningSecret = updateSecret(
      "requestSigningSecret",
      current.requestSigningSecret,
      32,
      "LUMEN_REQUEST_SIGNING_SECRET",
    );
    const adminAutomationToken = updateSecret(
      "adminAutomationToken",
      current.adminAutomationToken,
      12,
      "LUMEN_ADMIN_AUTOMATION_TOKEN",
    );
    const outemailApiKey = updateSecret("outemailApiKey", current.outemailApiKey, 1, "LUMEN_OUTEMAIL_API_KEY");

    let devLoginCode = current.devLoginCode;
    if (hasOwnKey(obj, "devLoginCode")) {
      if (typeof obj.devLoginCode !== "string") throw new Error("LUMEN_DEV_LOGIN_CODE 必须是字符串");
      const value = obj.devLoginCode.trim();
      if (value) {
        if (process.env.NODE_ENV === "production") {
          throw new Error("LUMEN_DEV_LOGIN_CODE 不允许在生产环境配置");
        }
        devLoginCode = value.slice(0, 256);
      } else {
        devLoginCode = "";
      }
    }

    const nextConfig: LumenRuntimeConfig = {
      enabled,
      adminUsername: hasOwnKey(obj, "adminUsername")
        ? normalizeOptionalString(obj.adminUsername, current.adminUsername, 256)
        : current.adminUsername,
      adminPassword,
      adminAutomationToken,
      requestSigningSecret,
      requireRequestSigning: hasOwnKey(obj, "requireRequestSigning")
        ? normalizeBoolean(obj.requireRequestSigning, current.requireRequestSigning)
        : current.requireRequestSigning,
      acceptUnverifiedPurchases: hasOwnKey(obj, "acceptUnverifiedPurchases")
        ? normalizeBoolean(obj.acceptUnverifiedPurchases, current.acceptUnverifiedPurchases)
        : current.acceptUnverifiedPurchases,
      outemailApiKey,
      outemailApiUrl: hasOwnKey(obj, "outemailApiUrl")
        ? normalizeUrl(obj.outemailApiUrl, current.outemailApiUrl)
        : current.outemailApiUrl,
      appVersion: hasOwnKey(obj, "appVersion")
        ? normalizeString(obj.appVersion, current.appVersion, 64)
        : current.appVersion,
      sessionTtlDays: hasOwnKey(obj, "sessionTtlDays")
        ? normalizeInteger(obj.sessionTtlDays, current.sessionTtlDays, 1, 3650)
        : current.sessionTtlDays,
      loginCodeTtlSeconds: hasOwnKey(obj, "loginCodeTtlSeconds")
        ? normalizeInteger(obj.loginCodeTtlSeconds, current.loginCodeTtlSeconds, 30, 86400)
        : current.loginCodeTtlSeconds,
      adminSessionTtlSeconds: hasOwnKey(obj, "adminSessionTtlSeconds")
        ? normalizeInteger(obj.adminSessionTtlSeconds, current.adminSessionTtlSeconds, 60, 86400)
        : current.adminSessionTtlSeconds,
      adminRefreshTtlSeconds: hasOwnKey(obj, "adminRefreshTtlSeconds")
        ? normalizeInteger(obj.adminRefreshTtlSeconds, current.adminRefreshTtlSeconds, 60, 31536000)
        : current.adminRefreshTtlSeconds,
      accessTokenTtlSeconds: hasOwnKey(obj, "accessTokenTtlSeconds")
        ? normalizeInteger(obj.accessTokenTtlSeconds, current.accessTokenTtlSeconds, 60, 7200)
        : current.accessTokenTtlSeconds,
      refreshTokenTtlSeconds: hasOwnKey(obj, "refreshTokenTtlSeconds")
        ? normalizeInteger(obj.refreshTokenTtlSeconds, current.refreshTokenTtlSeconds, 60, 2592000)
        : current.refreshTokenTtlSeconds,
      devLoginCode,
      requestTimestampSkewSeconds: hasOwnKey(obj, "requestTimestampSkewSeconds")
        ? normalizeInteger(obj.requestTimestampSkewSeconds, current.requestTimestampSkewSeconds, 1, 300)
        : current.requestTimestampSkewSeconds,
      allowPublicReleaseCheck: hasOwnKey(obj, "allowPublicReleaseCheck")
        ? normalizeBoolean(obj.allowPublicReleaseCheck, current.allowPublicReleaseCheck)
        : current.allowPublicReleaseCheck,
      outemailFrom: hasOwnKey(obj, "outemailFrom")
        ? normalizeOptionalString(obj.outemailFrom, current.outemailFrom, 256)
        : current.outemailFrom,
      outemailDisplayName: hasOwnKey(obj, "outemailDisplayName")
        ? normalizeOptionalString(obj.outemailDisplayName, current.outemailDisplayName, 256)
        : current.outemailDisplayName,
      outemailDomain: hasOwnKey(obj, "outemailDomain")
        ? normalizeOptionalString(obj.outemailDomain, current.outemailDomain, 253)
        : current.outemailDomain,
      outemailTimeoutSeconds: hasOwnKey(obj, "outemailTimeoutSeconds")
        ? normalizeInteger(obj.outemailTimeoutSeconds, current.outemailTimeoutSeconds, 1, 120)
        : current.outemailTimeoutSeconds,
      outemailBaseUrl: hasOwnKey(obj, "outemailBaseUrl")
        ? normalizeUrl(obj.outemailBaseUrl, current.outemailBaseUrl)
        : current.outemailBaseUrl,
    };

    if (nextConfig.enabled) {
      if (nextConfig.adminPassword.length < 12) {
        throw new Error("启用 Lumen 前需配置强 LUMEN_ADMIN_PASSWORD（>=12 字符）");
      }
      if (nextConfig.requestSigningSecret.length < 32) {
        throw new Error("启用 Lumen 前需配置 LUMEN_REQUEST_SIGNING_SECRET（>=32 字符）");
      }
      if (!nextConfig.outemailApiKey) {
        throw new Error("启用 Lumen 前需配置 LUMEN_OUTEMAIL_API_KEY");
      }
    }

    const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
      "LUMEN",
      nextConfig as unknown as Record<string, unknown>,
      currentDoc?.updatedAt,
    );

    runtimeConfigCache.lumen = nextConfig;
    refreshLumenConfig(nextConfig);
    loadedKeys.add("LUMEN");
    invalidateHotCache("LUMEN");
    initialized = true;

    return { updatedAt: persistedAt.toISOString() };
  }

  static async deleteLumenSetting(): Promise<void> {
    await RuntimeConfigModel.deleteOne({ key: "LUMEN" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
    const defaults = cloneRuntimeConfigDefaults(runtimeConfigDefaults).lumen;
    runtimeConfigCache.lumen = defaults;
    refreshLumenConfig(defaults);
    loadedKeys.delete("LUMEN");
    invalidateHotCache("LUMEN");
  }
}

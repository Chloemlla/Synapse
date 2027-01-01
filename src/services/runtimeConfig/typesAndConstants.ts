import type { RuntimeConfigDefaults } from "../../config/runtimeConfigDefaults";
import type { RuntimeConfigKey } from "../../models/runtimeConfigModel";

export const FALLBACK_BASE_URL = "https://chloemlla.com";
export const FALLBACK_FRONTEND_URL = "https://chloemlla.com";
export const DURATION_PATTERN = /^\d+[smhd]$/i;
export const RESEND_API_KEY_PATTERN = /^re_\w{8,}/;
export const DOMAIN_PATTERN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
export const TRUSTED_DEEPLX_BASE_URL = "https://api.deeplx.org";

export const HOT_CONFIG_CACHE_TTL_MS = 10_000;
// G5-03: 安全相关 key（各 signing 类密钥、adminSecurity）用更短的 TTL，尽量每次读库。
export const SECURITY_CONFIG_CACHE_TTL_MS = 1_000;
export const SECURITY_CONFIG_KEYS = new Set<RuntimeConfigKey>([
  "NEXAI_SIGNING",
  "CDICT_SIGNING",
  "QQ_GUARD_SIGNING",
  "ADMIN_SECURITY",
  "CAP_ACCOUNT_PROTECTION",
]);

export const SIGNING_MODES = ["off", "soft", "enforce"] as const;
export type SigningMode = (typeof SIGNING_MODES)[number];

export const DEVICE_INTEGRITY_LEVELS = [
  "MEETS_BASIC_INTEGRITY",
  "MEETS_DEVICE_INTEGRITY",
  "MEETS_STRONG_INTEGRITY",
] as const;

export const INTEGRITY_MODES = ["off", "observe", "enforce"] as const;
export const ROTATION_RISK_GEO_SCOPES = ["country", "region"] as const;
export const ACCOUNT_RISK_AUTO_CAPS = ["watch", "restricted"] as const;
export const ACCOUNT_RISK_STEP_UP_MODES = ["sensitive", "all-writes", "all"] as const;
export const REGION_POLICY_MODES = ["off", "challenge", "block"] as const;

// G5-02: DB 键名（大写）→ 运行时缓存属性（camelCase）。与 applyCacheForKey 的 case 一一对应；
// 直接用 `runtimeConfigCache[key]` 索引会因键名大小写不同返回 undefined（且 TS2551）。
// Partial 是因为 RuntimeConfigKey 里的 CDICT_DONATION 没有对应缓存属性（applyCacheForKey 也走 default 告警）。
export const RUNTIME_CONFIG_KEY_TO_PROP: Partial<Record<RuntimeConfigKey, keyof RuntimeConfigDefaults>> = {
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
  CAP_ACCOUNT_PROTECTION: "capAccountProtection",
};

// G5-37: $in 列表与 applyCacheForKey 的 case 保持同一份常量，避免两处漂移。
export const RUNTIME_CONFIG_KEYS: readonly RuntimeConfigKey[] = [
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
  "CAP_ACCOUNT_PROTECTION",
];

export function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

export function hasOwnKey(value: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

export function normalizeString(value: unknown, fallback: string, maxLength = 2048): string {
  if (typeof value !== "string") return fallback;
  return value.trim().slice(0, maxLength);
}

export function normalizeOptionalString(value: unknown, fallback: string, maxLength = 2048): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, maxLength) : "";
}

export function normalizeUrl(value: unknown, fallback: string): string {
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

export function normalizeDomain(value: unknown, fallback: string): string {
  const candidate = normalizeOptionalString(value, fallback, 253).toLowerCase();
  if (!candidate) return fallback;
  return DOMAIN_PATTERN.test(candidate) ? candidate : fallback;
}

export function normalizeDuration(value: unknown, fallback: string): string {
  const candidate = normalizeString(value, fallback, 32);
  return DURATION_PATTERN.test(candidate) ? candidate : fallback;
}

export function normalizeInteger(value: unknown, fallback: number, min: number, max: number): number {
  const candidate = Number(value);
  if (!Number.isFinite(candidate)) return fallback;
  return Math.min(max, Math.max(min, Math.round(candidate)));
}

export function normalizeBoolean(value: unknown, fallback: boolean): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["true", "1", "yes", "on"].includes(normalized)) return true;
    if (["false", "0", "no", "off"].includes(normalized)) return false;
  }
  return fallback;
}

export function normalizeStringArray(value: unknown, fallback: string[]): string[] {
  const source = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[\r\n,]+/) : fallback;

  const normalized = source.map((item) => (typeof item === "string" ? item.trim() : "")).filter(Boolean);

  return Array.from(new Set(normalized));
}

export function maskSecret(value: string): string {
  if (!value) return "";
  if (value.length <= 6) return "*".repeat(value.length);
  return `${value.slice(0, 2)}***${value.slice(-4)}`;
}

// Older settings pages submit the masked GET value along with unrelated edits.
// A display placeholder must never replace the credential used to send mail.
export function preserveMaskedEmailSecret(input: unknown, current: string, maxLength: number): string {
  if (typeof input !== "string" || !input.trim()) return current;
  const candidate = input.trim();
  if (candidate === maskSecret(current) || /^\*+$/.test(candidate) || /^.{2}\*{3}.{4}$/.test(candidate)) {
    return current;
  }
  return candidate.slice(0, maxLength);
}

export function buildDeepLXTranslateUrl(baseUrl: string, apiKey: string): string {
  const normalizedBaseUrl = baseUrl.replace(/\/+$/, "");
  const keySegment = apiKey.trim() || "<api-key>";
  return `${normalizedBaseUrl}/${keySegment}/translate`;
}

export function normalizeDeepLXBaseUrl(value: unknown, fallback: string): string {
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

export function normalizeSha256FingerprintList(value: unknown, fallback: string[]): string[] {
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

export function normalizeSigningMode(value: unknown, fallback: SigningMode): SigningMode {
  const candidate = typeof value === "string" ? value.trim().toLowerCase() : "";
  return (SIGNING_MODES as readonly string[]).includes(candidate)
    ? (candidate as SigningMode)
    : fallback;
}

/** 国家码归一化：只保留 2～3 位字母并大写（ISO 3166-1 alpha-2/3）。 */
export function normalizeCountryList(value: unknown): string[] {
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

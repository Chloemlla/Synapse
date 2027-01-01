import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { config } from "../../config/config";
import type {
  EcoEnchantsLicenseStatus,
  IEcoEnchantsActivation,
  IEcoEnchantsLicense,
  IEcoEnchantsReleaseBuild,
} from "../../models/ecoEnchantsModel";
import { uuidv4 } from "../../utils/uuid";

export const ECO_ENCHANTS_PRODUCT_ID = "ecoenchants";

export type EcoEnchantsRuntimeStatus =
  | EcoEnchantsLicenseStatus
  | "activation_limit_exceeded"
  | "invalid"
  | "tampered"
  | "server_error";

export interface EcoEnchantsRequestContext {
  requestId: string;
  ip?: string;
  userAgent?: string;
  method?: string;
  path?: string;
  actorId?: string;
  actorType?: "customer" | "admin" | "license" | "webhook" | "system";
}

export interface LicenseVerifyRequest {
  productId: string;
  licenseKey: string;
  installationId: string;
  server?: {
    platform?: string;
    platformVersion?: string;
    minecraftVersion?: string;
    onlineMode?: boolean;
    javaVersion?: string;
    name?: string;
  };
  plugin?: {
    version?: string;
    channel?: string;
    buildFingerprint?: string;
  };
}

export interface LicenseActivateRequest {
  productId: string;
  licenseKey: string;
  installationId: string;
  instanceName?: string;
}

export interface LicenseDeactivateRequest {
  productId: string;
  licenseKey: string;
  installationId: string;
  reason?: string;
}

export interface RuntimeTelemetryEventsRequest {
  productId: string;
  installationId: string;
  activationId?: string;
  plugin?: Record<string, unknown>;
  server?: Record<string, unknown>;
  batch?: Record<string, unknown>;
  events?: unknown[];
}

export interface RuntimeTelemetryHeaders {
  authorization?: string;
  idempotencyKey?: string;
  productId?: string;
  installationId?: string;
  pluginVersion?: string;
}

export interface EcoEnchantsRuntimeActivationTokenPayload {
  productId: string;
  licenseId: string;
  activationId: string;
  installationIdHash: string;
  scope: "runtime.telemetry";
}

export interface IdempotentResponse<T extends Record<string, unknown>> {
  statusCode: number;
  body: T;
  replayed: boolean;
}

export interface ServiceResponse<T extends Record<string, unknown>> {
  statusCode: number;
  body: T;
}

export class EcoEnchantsServiceError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly retryAfterSeconds: number | null;

  constructor(statusCode: number, code: string, message: string, retryAfterSeconds: number | null = null) {
    super(message);
    this.name = "EcoEnchantsServiceError";
    this.statusCode = statusCode;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function serviceError(
  statusCode: number,
  code: string,
  message: string,
  retryAfterSeconds: number | null = null,
): EcoEnchantsServiceError {
  return new EcoEnchantsServiceError(statusCode, code, message, retryAfterSeconds);
}

export function getLicensePepper(): string {
  const envSecret =
    process.env.ECOENCHANTS_LICENSE_PEPPER ||
    process.env.LICENSE_KEY_PEPPER;
  if (envSecret) {
    return envSecret;
  }
  // G7-57: the license pepper must never silently share the main-site JWT
  // secret — rotating JWT_SECRET would invalidate every stored
  // installationIdHash. Outside production we allow the dev fallback.
  if (process.env.NODE_ENV !== "production" && config.jwtSecret) {
    return config.jwtSecret;
  }
  throw new Error(
    "[EcoEnchants] Missing required license pepper. Set ECOENCHANTS_LICENSE_PEPPER or LICENSE_KEY_PEPPER (production requires an explicit, non-rotatable value).",
  );
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }

  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entryValue]) => entryValue !== undefined)
    .sort(([left], [right]) => left.localeCompare(right));
  return `{${entries.map(([key, entryValue]) => `${JSON.stringify(key)}:${stableStringify(entryValue)}`).join(",")}}`;
}

export function hmacHex(value: string): string {
  return crypto.createHmac("sha256", getLicensePepper()).update(value).digest("hex");
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function normalizeLicenseKey(value: string): string {
  return value.trim().toUpperCase();
}

export function normalizeInstallationId(value: string): string {
  return value.trim();
}

export function normalizeProductId(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function keyLast4(licenseKey: string): string {
  const compact = licenseKey.replace(/[^a-zA-Z0-9]/g, "");
  return compact.slice(-4).toUpperCase();
}

export function maskLicenseKey(last4: string): string {
  return `****-****-****-${last4}`;
}

export function hashLicenseKey(licenseKey: string): string {
  return hmacHex(`license:${normalizeLicenseKey(licenseKey)}`);
}

export function hashInstallationId(installationId: string): string {
  return hmacHex(`installation:${normalizeInstallationId(installationId)}`);
}

export function getRuntimeActivationTokenSecret(): string {
  const envSecret = process.env.ECOENCHANTS_ACTIVATION_TOKEN_SECRET || process.env.ECOENCHANTS_RUNTIME_TOKEN_SECRET;
  if (envSecret) return envSecret;
  // G7-57: runtime activation tokens must not share the main-site JWT secret in
  // production; dev fallback only outside production.
  if (process.env.NODE_ENV !== "production" && config.jwtSecret) return config.jwtSecret;
  throw new Error(
    "[EcoEnchants] Missing ECOENCHANTS_ACTIVATION_TOKEN_SECRET / ECOENCHANTS_RUNTIME_TOKEN_SECRET (must be distinct from the main-site JWT secret).",
  );
}

export function getRuntimeActivationTokenTtlSeconds(): number {
  const parsed = Number(process.env.ECOENCHANTS_ACTIVATION_TOKEN_TTL_SECONDS || 24 * 60 * 60);
  if (!Number.isFinite(parsed) || parsed <= 0) return 24 * 60 * 60;
  return Math.min(Math.max(Math.floor(parsed), 5 * 60), 30 * 24 * 60 * 60);
}

export function createEcoEnchantsRuntimeActivationSession(params: {
  productId: string;
  licenseId: string;
  activationId: string;
  installationId: string;
}): { token: string; expiresAt: Date } {
  const expiresInSeconds = getRuntimeActivationTokenTtlSeconds();
  const installationIdHash = hashInstallationId(params.installationId);
  const expiresAt = new Date(Date.now() + expiresInSeconds * 1000);
  const token = jwt.sign(
    {
      productId: params.productId,
      licenseId: params.licenseId,
      activationId: params.activationId,
      installationIdHash,
      scope: "runtime.telemetry",
    },
    getRuntimeActivationTokenSecret(),
    {
      expiresIn: expiresInSeconds,
      jwtid: `rtel_${uuidv4()}`,
      subject: params.activationId,
    },
  );

  return { token, expiresAt };
}

export function verifyEcoEnchantsRuntimeActivationToken(token: string): EcoEnchantsRuntimeActivationTokenPayload {
  const decoded = jwt.verify(token, getRuntimeActivationTokenSecret(), { algorithms: ["HS256"] }) as Partial<EcoEnchantsRuntimeActivationTokenPayload>;
  if (
    decoded.scope !== "runtime.telemetry" ||
    typeof decoded.productId !== "string" ||
    typeof decoded.licenseId !== "string" ||
    typeof decoded.activationId !== "string" ||
    typeof decoded.installationIdHash !== "string"
  ) {
    throw new Error("Invalid EcoEnchants runtime activation token.");
  }

  return decoded as EcoEnchantsRuntimeActivationTokenPayload;
}

export function generateLicenseKey(): string {
  const raw = crypto.randomBytes(6).toString("hex").toUpperCase();
  return `ECOE-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

export function normalizeSha256(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase().replace(/^sha256:/, "");
  if (!/^[a-f0-9]{64}$/.test(normalized)) return null;
  return normalized;
}

export function normalizeChannel(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) return "stable";
  return value.trim().toLowerCase();
}

export function cleanString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value.trim() : fallback;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) && !Buffer.isBuffer(value));
}

export function parseOptionalDate(value: unknown): Date | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) {
    throw serviceError(400, "invalid_date", "Date value is invalid.");
  }
  return date;
}

export function ensureProductId(productId: unknown): string {
  const normalized = normalizeProductId(productId);
  if (!normalized || normalized !== ECO_ENCHANTS_PRODUCT_ID) {
    throw serviceError(400, "invalid_product_id", "Product ID is invalid.");
  }
  return normalized;
}

export function ensureRequiredText(value: unknown, field: string, maxLength = 256): string {
  if (typeof value !== "string") {
    throw serviceError(400, "invalid_request", `${field} is required.`);
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) {
    throw serviceError(400, "invalid_request", `${field} is invalid.`);
  }
  return trimmed;
}

export function toIsoOrNull(date: Date | string | undefined | null): string | null {
  if (!date) return null;
  const parsed = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

export function isDuplicateKeyError(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as any).code === 11000);
}

export function getMaxTelemetryBatchSize(): number {
  const parsed = Number(process.env.ECOENCHANTS_TELEMETRY_MAX_BATCH_SIZE || 500);
  if (!Number.isFinite(parsed) || parsed < 100) return 500;
  return Math.min(Math.floor(parsed), 5000);
}

export function parseTelemetryTimestamp(value: unknown): Date | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export const TELEMETRY_SENSITIVE_MARKERS = [
  "raw-network",
  "rawnetwork",
  "raw_ip",
  "rawip",
  "raw-text",
  "rawtext",
  "captureraw",
];

function containsTelemetrySensitiveMarker(text: string): boolean {
  const lowered = text.toLowerCase();
  return TELEMETRY_SENSITIVE_MARKERS.some((marker) => lowered.includes(marker));
}

// 遍历键名与字符串值即可判定，避免为每条事件（单批最多 5000 条）序列化整个 payload。
export function hasTelemetrySensitiveMarker(value: unknown): boolean {
  if (typeof value === "string") return containsTelemetrySensitiveMarker(value);
  if (Array.isArray(value)) return value.some((item) => hasTelemetrySensitiveMarker(item));
  if (value === null || typeof value !== "object") return false;
  for (const [key, entryValue] of Object.entries(value as Record<string, unknown>)) {
    // 键名先判：值为 undefined 时键本身仍然是敏感标记的载体，不能连带跳过。
    if (containsTelemetrySensitiveMarker(key)) return true;
    if (entryValue === undefined) continue;
    if (hasTelemetrySensitiveMarker(entryValue)) return true;
  }
  return false;
}

export function getTelemetrySensitiveRetentionUntil(payload: Record<string, unknown>): Date | undefined {
  if (!hasTelemetrySensitiveMarker(payload)) return undefined;
  return new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
}

export function getBearerToken(authorization: unknown): string {
  const header = cleanString(authorization);
  const [type, token] = header.split(" ");
  if (type !== "Bearer" || !token) {
    throw serviceError(401, "invalid_activation_token", "Activation token is missing, expired, or revoked.", 300);
  }
  return token;
}

export function validateTelemetryEvent(
  value: unknown,
  index: number,
): { ok: true; event: { eventId: string; timestamp: Date; category: string; payload: Record<string, unknown> } } | {
  ok: false;
  rejected: { eventId: string | null; code: string; message: string; index: number };
} {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      rejected: {
        eventId: null,
        code: "invalid_event",
        message: "Event must be an object.",
        index,
      },
    };
  }

  const eventId = cleanString(value.eventId);
  if (!eventId || eventId.length > 128) {
    return {
      ok: false,
      rejected: {
        eventId: eventId || null,
        code: "invalid_event_id",
        message: "eventId is required.",
        index,
      },
    };
  }

  const timestamp = parseTelemetryTimestamp(value.timestamp);
  if (!timestamp) {
    return {
      ok: false,
      rejected: {
        eventId,
        code: "invalid_timestamp",
        message: "timestamp must be an ISO-8601 date.",
        index,
      },
    };
  }

  const category = cleanString(value.category);
  if (!category || category.length > 120) {
    return {
      ok: false,
      rejected: {
        eventId,
        code: "invalid_category",
        message: "category is required.",
        index,
      },
    };
  }

  if (!isPlainObject(value.payload)) {
    return {
      ok: false,
      rejected: {
        eventId,
        code: "invalid_payload",
        message: "payload must be an object.",
        index,
      },
    };
  }

  return {
    ok: true,
    event: {
      eventId,
      timestamp,
      category,
      payload: value.payload,
    },
  };
}

export function getRuntimeLicenseStatus(license: IEcoEnchantsLicense, now: Date): EcoEnchantsRuntimeStatus {
  if ((license.status === "valid" || license.status === "trial") && license.expiresAt && license.expiresAt < now) {
    return "expired";
  }
  return license.status;
}

export function isAllowedRuntimeStatus(status: EcoEnchantsRuntimeStatus): boolean {
  return status === "valid" || status === "trial";
}

export function getActivationSummary(activation: IEcoEnchantsActivation) {
  return {
    activationId: activation.activationId,
    installationIdHash: activation.installationIdHash,
    name: activation.name || null,
    status: activation.status,
    pluginVersion: activation.pluginVersion || null,
    platform: activation.platform || null,
    lastBuildFingerprint: activation.lastBuildFingerprint || null,
    lastSeenAt: toIsoOrNull(activation.lastSeenAt),
    createdAt: toIsoOrNull(activation.createdAt),
  };
}

export function getLicenseSummary(license: IEcoEnchantsLicense) {
  return {
    licenseId: license.licenseId,
    productId: license.productId,
    customerId: license.customerId,
    plan: license.planId,
    key: maskLicenseKey(license.keyLast4),
    keyLast4: license.keyLast4,
    status: license.status,
    maxActivations: license.maxActivations,
    expiresAt: toIsoOrNull(license.expiresAt),
    createdAt: toIsoOrNull(license.createdAt),
    updatedAt: toIsoOrNull(license.updatedAt),
  };
}

/**
 * G7-22: the previous implementation only lowercased and truncated headers, so
 * `authorization`, `cookie`, `stripe-signature`, `x-api-key`, ... were persisted
 * in plaintext with the webhook event. Only keep a small allowlist of
 * non-sensitive headers; anything credential-like is dropped entirely.
 */
const WEBHOOK_HEADER_ALLOWLIST = new Set([
  "content-type",
  "user-agent",
  "accept",
  "accept-encoding",
  "x-request-id",
  "x-forwarded-for",
  "x-forwarded-proto",
  "x-real-ip",
  "x-eco-installation-id",
  "x-eco-plugin-version",
  "x-eco-channel",
]);

const WEBHOOK_HEADER_BLOCKLIST = /^(authorization|cookie|set-cookie|.*signature.*|.*token.*|.*api[_-]?key.*|.*secret.*)$/i;

export function sanitizeHeaders(headers: Record<string, unknown>): Record<string, string> {
  const safe: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    const normalizedKey = key.toLowerCase();
    if (WEBHOOK_HEADER_BLOCKLIST.test(normalizedKey)) continue;
    if (!WEBHOOK_HEADER_ALLOWLIST.has(normalizedKey)) continue;
    if (Array.isArray(value)) {
      safe[normalizedKey] = value.join(",").slice(0, 1000);
    } else if (typeof value === "string") {
      safe[normalizedKey] = value.slice(0, 1000);
    }
  }
  return safe;
}

export function safeTimingEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left, "utf8");
  const rightBuffer = Buffer.from(right, "utf8");
  if (leftBuffer.length !== rightBuffer.length) return false;
  return crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

export function verifyGenericHmacSignature(rawPayload: string, signature: string, secret: string): boolean {
  const cleanedSignature = signature.trim().replace(/^sha256=/i, "");
  const digest = crypto.createHmac("sha256", secret).update(rawPayload).digest("hex");
  return safeTimingEqual(cleanedSignature, digest);
}

export function verifyStripeSignature(rawPayload: string, signatureHeader: string, secret: string): boolean {
  const parts = signatureHeader.split(",").reduce<Record<string, string[]>>((acc, part) => {
    const [key, value] = part.split("=", 2);
    if (key && value) {
      acc[key] = [...(acc[key] || []), value];
    }
    return acc;
  }, {});
  const timestamp = parts.t?.[0];
  const signatures = parts.v1 || [];
  if (!timestamp || signatures.length === 0) return false;
  const digest = crypto.createHmac("sha256", secret).update(`${timestamp}.${rawPayload}`).digest("hex");
  return signatures.some((signature) => safeTimingEqual(signature, digest));
}

export function extractNestedString(payload: any, keys: string[]): string | undefined {
  for (const key of keys) {
    const parts = key.split(".");
    let cursor = payload;
    for (const part of parts) {
      cursor = cursor?.[part];
    }
    if (typeof cursor === "string" && cursor.trim()) {
      return cursor.trim();
    }
  }
  return undefined;
}

export function appendSignedDownloadParams(downloadUrl: string, expiresAt: Date, build: IEcoEnchantsReleaseBuild): string {
  const secret = process.env.ECOENCHANTS_DOWNLOAD_URL_SIGNING_SECRET;
  if (!secret) return downloadUrl;

  try {
    const url = new URL(downloadUrl);
    const expires = Math.floor(expiresAt.getTime() / 1000).toString();
    const payload = `${build.productId}:${build.version}:${build.channel}:${build.sha256}:${expires}`;
    const signature = crypto.createHmac("sha256", secret).update(payload).digest("hex");
    url.searchParams.set("eco_expires", expires);
    url.searchParams.set("eco_sig", signature);
    return url.toString();
  } catch {
    return downloadUrl;
  }
}

export function verifyEcoEnchantsDownloadToken(token: string): { customerId?: string; licenseId?: string; productId?: string } {
  const envSecret = process.env.ECOENCHANTS_DOWNLOAD_TOKEN_SECRET;
  const secret = envSecret || (process.env.NODE_ENV !== "production" ? config.jwtSecret : undefined);
  if (!secret) {
    throw new Error(
      "[EcoEnchants] Missing ECOENCHANTS_DOWNLOAD_TOKEN_SECRET (must be distinct from the main-site JWT secret).",
    );
  }
  const decoded = jwt.verify(token, secret, { algorithms: ["HS256"] }) as any;
  return {
    customerId: typeof decoded.customerId === "string" ? decoded.customerId : undefined,
    licenseId: typeof decoded.licenseId === "string" ? decoded.licenseId : undefined,
    productId: typeof decoded.productId === "string" ? decoded.productId : undefined,
  };
}

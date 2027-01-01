import crypto from "node:crypto";
import { BilibiliCookieVaultModel, type BilibiliCookieVaultDoc } from "../../models/bilibiliCookieVaultModel";
import { BilibiliSyncDeviceModel, type BilibiliSyncDeviceDoc } from "../../models/bilibiliSyncDeviceModel";
import { OAuthTokenModel } from "../../models/oauthModel";
import { KL, deriveKey, legacyDecryptKeys } from "../../config/keyDerivation";
import { revokeAuthSessionsByOauthTokenIds } from "../auth/authSessionService";

/**
 * 跨设备 B 站登录态同步的核心服务：解析 / 加密 / 设备校验 / 远程吊销。
 *
 * 密钥：`KL.BILIBILI_COOKIE_SYNC` 由主密钥 AES_KEY 经 HKDF-SHA256 独立派生（AES-256-GCM），
 * 不与 bilibili_sync 的 `KL.BILIBILI_CRED` 共用 —— 两套数据生命周期不同，轮换时不能互相牵连。
 *
 * 明文只在该文件的两端出现：上传时解析 → 立即加密落库；拉取时解密 → 立即交给控制器。
 * 任何日志、审计、响应摘要都只用 `maskBilibiliUid` / `maskIp` 与计数。
 */

export const BILIBILI_COOKIE_SYNC_MAX_BYTES = 32 * 1024;
export const BILIBILI_COOKIE_SYNC_MAX_COOKIES = 200;
export const BILIBILI_DEVICE_ID_PATTERN = /^[A-Za-z0-9._-]{8,64}$/;
export const BILIBILI_FETCH_SUSPICIOUS_WINDOW_MS = 10 * 60 * 1000;
export const BILIBILI_FETCH_SUSPICIOUS_THRESHOLD = 12;

const COOKIE_ALGO = "aes-256-gcm";
const COOKIE_KEY_VERSION = "v1";

export class BilibiliCookieSyncError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly statusCode = 400,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "BilibiliCookieSyncError";
  }
}

export type BilibiliCookieEntry = {
  name: string;
  value: string;
  domain: string;
  path: string;
  secure: boolean;
  httpOnly: boolean;
  sameSite: "no_restriction" | "lax" | "strict" | "unspecified";
  expirationDate?: number;
};

export type BilibiliVaultSummary = {
  hasVault: boolean;
  biliUidMasked: string;
  cookieCount: number;
  cookiesExpireAt: string | null;
  lastUploadAt: string | null;
  lastUploadDeviceId: string | null;
  /** 估算状态：从未上传 / 已销毁（软删除）/ 全部 Cookie 已过期 / 有效。 */
  status: "empty" | "destroyed" | "active" | "expired";
};

export type BilibiliDeviceView = {
  deviceId: string;
  deviceLabel: string;
  ipMasked: string;
  userAgent: string;
  status: "active" | "revoked";
  lastHeartbeatAt: string | null;
  lastFetchAt: string | null;
  fetchCount: number;
  revokedAt: string | null;
  createdAt: string;
};

export type BilibiliFetchResult = {
  cookies: BilibiliCookieEntry[];
  fetchedAt: string;
  expiresAt: string | null;
  signature: string;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** 只保留首尾各两位：足以让用户认出是哪个号，不足以直接拼出 UID。 */
export function maskBilibiliUid(uid: string): string {
  const value = uid.trim();
  if (!value) return "未知账号";
  if (value.length <= 4) return `${value[0] ?? "*"}***`;
  return `${value.slice(0, 2)}***${value.slice(-2)}`;
}

/**
 * IP 脱敏：IPv4 保留前两段，IPv6 保留前四组。设备列表给用户自己看，不需要可回溯原件，
 * 也避免管理员之外的人在截图/日志里拿到完整出口地址。
 */
export function maskIp(ip: string): string {
  const value = (ip || "").trim();
  if (!value) return "unknown";
  if (value.includes(":")) {
    const groups = value.split(":").filter(Boolean);
    return groups.length >= 4 ? `${groups.slice(0, 4).join(":")}::` : "unknown";
  }
  const parts = value.split(".");
  if (parts.length === 4) return `${parts[0]}.${parts[1]}.x.x`;
  return "unknown";
}

export function hashUserAgent(userAgent: string): string {
  return crypto.createHash("sha256").update(userAgent || "unknown").digest("hex").slice(0, 12);
}

function normalizeSameSite(value: unknown): BilibiliCookieEntry["sameSite"] {
  const normalized = typeof value === "string" ? value.toLowerCase().replace(/[_-]/g, "") : "";
  if (normalized === "norestriction" || normalized === "none") return "no_restriction";
  if (normalized === "lax") return "lax";
  if (normalized === "strict") return "strict";
  return "unspecified";
}

function normalizeDomain(value: unknown): string {
  const domain = asString(value, 128).replace(/^\./, "").toLowerCase();
  if (!domain || domain.includes("/") || domain.includes(" ") || !domain.includes(".")) return ".bilibili.com";
  // 只接受 bilibili.com 及其子域：这份保险库只服务 B 站，别的域写进来会变成 cookie 注入面。
  if (domain !== "bilibili.com" && !domain.endsWith(".bilibili.com")) {
    throw new BilibiliCookieSyncError("只接受 bilibili.com 域下的 Cookie", "BILIBILI_COOKIE_DOMAIN_INVALID");
  }
  return domain;
}

function normalizeEntry(raw: unknown): BilibiliCookieEntry | null {
  if (!isPlainObject(raw)) return null;
  const name = asString(raw.name, 128);
  const value = asString(raw.value, 8192);
  if (!name || !value) return null;
  if (name === "__proto__" || name === "constructor" || name === "prototype") return null;
  const expiration = Number(raw.expirationDate);
  const entry: BilibiliCookieEntry = {
    name,
    value,
    domain: normalizeDomain(raw.domain),
    path: asString(raw.path, 256) || "/",
    secure: raw.secure === true,
    httpOnly: raw.httpOnly === true,
    sameSite: normalizeSameSite(raw.sameSite),
  };
  // hostOnly 会话 Cookie 不写过期时间，交给浏览器按会话处理。
  if (raw.hostOnly !== true && Number.isFinite(expiration) && expiration > 0) {
    entry.expirationDate = Math.floor(expiration);
  }
  return entry;
}

/** `SESSDATA=xx; bili_jct=yy` 这类 Cookie 请求头。 */
function parseCookieHeader(header: string): unknown[] {
  return header
    .split(";")
    .map((pair) => pair.trim())
    .filter(Boolean)
    .map((pair) => {
      const index = pair.indexOf("=");
      if (index <= 0) return null;
      return { name: pair.slice(0, index).trim(), value: pair.slice(index + 1).trim(), domain: ".bilibili.com", path: "/" };
    })
    .filter((item) => item !== null);
}

/**
 * 接受多种输入形态（网页端粘贴 JSON 数组 / 对象映射 / 扩展上传的对象数组 / 原始 Cookie 头）：
 *   [{name, value, domain, ...}]
 *   { "SESSDATA": "...", "bili_jct": "..." }
 * 解析失败一律抛带稳定 code 的 `BILIBILI_COOKIE_PAYLOAD_INVALID`，不做「尽量猜」。
 */
export function parseCookiePayload(input: unknown): { cookies: BilibiliCookieEntry[]; bilibiliUid: string } {
  if (typeof input === "string") {
    const text = input.trim();
    if (!text) throw new BilibiliCookieSyncError("Cookie 内容为空", "BILIBILI_COOKIE_PAYLOAD_INVALID");
    if (Buffer.byteLength(text, "utf8") > BILIBILI_COOKIE_SYNC_MAX_BYTES) {
      throw new BilibiliCookieSyncError("Cookie 内容过大", "BILIBILI_COOKIE_PAYLOAD_TOO_LARGE", 413);
    }
    if (text.startsWith("{") || text.startsWith("[")) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new BilibiliCookieSyncError("Cookie JSON 无法解析", "BILIBILI_COOKIE_PAYLOAD_INVALID");
      }
      return parseCookiePayload(parsed);
    }
    return parseCookiePayload(parseCookieHeader(text));
  }

  const list = Array.isArray(input)
    ? input
    : isPlainObject(input)
      ? Object.entries(input).map(([name, value]) => ({ name, value: typeof value === "string" ? value : String(value ?? "") }))
      : null;
  if (!list) throw new BilibiliCookieSyncError("Cookie 格式无法识别", "BILIBILI_COOKIE_PAYLOAD_INVALID");

  const normalized = list.map(normalizeEntry).filter((entry): entry is BilibiliCookieEntry => entry !== null);
  if (!normalized.length) throw new BilibiliCookieSyncError("没有可用的 B 站 Cookie", "BILIBILI_COOKIE_PAYLOAD_INVALID");
  if (normalized.length > BILIBILI_COOKIE_SYNC_MAX_COOKIES) {
    throw new BilibiliCookieSyncError("Cookie 条数超出上限", "BILIBILI_COOKIE_PAYLOAD_TOO_LARGE", 413);
  }

  // 同名同域只保留一条：扩展与网页端可能各带一份，重复写入会让浏览器取哪条变得不确定。
  const deduped = Array.from(new Map(normalized.map((entry) => [`${entry.name}|${entry.domain}|${entry.path}`, entry])).values());
  const sessdata = deduped.find((entry) => entry.name === "SESSDATA");
  if (!sessdata) {
    throw new BilibiliCookieSyncError("缺少 SESSDATA，无法作为登录态使用", "BILIBILI_COOKIE_PAYLOAD_INVALID");
  }
  const dedeUserId = deduped.find((entry) => entry.name === "DedeUserID")?.value ?? "";
  const serialized = JSON.stringify(deduped);
  if (Buffer.byteLength(serialized, "utf8") > BILIBILI_COOKIE_SYNC_MAX_BYTES) {
    throw new BilibiliCookieSyncError("Cookie 内容过大", "BILIBILI_COOKIE_PAYLOAD_TOO_LARGE", 413);
  }
  return { cookies: deduped, bilibiliUid: dedeUserId.replace(/\D/g, "").slice(0, 20) };
}

export function encryptCookiePayload(cookies: BilibiliCookieEntry[]): {
  cookieCiphertext: string;
  cookieIv: string;
  cookieTag: string;
  cookieKeyVersion: string;
} {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(COOKIE_ALGO, deriveKey(KL.BILIBILI_COOKIE_SYNC), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(cookies), "utf8"), cipher.final()]);
  return {
    cookieCiphertext: ciphertext.toString("base64"),
    cookieIv: iv.toString("base64"),
    cookieTag: cipher.getAuthTag().toString("base64"),
    cookieKeyVersion: COOKIE_KEY_VERSION,
  };
}

export function decryptCookiePayload(fields: {
  cookieCiphertext?: string | null;
  cookieIv?: string | null;
  cookieTag?: string | null;
  cookieKeyVersion?: string | null;
}): BilibiliCookieEntry[] {
  if (
    !fields.cookieCiphertext ||
    !fields.cookieIv ||
    !fields.cookieTag ||
    fields.cookieKeyVersion !== COOKIE_KEY_VERSION
  ) {
    throw new BilibiliCookieSyncError("云端登录态不可用，请重新上传", "BILIBILI_COOKIE_VAULT_INVALID", 409);
  }
  const iv = Buffer.from(fields.cookieIv, "base64");
  const tag = Buffer.from(fields.cookieTag, "base64");
  const ciphertext = Buffer.from(fields.cookieCiphertext, "base64");
  for (const key of legacyDecryptKeys(KL.BILIBILI_COOKIE_SYNC)) {
    try {
      const decipher = crypto.createDecipheriv(COOKIE_ALGO, key, iv);
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
      const parsed: unknown = JSON.parse(plaintext);
      if (!Array.isArray(parsed)) throw new Error("payload shape");
      return parsed as BilibiliCookieEntry[];
    } catch {
      // 密钥不匹配时继续尝试候选（AES_KEY_PREV 轮换场景）。
    }
  }
  throw new BilibiliCookieSyncError("云端登录态不可用，请重新上传", "BILIBILI_COOKIE_VAULT_INVALID", 409);
}

/** 估算保险库是否还有效：以持久 Cookie 里最晚的过期时间为准，会话级 Cookie 不参与。 */
export function estimateExpiry(cookies: BilibiliCookieEntry[]): Date | null {
  const times = cookies
    .map((entry) => entry.expirationDate)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0)
    .map((value) => value * 1000);
  if (!times.length) return null;
  return new Date(Math.max(...times));
}

/**
 * 拉取响应的防重放签名：HMAC-SHA256(用途子密钥, userId|deviceId|issuedAt|sha256(cookies))。
 * 客户端可以缓一份摘要，确认「这份 Cookie 确实是服务端为该设备刚签发的」，也便于排查中间层篡改。
 */
export function signFetchPayload(input: { userId: string; deviceId: string; issuedAt: number; cookies: BilibiliCookieEntry[] }): string {
  const digest = crypto.createHash("sha256").update(JSON.stringify(input.cookies)).digest("hex");
  return crypto
    .createHmac("sha256", deriveKey(KL.BILIBILI_COOKIE_SYNC_SIGN))
    .update(`${input.userId}|${input.deviceId}|${input.issuedAt}|${digest}`)
    .digest("hex");
}

export async function upsertVault(input: {
  userId: string;
  payload: unknown;
  ip: string;
  userAgent: string;
  deviceId?: string | null;
}): Promise<BilibiliVaultSummary> {
  const { cookies, bilibiliUid } = parseCookiePayload(input.payload);
  const encrypted = encryptCookiePayload(cookies);
  const expireAt = estimateExpiry(cookies);
  await BilibiliCookieVaultModel.findOneAndUpdate(
    { userId: input.userId },
    {
      $set: {
        ...encrypted,
        biliUidMasked: maskBilibiliUid(bilibiliUid),
        cookieCount: cookies.length,
        cookiesExpireAt: expireAt,
        lastUploadAt: new Date(),
        lastUploadIpMasked: maskIp(input.ip),
        lastUploadUserAgent: `${input.userAgent.slice(0, 120)} (${hashUserAgent(input.userAgent)})`,
        lastUploadDeviceId: input.deviceId ?? null,
        // 重新上传即「复活」：软删除标记清空，旧密文被新密文覆盖。
        deletedAt: null,
      },
    },
    { upsert: true, new: true },
  ).lean();
  return getVaultSummary(input.userId);
}

export async function getVaultSummary(userId: string): Promise<BilibiliVaultSummary> {
  const doc = await BilibiliCookieVaultModel.findOne({ userId }).lean<BilibiliCookieVaultDoc | null>();
  if (!doc || doc.deletedAt) {
    return {
      hasVault: false,
      biliUidMasked: "",
      cookieCount: 0,
      cookiesExpireAt: null,
      lastUploadAt: doc?.lastUploadAt ? new Date(doc.lastUploadAt).toISOString() : null,
      lastUploadDeviceId: doc?.lastUploadDeviceId ?? null,
      status: doc?.deletedAt ? "destroyed" : "empty",
    };
  }
  const expireAt = doc.cookiesExpireAt ? new Date(doc.cookiesExpireAt) : null;
  return {
    hasVault: true,
    biliUidMasked: doc.biliUidMasked,
    cookieCount: doc.cookieCount,
    cookiesExpireAt: expireAt ? expireAt.toISOString() : null,
    lastUploadAt: doc.lastUploadAt ? new Date(doc.lastUploadAt).toISOString() : null,
    lastUploadDeviceId: doc.lastUploadDeviceId ?? null,
    status: expireAt && expireAt.getTime() <= Date.now() ? "expired" : "active",
  };
}

export async function destroyVault(userId: string): Promise<boolean> {
  // 软删除：密文留在库里供审计/取证使用，但读路径全部带 `deletedAt: null`，
  // 对用户与扩展而言等同于「没有云端登录态」。重新上传会把标记清回 null。
  const result = await BilibiliCookieVaultModel.updateOne(
    { userId, deletedAt: null },
    { $set: { deletedAt: new Date() } },
  );
  return (result.modifiedCount ?? 0) > 0;
}

export function normalizeDeviceId(value: unknown): string {
  const deviceId = asString(value, 64);
  if (!BILIBILI_DEVICE_ID_PATTERN.test(deviceId)) {
    throw new BilibiliCookieSyncError("设备标识无效", "BILIBILI_DEVICE_ID_INVALID");
  }
  return deviceId;
}

function normalizeDeviceLabel(value: unknown): string {
  const label = asString(value, 64);
  return label || "未命名设备";
}

/**
 * 设备接入 / 心跳共用的 upsert：同一 userId+deviceId 只有一条记录。
 * 重新授权会带来新的 oauthTokenId，因此这里覆盖它（旧 token 由 OAuth 侧自然过期/吊销）。
 */
export async function registerDevice(input: {
  userId: string;
  deviceId: string;
  deviceLabel: string;
  ip: string;
  userAgent: string;
  oauthTokenId: string;
  oauthClientId: string;
}): Promise<BilibiliSyncDeviceDoc> {
  const now = new Date();
  const doc = await BilibiliSyncDeviceModel.findOneAndUpdate(
    { userId: input.userId, deviceId: input.deviceId },
    {
      $set: {
        deviceLabel: normalizeDeviceLabel(input.deviceLabel),
        ipMasked: maskIp(input.ip),
        userAgent: `${input.userAgent.slice(0, 120)} (${hashUserAgent(input.userAgent)})`,
        oauthTokenId: input.oauthTokenId,
        oauthClientId: input.oauthClientId,
        lastHeartbeatAt: now,
      },
      $setOnInsert: { status: "active", fetchCount: 0, revokedAt: null, revokedReason: null },
    },
    { upsert: true, new: true },
  ).lean<BilibiliSyncDeviceDoc | null>();
  if (!doc) throw new BilibiliCookieSyncError("设备登记失败", "BILIBILI_DEVICE_REGISTER_FAILED", 500);
  return doc;
}

export async function heartbeatDevice(input: {
  userId: string;
  deviceId: string;
  deviceLabel: string;
  ip: string;
  userAgent: string;
  oauthTokenId: string;
  oauthClientId: string;
}): Promise<{ device: BilibiliSyncDeviceDoc; vault: BilibiliVaultSummary }> {
  const existing = await BilibiliSyncDeviceModel.findOne({ userId: input.userId, deviceId: input.deviceId }).lean<BilibiliSyncDeviceDoc | null>();
  if (existing?.status === "revoked") {
    throw new BilibiliCookieSyncError("该设备已被移出同步", "BILIBILI_DEVICE_REVOKED", 401);
  }
  const device = await registerDevice(input);
  return { device, vault: await getVaultSummary(input.userId) };
}

/**
 * 扩展拉取云端登录态。首拉即登记设备；吊销过的设备直接 401（扩展据此清空本地 Cookie，
 * 见 extension/bilibili-sync/background.js 的看门狗）。
 */
export async function fetchVaultForDevice(input: {
  userId: string;
  deviceId: string;
  deviceLabel: string;
  ip: string;
  userAgent: string;
  oauthTokenId: string;
  oauthClientId: string;
}): Promise<BilibiliFetchResult> {
  const existing = await BilibiliSyncDeviceModel.findOne({ userId: input.userId, deviceId: input.deviceId }).lean<BilibiliSyncDeviceDoc | null>();
  if (existing?.status === "revoked") {
    throw new BilibiliCookieSyncError("该设备已被移出同步", "BILIBILI_DEVICE_REVOKED", 401);
  }
  const doc = await BilibiliCookieVaultModel.findOne({ userId: input.userId, deletedAt: null })
    .select("+cookieCiphertext +cookieIv +cookieTag +cookieKeyVersion")
    .lean<BilibiliCookieVaultDoc | null>();
  if (!doc) {
    throw new BilibiliCookieSyncError("还没有可同步的云端登录态", "BILIBILI_COOKIE_VAULT_EMPTY", 404);
  }
  const cookies = decryptCookiePayload(doc);
  const fetchedAt = new Date();
  await registerDevice(input);
  await BilibiliSyncDeviceModel.updateOne(
    { userId: input.userId, deviceId: input.deviceId },
    { $set: { lastFetchAt: fetchedAt }, $inc: { fetchCount: 1 } },
  );
  const issuedAt = fetchedAt.getTime();
  return {
    cookies,
    fetchedAt: fetchedAt.toISOString(),
    expiresAt: doc.cookiesExpireAt ? new Date(doc.cookiesExpireAt).toISOString() : null,
    signature: signFetchPayload({ userId: input.userId, deviceId: input.deviceId, issuedAt, cookies }),
  };
}

export async function listDevices(userId: string): Promise<BilibiliDeviceView[]> {
  const docs = await BilibiliSyncDeviceModel.find({ userId }).sort({ status: 1, lastHeartbeatAt: -1 }).lean<BilibiliSyncDeviceDoc[]>();
  return docs.map((doc) => ({
    deviceId: doc.deviceId,
    deviceLabel: doc.deviceLabel,
    ipMasked: doc.ipMasked,
    userAgent: doc.userAgent,
    status: doc.status,
    lastHeartbeatAt: doc.lastHeartbeatAt ? new Date(doc.lastHeartbeatAt).toISOString() : null,
    lastFetchAt: doc.lastFetchAt ? new Date(doc.lastFetchAt).toISOString() : null,
    fetchCount: doc.fetchCount ?? 0,
    revokedAt: doc.revokedAt ? new Date(doc.revokedAt).toISOString() : null,
    createdAt: new Date(doc.createdAt).toISOString(),
  }));
}

/**
 * 远程吊销：设备标记 revoked + 同步吊销它绑定的 OAuth token 与由该 token 建起的认证会话。
 * 三步缺一不可 —— 只改设备状态的话，扩展仍能用旧 token 调 heartbeat 拿到 200，
 * 「踢掉设备」在用户眼里就不成立。
 */
export async function revokeDevice(userId: string, deviceIdValue: unknown, reason = "user_revoked"): Promise<{ deviceId: string; tokenRevoked: boolean }> {
  const deviceId = normalizeDeviceId(deviceIdValue);
  const device = await BilibiliSyncDeviceModel.findOne({ userId, deviceId }).lean<BilibiliSyncDeviceDoc | null>();
  if (!device) throw new BilibiliCookieSyncError("设备不存在", "BILIBILI_DEVICE_NOT_FOUND", 404);
  if (device.status === "revoked") return { deviceId, tokenRevoked: true };
  const now = new Date();
  await BilibiliSyncDeviceModel.updateOne(
    { userId, deviceId },
    { $set: { status: "revoked", revokedAt: now, revokedReason: reason } },
  );
  if (device.oauthTokenId) {
    await OAuthTokenModel.updateMany(
      { tokenId: device.oauthTokenId, revokedAt: null },
      { $set: { revokedAt: now, updatedAt: now } },
    );
    await revokeAuthSessionsByOauthTokenIds([device.oauthTokenId]);
  }
  return { deviceId, tokenRevoked: true };
}

/** 管理端聚合：不返回任何 Cookie 字段，只回设备元数据与异常拉取计数。 */
export async function getDeviceStatistics(): Promise<{
  totalDevices: number;
  activeDevices: number;
  revokedDevices: number;
  suspiciousDevices: Array<{
    userId: string;
    deviceId: string;
    deviceLabel: string;
    ipMasked: string;
    fetchCount: number;
    lastFetchAt: string | null;
  }>;
}> {
  const [totalDevices, activeDevices, revokedDevices, suspicious] = await Promise.all([
    BilibiliSyncDeviceModel.countDocuments({}),
    BilibiliSyncDeviceModel.countDocuments({ status: "active" }),
    BilibiliSyncDeviceModel.countDocuments({ status: "revoked" }),
    BilibiliSyncDeviceModel.find({
      lastFetchAt: { $gte: new Date(Date.now() - BILIBILI_FETCH_SUSPICIOUS_WINDOW_MS) },
      fetchCount: { $gte: BILIBILI_FETCH_SUSPICIOUS_THRESHOLD },
    })
      .sort({ fetchCount: -1 })
      .limit(50)
      .lean<BilibiliSyncDeviceDoc[]>(),
  ]);
  return {
    totalDevices,
    activeDevices,
    revokedDevices,
    suspiciousDevices: suspicious.map((doc) => ({
      userId: doc.userId,
      deviceId: doc.deviceId,
      deviceLabel: doc.deviceLabel,
      ipMasked: doc.ipMasked,
      fetchCount: doc.fetchCount ?? 0,
      lastFetchAt: doc.lastFetchAt ? new Date(doc.lastFetchAt).toISOString() : null,
    })),
  };
}

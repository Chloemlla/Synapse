import crypto from "node:crypto";
import type { Request } from "express";
import { AuthSessionModel, type AuthClientType, type AuthSessionDoc, type AuthSessionKind } from "../../models/authSessionModel";
import { config } from "../../config/config";
import { OAuthTokenModel } from "../../models/oauthModel";
import { getCachedIpLocation, lookupIpLocation } from "../ip/ipTelemetryService";
import { signLoginToken } from "../../utils/authToken";
import logger from "../../utils/logger";
import { type User } from "../../utils/userStorage";
import { revokeClientLoginTokensByHashes } from "./mobileLoginService.js";

export interface AuthSessionMetadata {
  deviceId?: string;
  deviceName?: string;
  platform?: string;
  clientType?: AuthClientType;
  ipAddress?: string;
  userAgent?: string;
}

export interface AuthSessionCreateInput extends AuthSessionMetadata {
  userId: string;
  credential: string;
  credentialType: AuthSessionDoc["credentialType"];
  authKind: AuthSessionKind;
  oauthClientId?: string;
  oauthTokenId?: string;
  oauthGrantId?: string;
  clientTokenHash?: string;
}

export interface TrackedLoginLinks {
  clientTokenHash?: string;
}

export interface AuthSessionView {
  sessionId: string;
  deviceKey: string;
  deviceId: string | null;
  deviceName: string;
  platform: string;
  clientType: AuthClientType;
  recentActivityAt: string;
  ip: string;
  ipLocation: string;
  current: boolean;
  revoked: boolean;
  authKind: AuthSessionKind;
  oauthClientId: string | null;
  createdAt: string;
  revokedAt: string | null;
}

export interface AuthDeviceView {
  deviceKey: string;
  deviceId: string | null;
  deviceName: string;
  platform: string;
  clientType: AuthClientType;
  recentActivityAt: string;
  ip: string;
  ipLocation: string;
  current: boolean;
  revoked: boolean;
  sessions: AuthSessionView[];
}

export class AuthSessionError extends Error {
  constructor(
    message: string,
    public readonly code: "SESSION_NOT_FOUND" | "SESSION_REVOKED" | "CURRENT_SESSION_PROTECTED" = "SESSION_NOT_FOUND",
  ) {
    super(message);
    this.name = "AuthSessionError";
  }
}

function clampText(value: unknown, max: number, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const text = value.trim();
  return text ? text.slice(0, max) : fallback;
}

export function hashAuthCredential(value: string): string {
  // G2-08: 被哈希的是 128 位以上熵的随机 JWT/opaque token，不是低熵密码，
  // 用 HMAC-SHA256 代替同步 PBKDF2-10000，消除每请求 16-30ms 的事件循环阻塞。
  // 与 oauthService.hashOpaqueToken 保持一致。破坏性变更：存量 auth_sessions 全部失效。
  return crypto.createHmac("sha256", config.jwtSecret).update(value).digest("hex");
}

function normalizeClientType(value: unknown): AuthClientType {
  const normalized = clampText(value, 64, "web").toLowerCase();
  if (normalized === "piliplus" || normalized.includes("pili")) return "PiliPlus";
  if (normalized === "synapse-client" || normalized.includes("synapse")) return "Synapse-Client";
  // Project-Lumen 是 lumen 子系统的官方 Android 客户端；它的请求同时可能只带
  // X-Client-Name: Project-Lumen，或在 /api/lumen/** 上干脆不带身份头（那条路径
  // 只有 Project-Lumen 会走）。两种写法都要落到同一个 clientType 上，否则
  // 「设备与会话」里会出现 Project-Lumen 与 other 两组同名设备。
  if (
    normalized === "project-lumen" ||
    normalized === "projectlumen" ||
    normalized === "project_lumen" ||
    normalized === "project lumen" ||
    normalized.includes("project-lumen") ||
    normalized === "lumen"
  ) {
    return "Project-Lumen";
  }
  if (normalized === "web" || normalized.includes("browser")) return "web";
  // NexAI 是 Synapse 的另一位官方客户端（Flutter Android/Web/Windows 三端共用一套后端）。
  // 它带 `X-Client-Name: NexAI`；没带时只能归 other，所以词表要包含缩写与分隔符写法。
  if (
    normalized === "nexai" ||
    normalized === "nex-ai" ||
    normalized === "nex_ai" ||
    normalized.includes("nexai")
  ) {
    return "NexAI";
  }
  return "other";
}

function inferPlatform(clientType: AuthClientType, value: unknown, userAgent: string): string {
  if (typeof value === "string" && value.trim()) return value.trim().slice(0, 64);
  if (clientType === "web") {
    if (/android/i.test(userAgent)) return "Android Web";
    if (/iphone|ipad|ios/i.test(userAgent)) return "iOS Web";
    if (/windows/i.test(userAgent)) return "Windows Web";
    if (/macintosh|mac os/i.test(userAgent)) return "macOS Web";
    return "Web";
  }
  return clientType;
}

export function getAuthSessionMetadata(req: Request, overrides: AuthSessionMetadata = {}): AuthSessionMetadata {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const header = (name: string): string | undefined => {
    const value = req.headers?.[name];
    return typeof value === "string" ? value : Array.isArray(value) ? value[0] : undefined;
  };
  const userAgent = clampText(overrides.userAgent ?? header("user-agent"), 512, "unknown");
  const clientType = normalizeClientType(
    overrides.clientType ??
      body.clientType ??
      body.client_type ??
      body.client ??
      body.clientName ??
      body.client_name ??
      body.clientId ??
      body.client_id ??
      header("x-client-name") ??
      header("x-synapse-client-name") ??
      header("x-client") ??
      header("x-synapse-client-id"),
  );
  return {
    deviceId: clampText(
      overrides.deviceId ??
        body.deviceId ??
        body.device_id ??
        body.fingerprint ??
        header("x-device-id") ??
        header("x-synapse-device-id"),
      160,
      "",
    ) || undefined,
    deviceName: clampText(
      overrides.deviceName ?? body.deviceName ?? body.device_name ?? header("x-device-name") ?? header("x-synapse-device-name"),
      128,
      userAgent,
    ),
    platform: inferPlatform(
      clientType,
      overrides.platform ?? body.platform ?? header("x-platform") ?? header("x-synapse-platform"),
      userAgent,
    ),
    clientType,
    ipAddress: clampText(overrides.ipAddress ?? req.ip ?? req.socket?.remoteAddress, 128, "unknown"),
    userAgent,
  };
}

function deriveDeviceKey(userId: string, metadata: AuthSessionMetadata): string {
  const clientType = normalizeClientType(metadata.clientType);
  const seed = clampText(metadata.deviceId, 160, "") || clampText(metadata.userAgent, 512, "unknown");
  const raw = `${userId}|${clientType}|${seed}`;
  return crypto.createHash("sha256").update(raw).digest("hex").slice(0, 40);
}

async function resolveIpLocation(ip: string): Promise<string> {
  try {
    const cached = await getCachedIpLocation(ip);
    if (cached?.location) return cached.location;
    if (ip === "unknown") return "未知";
    return (await lookupIpLocation(ip, 1500)).slice(0, 256) || "未知";
  } catch (error) {
    logger.warn("[AuthSession] IP 属地查询失败", { ip, error: error instanceof Error ? error.message : String(error) });
    return "未知";
  }
}

export async function createAuthSession(input: AuthSessionCreateInput): Promise<AuthSessionDoc> {
  const now = new Date();
  const metadata = getAuthSessionMetadataFromInput(input);
  const ipLocation = await resolveIpLocation(metadata.ipAddress);
  const session = await AuthSessionModel.create({
    sessionId: `as_${crypto.randomBytes(16).toString("hex")}`,
    userId: input.userId,
    credentialHash: hashAuthCredential(input.credential),
    credentialType: input.credentialType,
    authKind: input.authKind,
    deviceKey: deriveDeviceKey(input.userId, metadata),
    deviceId: metadata.deviceId || null,
    deviceName: metadata.deviceName,
    platform: metadata.platform,
    clientType: metadata.clientType,
    ipAddress: metadata.ipAddress,
    ipLocation,
    userAgent: metadata.userAgent,
    oauthClientId: input.oauthClientId || null,
    oauthTokenId: input.oauthTokenId || null,
    oauthGrantId: input.oauthGrantId || null,
    clientTokenHash: input.clientTokenHash || null,
    createdAt: now,
    lastActivityAt: now,
    revokedAt: null,
    updatedAt: now,
  });
  return (typeof (session as any)?.toObject === "function" ? (session as any).toObject() : session) as AuthSessionDoc;
}

function getAuthSessionMetadataFromInput(input: AuthSessionCreateInput): Required<AuthSessionMetadata> {
  const userAgent = clampText(input.userAgent, 512, "unknown");
  const clientType = normalizeClientType(input.clientType);
  return {
    deviceId: clampText(input.deviceId, 160, ""),
    deviceName: clampText(input.deviceName, 128, userAgent),
    platform: inferPlatform(clientType, input.platform, userAgent),
    clientType,
    ipAddress: clampText(input.ipAddress, 128, "unknown"),
    userAgent,
  };
}

export async function issueTrackedLoginToken(
  user: User,
  metadata: AuthSessionMetadata = {},
  links: TrackedLoginLinks = {},
): Promise<string> {
  const token = signLoginToken(user);
  await createAuthSession({
    ...metadata,
    userId: user.id,
    credential: token,
    credentialType: "jwt",
    authKind: "jwt",
    clientTokenHash: links.clientTokenHash,
  });
  return token;
}

export async function revokeAuthCredential(userId: string, credential: string): Promise<void> {
  await AuthSessionModel.updateOne(
    { userId, credentialHash: hashAuthCredential(credential), revokedAt: null },
    { $set: { revokedAt: new Date(), updatedAt: new Date() } },
  );
}

/**
 * G2-02: 撤销某用户全部有效会话（登出/改密/重置密码后调用）。
 * 连带撤销这些会话关联的 OAuth token 与扫码登录 client-token，
 * 复用 revokeAuthDevice 已有的连带逻辑，保证改密后旧会话整体失效。
 */
export async function revokeAllAuthSessions(userId: string): Promise<{ revoked: number }> {
  const now = new Date();
  const docs = (await AuthSessionModel.find({ userId, revokedAt: null }).lean()) as AuthSessionDoc[];
  if (docs.length === 0) return { revoked: 0 };
  const oauthTokenIds = docs.map((doc) => doc.oauthTokenId).filter((value): value is string => Boolean(value));
  const clientTokenHashes = docs
    .map((doc) => doc.clientTokenHash)
    .filter((value): value is string => Boolean(value));
  const result = await AuthSessionModel.updateMany(
    { userId, revokedAt: null },
    { $set: { revokedAt: now, updatedAt: now } },
  );
  if (oauthTokenIds.length) {
    await OAuthTokenModel.updateMany(
      { userId, tokenId: { $in: oauthTokenIds }, revokedAt: null },
      { $set: { revokedAt: now, updatedAt: now } },
    );
  }
  if (clientTokenHashes.length) {
    await revokeClientLoginTokensByHashes({ userId, tokenHashes: clientTokenHashes });
  }
  return { revoked: Number(result.modifiedCount || 0) };
}

export async function revokeAuthSessionsByOauthTokenIds(tokenIds: string[]): Promise<void> {
  if (tokenIds.length === 0) return;
  await AuthSessionModel.updateMany(
    { oauthTokenId: { $in: tokenIds }, revokedAt: null },
    { $set: { revokedAt: new Date(), updatedAt: new Date() } },
  );
}

export async function revokeAuthSessionsByClientTokenHashes(userId: string, tokenHashes: string[]): Promise<void> {
  if (tokenHashes.length === 0) return;
  await AuthSessionModel.updateMany(
    { userId, clientTokenHash: { $in: tokenHashes }, revokedAt: null },
    { $set: { revokedAt: new Date(), updatedAt: new Date() } },
  );
}

/**
 * 某张客户端令牌（`sml_`）名下最近一条会话记录的 IP 属地。
 * 风险分级轮换用它比对"这次轮换的属地与上一代签发时是不是同一个地方"。
 * 取不到（老会话没记、或属地查询失败）返回 null，调用方据此放弃属地这一路判断。
 */
export async function getAuthSessionIpLocation(userId: string, clientTokenHash: string): Promise<string | null> {
  const session = (await AuthSessionModel.findOne({ userId, clientTokenHash })
    .sort({ createdAt: -1 })
    .select("ipLocation")
    .lean()) as { ipLocation?: string } | null;
  return session?.ipLocation || null;
}

/**
 * 该账号**最近一条**会话的 IP 属地（不看凭据类型）。
 *
 * 登录成功后用它把属地补进账户 IP 信号：`createAuthSession` 刚刚已经查过并落库了一次，
 * 这里只读结果，避免在登录路径上再跑一次属地查询（那份查询要打 ipTelemetry 上游）。
 */
export async function getLatestAuthSessionIpLocation(userId: string): Promise<string | null> {
  const session = (await AuthSessionModel.findOne({ userId })
    .sort({ createdAt: -1 })
    .select("ipLocation")
    .lean()) as { ipLocation?: string } | null;
  return session?.ipLocation || null;
}

export async function assertActiveAuthSession(
  userId: string,
  credential: string,
  precomputedHash?: string,
): Promise<AuthSessionDoc> {
  const session = (await AuthSessionModel.findOne({
    userId,
    credentialHash: precomputedHash ?? hashAuthCredential(credential),
    revokedAt: null,
  }).lean()) as AuthSessionDoc | null;
  if (!session) {
    throw new AuthSessionError("会话不存在或已撤销", "SESSION_REVOKED");
  }
  return session;
}

export async function touchAuthSession(
  userId: string,
  credential: string,
  metadata: AuthSessionMetadata = {},
  precomputedHash?: string,
  /**
   * 调用方若刚刚用同一 credential 跑过 assertActiveAuthSession，把那份文档传进来即可
   * 省掉一次 Mongo findOne（已认证请求是最高频路径）。不传则保持原有的内部查询行为。
   */
  existingSession?: AuthSessionDoc | null,
): Promise<void> {
  const now = new Date();
  const normalized = getAuthSessionMetadataFromInput(metadata as AuthSessionCreateInput);
  const credentialHash = precomputedHash ?? hashAuthCredential(credential);
  const existing =
    existingSession !== undefined
      ? existingSession
      : ((await AuthSessionModel.findOne({ userId, credentialHash, revokedAt: null }).lean()) as AuthSessionDoc | null);
  if (!existing) throw new AuthSessionError("会话不存在或已撤销", "SESSION_REVOKED");
  const update: Record<string, unknown> = {
    lastActivityAt: now,
    updatedAt: now,
    ipAddress: normalized.ipAddress,
    userAgent: normalized.userAgent,
  };
  if (existing.ipAddress !== normalized.ipAddress) {
    update.ipLocation = await resolveIpLocation(normalized.ipAddress);
  }
  if (metadata.deviceName) update.deviceName = normalized.deviceName;
  if (metadata.platform) update.platform = normalized.platform;
  if (metadata.clientType) update.clientType = normalized.clientType;
  if (metadata.deviceId) update.deviceId = normalized.deviceId;
  await AuthSessionModel.updateOne(
    { userId, credentialHash, revokedAt: null },
    { $set: update },
  );
}

function toIso(value: Date | null | undefined): string | null {
  return value instanceof Date ? value.toISOString() : null;
}

export async function listAuthDevices(userId: string, currentCredential?: string): Promise<AuthDeviceView[]> {
  // 有界：只取最近活跃的会话用于设备分组，排序下推 Mongo，避免长期不清理的账号把全量读进内存。
  const docs = (await AuthSessionModel.find({ userId, revokedAt: null })
    .sort({ lastActivityAt: -1 })
    .limit(500)
    .lean()) as AuthSessionDoc[];
  const currentHash = currentCredential ? hashAuthCredential(currentCredential) : null;
  const groups = new Map<string, AuthDeviceView>();
  for (const doc of docs) {
    const current = doc.credentialHash === currentHash && !doc.revokedAt;
    const session: AuthSessionView = {
      sessionId: doc.sessionId,
      deviceKey: doc.deviceKey,
      deviceId: doc.deviceId,
      deviceName: doc.deviceName,
      platform: doc.platform,
      clientType: doc.clientType,
      recentActivityAt: doc.lastActivityAt.toISOString(),
      ip: doc.ipAddress,
      ipLocation: doc.ipLocation,
      current,
      revoked: Boolean(doc.revokedAt),
      authKind: doc.authKind,
      oauthClientId: doc.oauthClientId,
      createdAt: doc.createdAt.toISOString(),
      revokedAt: toIso(doc.revokedAt),
    };
    const group = groups.get(doc.deviceKey);
    if (!group) {
      groups.set(doc.deviceKey, {
        deviceKey: doc.deviceKey,
        deviceId: doc.deviceId,
        deviceName: doc.deviceName,
        platform: doc.platform,
        clientType: doc.clientType,
        recentActivityAt: session.recentActivityAt,
        ip: doc.ipAddress,
        ipLocation: doc.ipLocation,
        current,
        revoked: Boolean(doc.revokedAt),
        sessions: [session],
      });
      continue;
    }
    group.sessions.push(session);
    group.current ||= current;
    group.revoked = group.sessions.every((item) => item.revoked);
  }
  return [...groups.values()];
}

export async function revokeAuthDevice(userId: string, deviceKey: string, currentCredential?: string): Promise<{ revoked: number }> {
  const docs = (await AuthSessionModel.find({ userId, deviceKey }).lean()) as AuthSessionDoc[];
  if (docs.length === 0) throw new AuthSessionError("设备会话不存在", "SESSION_NOT_FOUND");
  const currentHash = currentCredential ? hashAuthCredential(currentCredential) : null;
  if (currentHash && docs.some((doc) => doc.credentialHash === currentHash && !doc.revokedAt)) {
    throw new AuthSessionError("当前会话不可撤销", "CURRENT_SESSION_PROTECTED");
  }
  const now = new Date();
  const activeDocs = docs.filter((doc) => !doc.revokedAt);
  if (activeDocs.length === 0) return { revoked: 0 };
  const oauthTokenIds = activeDocs.map((doc) => doc.oauthTokenId).filter((value): value is string => Boolean(value));
  const clientTokenHashes = activeDocs.map((doc) => doc.clientTokenHash).filter((value): value is string => Boolean(value));
  const result = await AuthSessionModel.updateMany(
    { userId, deviceKey, revokedAt: null },
    { $set: { revokedAt: now, updatedAt: now } },
  );
  if (oauthTokenIds.length) {
    await OAuthTokenModel.updateMany({ userId, tokenId: { $in: oauthTokenIds } }, { $set: { revokedAt: now, updatedAt: now } });
  }
  if (clientTokenHashes.length) {
    await revokeClientLoginTokensByHashes({ userId, tokenHashes: clientTokenHashes });
  }
  return { revoked: Number(result.modifiedCount || 0) };
}

import crypto from "node:crypto";
import type { AccountIdentityProvider } from "../../models/accountIdentityModel";
import {
  type AccountProviderProfile,
  type BindIdentityResult,
  bindProviderIdentityToUser,
  upsertIdentityForUser,
  type ProfileSyncOptions,
} from "../account/accountIdentityService";
import logger from "../../utils/logger";
import { type User, UserStorage } from "../../utils/userStorage";
import { issueTrackedLoginToken, type AuthSessionMetadata } from "./authSessionService";
import { AccountSuspendedError } from "./providerAuthErrors";
import { sharedStateStore } from "../infra/sharedStateStore";

const BIND_SESSION_TTL_MS = 5 * 60 * 1000;
const BIND_SESSION_PREFIX = "provider-bind:session:";
// 一个绑定会话允许的密码错误次数：只有 IP 级 loginLimiter 兜底时，
// 拿到一个有 5 分钟有效期的 bind token（URL fragment）就能持续试密；
// 计满即作废整个会话，逼攻击者重新走一遍第三方授权。
const MAX_BIND_PASSWORD_ATTEMPTS = 5;

interface ProviderBindSessionRecord {
  profile: AccountProviderProfile;
  expiresAt: number;
  failedAttempts: number;
}

export interface ProviderBindSessionView {
  sessionToken: string;
  provider: AccountIdentityProvider;
  providerLabel: string;
  providerEmail: string | null;
  providerUsername: string | null;
  avatarUrl: string | null;
  expiresAt: string;
}

export interface ProviderLoginPayload {
  token: string;
  user: {
    id: string;
    username: string;
    email: string;
    role: string;
    isTranslationEnabled?: boolean;
    translationAccessUntil?: string;
    accountStatus?: string;
  };
  isNewUser: false;
  provider: AccountIdentityProvider;
}

export interface ProviderBindConfirmResult extends Partial<ProviderLoginPayload> {
  success: true;
  status: BindIdentityResult["status"];
  provider: AccountIdentityProvider;
  account?: BindIdentityResult["account"];
  mergeToken?: string;
  mergePreview?: BindIdentityResult["mergePreview"];
  conflictReason?: string;
}

function sessionKey(token: string): string {
  return `${BIND_SESSION_PREFIX}${crypto.createHash("sha256").update(token).digest("hex")}`;
}

function providerLabel(provider: AccountIdentityProvider): string {
  return provider === "google" ? "Google" : "Linux.do";
}

function toSessionView(token: string, record: ProviderBindSessionRecord): ProviderBindSessionView {
  return {
    sessionToken: token,
    provider: record.profile.provider,
    providerLabel: providerLabel(record.profile.provider),
    providerEmail: record.profile.providerEmail || null,
    providerUsername: record.profile.providerUsername || null,
    avatarUrl: record.profile.avatarUrl || null,
    expiresAt: new Date(record.expiresAt).toISOString(),
  };
}

async function toLoginPayload(
  user: User,
  provider: AccountIdentityProvider,
  sessionMetadata: AuthSessionMetadata = {},
): Promise<ProviderLoginPayload> {
  return {
    token: await issueTrackedLoginToken(user, sessionMetadata),
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role,
      isTranslationEnabled: (user as any).isTranslationEnabled,
      translationAccessUntil: (user as any).translationAccessUntil,
      accountStatus: (user as any).accountStatus,
    },
    isNewUser: false,
    provider,
  };
}

export async function issueProviderBindSession(profile: AccountProviderProfile): Promise<ProviderBindSessionView> {
  const token = crypto.randomBytes(32).toString("base64url");
  const record: ProviderBindSessionRecord = {
    profile,
    expiresAt: Date.now() + BIND_SESSION_TTL_MS,
    failedAttempts: 0,
  };
  await sharedStateStore.set(sessionKey(token), record, BIND_SESSION_TTL_MS);

  return toSessionView(token, record);
}

export async function getProviderBindSessionView(sessionToken: string): Promise<ProviderBindSessionView | null> {
  const record = await sharedStateStore.get<ProviderBindSessionRecord>(sessionKey(sessionToken));
  if (!record || record.expiresAt <= Date.now()) {
    await sharedStateStore.delete(sessionKey(sessionToken));
    return null;
  }

  return toSessionView(sessionToken, record);
}

export async function createProviderLoginPayloadForUser(
  user: User,
  provider: AccountIdentityProvider,
  clientIp?: string,
  sessionMetadata: AuthSessionMetadata = {},
): Promise<ProviderLoginPayload> {
  const loginUpdates: Partial<User> = {
    lastLoginIp: clientIp || "unknown",
    lastLoginAt: new Date().toISOString(),
  };
  const updatedUser = (await UserStorage.updateUser(user.id, loginUpdates)) || {
    ...user,
    ...loginUpdates,
  };

  return toLoginPayload(updatedUser, provider, { ...sessionMetadata, ipAddress: sessionMetadata.ipAddress || clientIp });
}

export async function completeProviderLoginForBoundIdentity(params: {
  user: User;
  profile: AccountProviderProfile;
  clientIp?: string;
  sessionMetadata?: AuthSessionMetadata;
}): Promise<ProviderLoginPayload> {
  if ((params.user as any).accountStatus === "suspended") {
    // 封停专用类型：控制器映射成 403 + ACCOUNT_SUSPENDED（与密码登录同一契约）。
    throw new AccountSuspendedError();
  }

  await upsertIdentityForUser(params.user, params.profile);
  const refreshedUser = (await UserStorage.getUserById(params.user.id)) || params.user;
  return createProviderLoginPayloadForUser(refreshedUser, params.profile.provider, params.clientIp, params.sessionMetadata);
}

export async function confirmProviderBindSession(params: {
  sessionToken: string;
  identifier: string;
  password: string;
  acceptedTerms: boolean;
  syncProfile?: ProfileSyncOptions;
  clientIp?: string;
  userAgent?: string;
  path?: string;
  method?: string;
  requestId?: string;
}): Promise<ProviderBindConfirmResult> {
  return sharedStateStore.withLock(`${sessionKey(params.sessionToken)}:lock`, 60_000, async () => {
    if (!params.acceptedTerms) {
      throw new Error("请先同意服务条款、使用政策、服务专项条款和支持地区说明");
    }

    const record = await sharedStateStore.get<ProviderBindSessionRecord>(sessionKey(params.sessionToken));
    if (!record || record.expiresAt <= Date.now()) {
      await sharedStateStore.delete(sessionKey(params.sessionToken));
      throw new Error("第三方登录绑定会话已过期，请返回登录页重试");
    }

    const identifier = typeof params.identifier === "string" ? params.identifier.trim() : "";
    if (!identifier || !params.password) {
      throw new Error("请输入已有账号和密码");
    }

    const user = await UserStorage.authenticateUser(identifier, params.password);
    if (!user) {
      record.failedAttempts = (record.failedAttempts || 0) + 1;
      const remaining = MAX_BIND_PASSWORD_ATTEMPTS - record.failedAttempts;
      if (remaining <= 0) {
        await sharedStateStore.delete(sessionKey(params.sessionToken));
        throw new Error("密码尝试次数过多，请返回登录页重新发起第三方登录");
      }
      await sharedStateStore.set(sessionKey(params.sessionToken), record, Math.max(1, record.expiresAt - Date.now()));
      throw new Error(`用户名/邮箱或密码错误，还可尝试 ${remaining} 次`);
    }
    if ((user as any).accountStatus === "suspended") {
      throw new AccountSuspendedError();
    }

    const bindResult = await bindProviderIdentityToUser({
      targetUser: user,
      profile: record.profile,
      syncProfile: params.syncProfile,
      actor: {
        userId: user.id,
        username: user.username,
        role: user.role,
        ip: params.clientIp || "unknown",
        userAgent: params.userAgent,
        path: params.path,
        method: params.method,
        requestId: params.requestId,
      },
    });

    if (bindResult.status === "conflict") {
      logger.warn("[ProviderBind] 绑定目标账号已有同提供商身份", {
        userId: user.id,
        provider: record.profile.provider,
      });
      return {
        success: true,
        status: bindResult.status,
        provider: record.profile.provider,
        conflictReason: bindResult.conflictReason,
      };
    }

    const consumed = await sharedStateStore.consume<ProviderBindSessionRecord>(sessionKey(params.sessionToken));
    if (!consumed) throw new Error("第三方登录绑定会话已过期，请返回登录页重试");
    const refreshedUser = (await UserStorage.getUserById(user.id)) || user;
    const loginPayload = await createProviderLoginPayloadForUser(
      refreshedUser,
      record.profile.provider,
      params.clientIp,
      {
        ipAddress: params.clientIp,
        userAgent: params.userAgent,
      },
    );

    return {
      success: true,
      status: bindResult.status,
      account: bindResult.account,
      mergeToken: bindResult.mergeToken,
      mergePreview: bindResult.mergePreview,
      ...loginPayload,
    };
  });
}

export function buildProviderBindPageRedirect(frontendCallbackUrl: string, sessionToken: string): string {
  // G2-38: sessionToken 放 URL fragment，避免进入浏览器历史 / Referer / 日志。
  const url = new URL(frontendCallbackUrl);
  url.pathname = "/auth/provider/bind";
  url.search = "";
  url.hash = new URLSearchParams({ sessionToken }).toString();
  return url.toString();
}

export async function resetProviderBindSessionsForTests(): Promise<void> {
  await sharedStateStore.deleteByPrefix(BIND_SESSION_PREFIX);
}

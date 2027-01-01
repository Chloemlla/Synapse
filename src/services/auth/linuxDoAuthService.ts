import crypto from "node:crypto";
import axios from "axios";
import { config } from "../../config/config";
import logger from "../../utils/logger";
import { sharedStateStore } from "../infra/sharedStateStore";
import { type AuthSessionMetadata } from "./authSessionService";
import { UserStorage } from "../../utils/userStorage";
import {
  bindProviderIdentityToUser,
  buildProviderBindRedirect,
  findUserByProviderIdentity,
} from "../account/accountIdentityService";
import {
  buildProviderBindPageRedirect,
  completeProviderLoginForBoundIdentity,
  issueProviderBindSession,
} from "./providerBindSessionService";

export type LinuxDoAuthIntent = "login" | "register" | "bind";
export type LinuxDoAuthClient = "web" | "synapse-android";

export interface LinuxDoConfigSummary {
  enabled: boolean;
  clientIdConfigured: boolean;
  callbackUrl: string;
  frontendCallbackUrl: string;
  discoveryUrl: string;
  scopes: string;
}

export interface LinuxDoNormalizedProfile {
  id: string;
  username: string;
  displayName?: string;
  email?: string;
  avatarUrl?: string;
  raw: unknown;
}

export interface LinuxDoExchangePayload {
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
  isNewUser: boolean;
  provider: "linuxdo";
}

export interface LinuxDoDiscoveryDocument {
  issuer?: string;
  authorization_endpoint?: string;
  token_endpoint?: string;
  userinfo_endpoint?: string;
  jwks_uri?: string;
  scopes_supported?: string[];
  code_challenge_methods_supported?: string[];
}

interface ResolvedLinuxDoDiscoveryDocument extends LinuxDoDiscoveryDocument {
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint: string;
}

interface LinuxDoStateRecord {
  intent: LinuxDoAuthIntent;
  codeVerifier: string;
  expiresAt: number;
  bindTargetUserId?: string;
  client: LinuxDoAuthClient;
}

interface LinuxDoTicketRecord {
  payload: LinuxDoExchangePayload;
  expiresAt: number;
}

interface LinuxDoDiscoveryCacheRecord {
  document: ResolvedLinuxDoDiscoveryDocument;
  expiresAt: number;
}

const STATE_TTL_MS = 10 * 60 * 1000;
// Keep tickets long enough for App Link failure + manual paste / custom-scheme handoff.
const TICKET_TTL_MS = 3 * 60 * 1000;
const DISCOVERY_TTL_MS = 60 * 60 * 1000;
// OAuth state / 登录 ticket 都是「短期 + 必须跨实例可见」：落在 sharedStateStore（TTL 即过期，
// 容量由存储层自己兜），不再用进程内 Map——否则回调打到另一台实例就 state 无效。
const OAUTH_STATE_KEY_PREFIX = "linuxdo:oauth-state:";
const LOGIN_TICKET_KEY_PREFIX = "linuxdo:login-ticket:";
const TRUSTED_LINUXDO_DISCOVERY_URL = "https://connect.linux.do/.well-known/openid-configuration";
const TRUSTED_LINUXDO_OAUTH_HOSTS = new Set(["connect.linux.do"]);
const LINUXDO_FRONTEND_CALLBACK_PATH = "/auth/linuxdo/callback";
const SYNAPSE_ANDROID_APP_DEEP_LINK = "synapse://linuxdo-callback";
const RESERVED_USERNAMES = new Set(["admin", "administrator", "root", "system", "test"]);

let discoveryCache: LinuxDoDiscoveryCacheRecord | null = null;

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function firstString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed) {
        return trimmed;
      }
    }

    if (typeof value === "number" && Number.isFinite(value)) {
      return String(value);
    }
  }

  return undefined;
}

function toBase64Url(input: Buffer): string {
  return input.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function createPkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = toBase64Url(crypto.randomBytes(64));
  const codeChallenge = toBase64Url(crypto.createHash("sha256").update(codeVerifier).digest());

  return { codeVerifier, codeChallenge };
}

function normalizeTrustedLinuxDoOAuthUrl(rawUrl: unknown, label: string): string {
  const urlValue = firstString(rawUrl);
  if (!urlValue) {
    throw new Error(`Linux.do ${label} is missing or invalid`);
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(urlValue);
  } catch (_error) {
    throw new Error(`Linux.do ${label} must be a valid HTTPS URL`);
  }

  if (parsedUrl.protocol !== "https:") {
    throw new Error(`Linux.do ${label} must use HTTPS`);
  }

  if (parsedUrl.username || parsedUrl.password) {
    throw new Error(`Linux.do ${label} must not include embedded credentials`);
  }

  if (parsedUrl.port && parsedUrl.port !== "443") {
    throw new Error(`Linux.do ${label} must use the default HTTPS port`);
  }

  if (!TRUSTED_LINUXDO_OAUTH_HOSTS.has(parsedUrl.hostname.toLowerCase())) {
    throw new Error(`Linux.do ${label} must use an approved Linux.do host`);
  }

  parsedUrl.hash = "";
  return parsedUrl.toString();
}

function normalizeLinuxDoDiscoveryDocument(document: LinuxDoDiscoveryDocument): ResolvedLinuxDoDiscoveryDocument {
  return {
    ...document,
    authorization_endpoint: normalizeTrustedLinuxDoOAuthUrl(document.authorization_endpoint, "authorization endpoint"),
    token_endpoint: normalizeTrustedLinuxDoOAuthUrl(document.token_endpoint, "token endpoint"),
    userinfo_endpoint: normalizeTrustedLinuxDoOAuthUrl(document.userinfo_endpoint, "userinfo endpoint"),
  };
}

export function buildLinuxDoAvatarUrl(value?: string): string | undefined {
  const rawValue = firstString(value);
  if (!rawValue) {
    return undefined;
  }

  if (/^https?:\/\//i.test(rawValue)) {
    return rawValue;
  }

  if (rawValue.startsWith("//")) {
    return `https:${rawValue}`;
  }

  if (rawValue.includes("{size}")) {
    return `${config.linuxdo.forumBaseUrl}${rawValue.replace("{size}", "256")}`;
  }

  if (rawValue.startsWith("/")) {
    return `${config.linuxdo.forumBaseUrl}${rawValue}`;
  }

  return rawValue;
}

export function sanitizeLinuxDoUsername(rawUsername: string | undefined, fallbackId: string): string {
  const fallback = `linuxdo_${fallbackId}`.slice(0, 20);
  const normalized =
    (rawUsername || fallback)
      .replace(/[^a-zA-Z0-9_]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 20) || fallback;

  let candidate = normalized;

  if (candidate.length < 3) {
    candidate = `ld_${fallbackId}`.replace(/[^a-zA-Z0-9_]+/g, "_").slice(0, 20);
  }

  if (RESERVED_USERNAMES.has(candidate.toLowerCase())) {
    candidate = `${candidate.slice(0, 17)}_ld`.slice(0, 20);
  }

  if (candidate.length < 3) {
    candidate = `linuxdo_${fallbackId}`.slice(0, 20);
  }

  return candidate;
}

export function normalizeLinuxDoProfile(rawProfile: unknown): LinuxDoNormalizedProfile {
  const root = asObject(rawProfile);
  const source = asObject(root.user ?? rawProfile);

  const id = firstString(source.id, source.sub, source.userId, source.user_id);
  if (!id) {
    throw new Error("Linux.do 用户资料缺少稳定用户 ID");
  }

  const username = sanitizeLinuxDoUsername(
    firstString(source.username, source.login, source.name, source.nickname),
    id,
  );

  return {
    id,
    username,
    displayName: firstString(source.name, source.display_name, source.nickname),
    email: firstString(source.email),
    avatarUrl: buildLinuxDoAvatarUrl(firstString(source.avatar_url, source.avatar, source.avatar_template)),
    raw: rawProfile,
  };
}

/**
 * Always return the SPA callback URL. Runtime/admin config sometimes stores the
 * backend OAuth redirect_uri under frontendCallbackUrl; sending browsers there
 * creates a 302 loop and burns the Linux.do callback rate limit (HTTP 429).
 */
export function resolveLinuxDoFrontendCallbackUrl(): string {
  const fallbackOrigin = (() => {
    try {
      return new URL(config.linuxdo.callbackUrl).origin;
    } catch {
      try {
        return new URL(config.baseUrl).origin;
      } catch {
        return "https://chloemlla.com";
      }
    }
  })();

  try {
    const frontendCallbackUrl = new URL(config.linuxdo.frontendCallbackUrl);
    // Preserve configured origin (frontend host) but always land on the SPA path.
    // Backend OAuth redirect_uri is never a valid browser completion target.
    frontendCallbackUrl.pathname = LINUXDO_FRONTEND_CALLBACK_PATH;
    frontendCallbackUrl.search = "";
    frontendCallbackUrl.hash = "";
    return frontendCallbackUrl.toString();
  } catch {
    return `${fallbackOrigin}${LINUXDO_FRONTEND_CALLBACK_PATH}`;
  }
}

export function parseLinuxDoAuthClient(value: unknown): LinuxDoAuthClient {
  return value === "synapse-android" ? "synapse-android" : "web";
}

/**
 * Preferred completion target for a Linux.do ticket exchange.
 *
 * Always land on the SPA HTTPS callback first. For Synapse Android, the SPA
 * page then hands off to `synapse://linuxdo-callback` without consuming the
 * one-time ticket, so return works even when HTTPS App Links verification is 0.
 */
export function buildLinuxDoAppDeepLink(
  params: Record<string, string | undefined | null> = {},
): string {
  const deepLink = new URL(SYNAPSE_ANDROID_APP_DEEP_LINK);
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === "string" && value.trim()) {
      deepLink.searchParams.set(key, value);
    }
  }
  deepLink.searchParams.set("client", "synapse-android");
  return deepLink.toString();
}

export function buildLinuxDoCompletionRedirect(
  params: Record<string, string | undefined | null> = {},
  client: LinuxDoAuthClient = "web",
): string {
  // G2-38: 一次性 ticket 改放 URL fragment（不进 Referer、不上服务端日志），
  // 前端 /auth/linuxdo/callback 需从 location.hash 读取 ticket。
  const { ticket, ...queryParams } = params;
  const redirectUrl = buildLinuxDoFrontendRedirect({
    ...queryParams,
    client: client === "synapse-android" ? "synapse-android" : params.client ?? "web",
  });
  if (typeof ticket === "string" && ticket.trim()) {
    const parsed = new URL(redirectUrl);
    parsed.hash = new URLSearchParams({ ticket }).toString();
    return parsed.toString();
  }
  return redirectUrl;
}

export function buildLinuxDoFrontendRedirect(
  params: Record<string, string | undefined | null> = {},
): string {
  const redirectUrl = new URL(resolveLinuxDoFrontendCallbackUrl());
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === "string" && value.trim()) {
      redirectUrl.searchParams.set(key, value);
    }
  }
  return redirectUrl.toString();
}

async function fetchLinuxDoDiscoveryDocument(): Promise<ResolvedLinuxDoDiscoveryDocument> {
  if (firstString(config.linuxdo.discoveryUrl) && config.linuxdo.discoveryUrl !== TRUSTED_LINUXDO_DISCOVERY_URL) {
    logger.warn("[Linux.do Auth] Ignoring custom discovery URL and using trusted default", {
      configuredDiscoveryUrl: config.linuxdo.discoveryUrl,
    });
  }

  const response = await axios.get(TRUSTED_LINUXDO_DISCOVERY_URL, {
    headers: {
      Accept: "application/json",
    },
    timeout: 10000,
  });

  const document = response.data;
  if (!document || typeof document !== "object") {
    throw new Error("Linux.do 发现文档缺少必要端点");
  }

  return normalizeLinuxDoDiscoveryDocument(document as LinuxDoDiscoveryDocument);
}

export async function getLinuxDoDiscoveryDocument(): Promise<ResolvedLinuxDoDiscoveryDocument> {
  if (discoveryCache && discoveryCache.expiresAt > Date.now()) {
    return discoveryCache.document;
  }

  const document = await fetchLinuxDoDiscoveryDocument();
  discoveryCache = {
    document,
    expiresAt: Date.now() + DISCOVERY_TTL_MS,
  };

  return document;
}

async function exchangeAuthorizationCode(params: {
  code: string;
  codeVerifier: string;
  tokenEndpoint: string;
}): Promise<string> {
  const tokenEndpoint = normalizeTrustedLinuxDoOAuthUrl(params.tokenEndpoint, "token endpoint");
  const payload = new URLSearchParams({
    grant_type: "authorization_code",
    code: params.code,
    redirect_uri: config.linuxdo.callbackUrl,
    code_verifier: params.codeVerifier,
  });

  const tokenResponse = await axios.post(tokenEndpoint, payload.toString(), {
    auth: {
      username: config.linuxdo.clientId,
      password: config.linuxdo.clientSecret,
    },
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    timeout: 10000,
  });

  const accessToken = firstString(asObject(tokenResponse.data).access_token);
  if (!accessToken) {
    throw new Error("Linux.do 令牌端点未返回 access_token");
  }

  return accessToken;
}

async function fetchLinuxDoUserProfile(accessToken: string, userinfoEndpoint: string): Promise<unknown> {
  const trustedUserinfoEndpoint = normalizeTrustedLinuxDoOAuthUrl(userinfoEndpoint, "userinfo endpoint");
  const userResponse = await axios.get(trustedUserinfoEndpoint, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
    },
    timeout: 10000,
  });

  return userResponse.data;
}

// G2-03: 已删除死代码 upsertLinuxDoUser（旧的「按邮箱静默并号」实现）。
// Linux.do 登录已统一走 completeLinuxDoAuthorization → issueProviderBindSession 的安全绑定路径。

function createLinuxDoErrorRedirect(message: string, code?: string): string {
  return buildLinuxDoFrontendRedirect(code ? { error: message, code } : { error: message });
}

export function getLinuxDoConfigSummary(): LinuxDoConfigSummary {
  return {
    enabled: isLinuxDoAuthEnabled(),
    clientIdConfigured: Boolean(config.linuxdo.clientId),
    callbackUrl: config.linuxdo.callbackUrl,
    frontendCallbackUrl: resolveLinuxDoFrontendCallbackUrl(),
    discoveryUrl: config.linuxdo.discoveryUrl,
    scopes: config.linuxdo.scopes,
  };
}

export function isLinuxDoAuthEnabled(): boolean {
  return Boolean(
    config.linuxdo.clientId &&
      config.linuxdo.clientSecret &&
      config.linuxdo.callbackUrl &&
      config.linuxdo.frontendCallbackUrl,
  );
}

export async function createLinuxDoAuthorizationUrl(
  intent: LinuxDoAuthIntent,
  options: { bindTargetUserId?: string; client?: LinuxDoAuthClient } = {},
): Promise<string> {
  if (!isLinuxDoAuthEnabled()) {
    throw new Error("Linux.do 登录未配置");
  }

  if (intent === "bind" && !options.bindTargetUserId) {
    throw new Error("缺少 Linux.do 绑定目标用户");
  }

  const discoveryDocument = await getLinuxDoDiscoveryDocument();
  const state = crypto.randomBytes(24).toString("hex");
  const { codeVerifier, codeChallenge } = createPkcePair();
  const client = options.client ?? "web";

  await sharedStateStore.set<LinuxDoStateRecord>(
    `${OAUTH_STATE_KEY_PREFIX}${state}`,
    {
      intent,
      codeVerifier,
      expiresAt: Date.now() + STATE_TTL_MS,
      bindTargetUserId: options.bindTargetUserId,
      client,
    },
    STATE_TTL_MS,
  );

  const params = new URLSearchParams({
    client_id: config.linuxdo.clientId,
    response_type: "code",
    response_mode: "form_post",
    redirect_uri: config.linuxdo.callbackUrl,
    scope: config.linuxdo.scopes,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
  });

  return `${discoveryDocument.authorization_endpoint}?${params.toString()}`;
}

async function consumeLinuxDoState(state: string): Promise<{
  intent: LinuxDoAuthIntent;
  codeVerifier: string;
  bindTargetUserId?: string;
  client: LinuxDoAuthClient;
}> {
  // 原子取出（消费即删除）：多实例下同一个 state 只可能被一次回调兑换成功。
  const record = await sharedStateStore.consume<LinuxDoStateRecord>(`${OAUTH_STATE_KEY_PREFIX}${state}`);

  if (!record) {
    throw new Error("Linux.do 登录状态无效或已过期");
  }

  if (record.expiresAt <= Date.now()) {
    throw new Error("Linux.do 登录状态无效或已过期");
  }

  return {
    intent: record.intent,
    codeVerifier: record.codeVerifier,
    bindTargetUserId: record.bindTargetUserId,
    client: record.client || "web",
  };
}

export async function issueLinuxDoLoginTicket(payload: LinuxDoExchangePayload): Promise<string> {
  const ticket = crypto.randomBytes(24).toString("hex");
  await sharedStateStore.set<LinuxDoTicketRecord>(
    `${LOGIN_TICKET_KEY_PREFIX}${ticket}`,
    {
      payload,
      expiresAt: Date.now() + TICKET_TTL_MS,
    },
    TICKET_TTL_MS,
  );

  return ticket;
}

export async function consumeLinuxDoLoginTicket(ticket: string): Promise<LinuxDoExchangePayload | null> {
  const record = await sharedStateStore.consume<LinuxDoTicketRecord>(`${LOGIN_TICKET_KEY_PREFIX}${ticket}`);

  if (!record || record.expiresAt <= Date.now()) {
    return null;
  }

  return record.payload;
}

export async function completeLinuxDoAuthorization(params: {
  code: string;
  state: string;
  clientIp?: string;
  sessionMetadata?: AuthSessionMetadata;
}): Promise<{
  redirectUrl: string;
  payload?: LinuxDoExchangePayload;
}> {
  const { code, state, clientIp, sessionMetadata } = params;

  if (!isLinuxDoAuthEnabled()) {
    throw new Error("Linux.do 登录未配置");
  }

  const { intent, codeVerifier, bindTargetUserId, client } = await consumeLinuxDoState(state);
  const discoveryDocument = await getLinuxDoDiscoveryDocument();
  const accessToken = await exchangeAuthorizationCode({
    code,
    codeVerifier,
    tokenEndpoint: discoveryDocument.token_endpoint,
  });
  const rawProfile = await fetchLinuxDoUserProfile(accessToken, discoveryDocument.userinfo_endpoint);
  const normalizedProfile = normalizeLinuxDoProfile(rawProfile);

  if (intent === "bind") {
    if (!bindTargetUserId) {
      throw new Error("缺少 Linux.do 绑定目标用户");
    }

    const targetUser = await UserStorage.getUserById(bindTargetUserId);
    if (!targetUser) {
      throw new Error("绑定目标用户不存在");
    }

    const bindResult = await bindProviderIdentityToUser({
      targetUser,
      profile: {
        provider: "linuxdo",
        providerUserId: normalizedProfile.id,
        providerEmail: normalizedProfile.email,
        providerUsername: normalizedProfile.username,
        avatarUrl: normalizedProfile.avatarUrl,
      },
      actor: {
        userId: targetUser.id,
        username: targetUser.username,
        role: targetUser.role,
        ip: clientIp || "unknown",
        path: "/api/auth/linuxdo/callback",
        method: "GET|POST",
      },
    });

    logger.info("[Linux.do Auth] OAuth bind callback completed", {
      userId: targetUser.id,
      username: targetUser.username,
      status: bindResult.status,
      usedPkce: true,
    });

    return {
      redirectUrl: buildProviderBindRedirect({
        status: bindResult.status,
        mergeToken: bindResult.mergeToken,
      }),
    };
  }

  const providerProfile = {
    provider: "linuxdo",
    providerUserId: normalizedProfile.id,
    providerEmail: normalizedProfile.email,
    providerUsername: normalizedProfile.username,
    avatarUrl: normalizedProfile.avatarUrl,
  } as const;
  const boundUser =
    (await findUserByProviderIdentity("linuxdo", normalizedProfile.id)) ||
    (await UserStorage.getUserByLinuxDoId(normalizedProfile.id));

  if (!boundUser) {
    const session = await issueProviderBindSession(providerProfile);
    logger.info("[Linux.do Auth] OAuth callback requires existing account binding", {
      providerUserId: normalizedProfile.id,
      intent,
      usedPkce: true,
      scopes: config.linuxdo.scopes,
    });

    return {
      redirectUrl: buildProviderBindPageRedirect(resolveLinuxDoFrontendCallbackUrl(), session.sessionToken),
    };
  }

  const providerLoginPayload = await completeProviderLoginForBoundIdentity({
    user: boundUser,
    profile: providerProfile,
    clientIp,
    sessionMetadata: {
      ...sessionMetadata,
      clientType: client === "synapse-android" ? "Synapse-Client" : sessionMetadata?.clientType,
    },
  });
  const payload: LinuxDoExchangePayload = {
    ...providerLoginPayload,
    provider: "linuxdo",
  };
  const ticket = await issueLinuxDoLoginTicket(payload);
  logger.info("[Linux.do Auth] OAuth callback completed", {
    userId: providerLoginPayload.user.id,
    username: providerLoginPayload.user.username,
    intent,
    isNewUser: false,
    usedPkce: true,
    scopes: config.linuxdo.scopes,
  });

  return {
    redirectUrl: buildLinuxDoCompletionRedirect(
      {
        ticket,
        intent,
        client,
      },
      client,
    ),
    payload,
  };
}

export function getLinuxDoErrorRedirect(message: string, code?: string): string {
  return createLinuxDoErrorRedirect(message, code);
}

export function resetLinuxDoAuthStateForTests(): void {
  // state / ticket 现在落 sharedStateStore：测试只清进程内存层（Redis/Mongo 不在测试环境里）。
  sharedStateStore.clearMemory();
  discoveryCache = null;
}

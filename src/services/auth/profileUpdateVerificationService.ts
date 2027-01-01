import crypto from "node:crypto";
import { config } from "../../config/config";
import logger from "../../utils/logger";
import { SharedStateLockedError, sharedStateStore } from "../infra/sharedStateStore";

export type ProfileVerificationMethod = "password" | "totp" | "passkey";

export interface ProfileVerificationBinding {
  /** 签发时/使用时看到的客户端 IP（用于同会话异地重放的判定）。 */
  ipAddress?: string;
  /** 签发时/使用时看到的 UA 原文（内部会摘要后写入令牌）。 */
  userAgent?: string;
}

export interface ProfileVerificationSession {
  token: string;
  userId: string;
  method: ProfileVerificationMethod;
  createdAt: number;
  expiresAt: number;
  /** 签发时的 UA 摘要与 IP（仅供守卫层做绑定比对与异地判定）。 */
  userAgentHash?: string;
  issuedIp?: string;
}

interface PendingEmailChangeChallenge {
  challengeId: string;
  userId: string;
  newEmail: string;
  code: string;
  createdAt: number;
  expiresAt: number;
  lastSentAt: number;
  attempts: number;
}

// 安全会话 TTL 不再写死：由运行时可配 `securitySession.ttlSeconds` 决定（RC-40：3～5 分钟）。
// 保留一个默认值供配置不可用时使用（与 runtimeConfigDefaults 一致）。
const DEFAULT_PROFILE_VERIFICATION_TTL_MS = 300 * 1000;
const EMAIL_CHANGE_CODE_TTL_MS = 10 * 60 * 1000;
const EMAIL_CHANGE_RESEND_INTERVAL_MS = 60 * 1000;
const MAX_EMAIL_CHANGE_ATTEMPTS = 5;

/**
 * 安全会话与邮箱变更验证码的存储与校验。
 *
 * 改造要点（见 docs/audit/audit-2026-10-01-storage-responsibility.md §四 S1）：
 *  - **令牌自包含**：`v2.<base64url(payload)>.<base64url(hmac)>`，payload 带 userId / method /
 *    签发时间 / 过期时间。校验是纯 HMAC + 时间比较，因此跨实例、跨重启都成立，
 *    不再依赖「签发它的那个进程还记得」；
 *  - **撤销走共享水位**：同一用户重新建立会话、或显式结束会话时，往 sharedStateStore 写一个
 *    撤销水位（`security-session:revoked:<userId>`），全局结束写 `…:revoked:global`。
 *    校验是同步的（敏感操作守卫链是同步 API），所以本地保留一份水位缓存，
 *    按需异步刷新（`REVOCATION_REFRESH_MS`，即跨实例撤销的收敛窗口 ≤ 该值）；
 *  - **邮箱变更验证码**落 sharedStateStore（TTL 即过期），不再散在进程内存里。
 */

const TOKEN_VERSION = "v3";
/** AES-256-GCM 参数：12 字节 IV（NIST 推荐）+ 16 字节认证标签。 */
const GCM_IV_LENGTH = 12;
const GCM_TAG_LENGTH = 16;
const REVOCATION_KEY_PREFIX = "security-session:revoked:";
const GLOBAL_REVOCATION_KEY = "security-session:revoked:global";
// 水位只需要活过一个会话 TTL：10 分钟之后再老的令牌本身也已过期。
const REVOCATION_KEY_TTL_MS = 30 * 60 * 1000;
// 跨实例撤销的收敛窗口：本地水位缓存的刷新间隔。
const REVOCATION_REFRESH_MS = 2_000;
const REVOCATION_CACHE_MAX_ENTRIES = 10_000;

const EMAIL_CHALLENGE_KEY_PREFIX = "email-change:challenge:";

interface RevocationCacheEntry {
  watermark: number;
  fetchedAt: number;
}

interface TokenPayload {
  u: string;
  /** 验证方式编码（0=password / 1=totp / 2=passkey）：令牌内不出现明文方式名。 */
  m: number;
  iat: number;
  exp: number;
  j: string;
  /**
   * RC-41（裁决二）：UA 摘要与签发 IP。写在**签过名的 payload** 里 ⇒ 不需要额外存储，
   * 且跨实例/重启都成立（本令牌本来就是自包含设计）。
   * `ua` 用 sha256 前后 32 位十六进制（不存明文 UA，避免多一份可关联的指纹）。
   */
  ua?: string;
  ip?: string;
}

/** 验证方式 ↔ 令牌内数字编码，只在这一层做映射。 */
const METHOD_CODES: Record<ProfileVerificationMethod, number> = { password: 0, totp: 1, passkey: 2 };
const METHOD_BY_CODE: Record<number, ProfileVerificationMethod> = { 0: "password", 1: "totp", 2: "passkey" };

/** 本地撤销水位缓存：同步校验的唯一依据，由 sharedStateStore 异步刷新。 */
const revocationCache = new Map<string, RevocationCacheEntry>();
const inFlightRefreshes = new Set<string>();

/** JWT_SECRET 缺失时的进程内兑底签名键（仅开发环境，不跨实例/跨重启）。 */
let processScopedKey: Buffer | null = null;

/** 子密钥派生的固定盐与迭代数（确定性：同一 JWT_SECRET 必得同一子密钥）。 */
const SUBKEY_SALT = "synapse:security-session:v2";
const SUBKEY_ITERATIONS = 150_000;
const SUBKEY_LENGTH = 32;
let cachedSigningKey: Buffer | null = null;

function signingKey(): Buffer {
  if (cachedSigningKey) return cachedSigningKey;

  const secret = typeof config.jwtSecret === "string" && config.jwtSecret ? config.jwtSecret : "";
  if (!secret) {
    // 开发环境没配 JWT_SECRET 时退化为进程内随机密钥：令牌不再跨实例/跨重启有效，
    // 但不会静默削弱签名强度。生产启动诊断会拦住缺失的 JWT_SECRET。
    if (!processScopedKey) {
      processScopedKey = crypto.randomBytes(SUBKEY_LENGTH);
      logger.warn("[SecuritySession] JWT_SECRET 缺失，安全会话令牌仅在当前进程内有效");
    }
    cachedSigningKey = processScopedKey;
    return cachedSigningKey;
  }

  // 不跨协议复用同一把密钥：从 JWT_SECRET 派生独立用途的子密钥。
  // 用 PBKDF2（固定盐 + 高迭代）而不是裸 SHA-256：这是标准的密钥派生写法，
  // 派生结果只用作 HMAC 子密钥，不作口令存储。
  cachedSigningKey = crypto.pbkdf2Sync(
    `security-session\u0000${secret}`,
    SUBKEY_SALT,
    SUBKEY_ITERATIONS,
    SUBKEY_LENGTH,
    "sha256",
  );
  return cachedSigningKey;
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

/**
 * 令牌封装：AES-256-GCM 密封（认证加密）而不是 HMAC 签名。
 *
 * 两个原因：
 *  1. 负载（含 userId / 签发时间）不外泄：令牌落日志/浏览器 localStorage 时只有密文；
 *  2. 语义上这是「用一个派生密钥密封一段短期状态」，不是「哈希口令」。
 *     之前的 HMAC-SHA256 写法被 `js/insufficient-password-hash` 误判为「弱哈希口令」
 *     （它的启发式把 createProfileVerificationSession 当作口令来源，见 CodeQL 告警 1247），
 *     换成 AEAD 后既没有弱哈希语义，也保住了完整性与防篡改（GCM tag 校验）。
 */
function sealToken(payload: TokenPayload): string {
  const iv = crypto.randomBytes(GCM_IV_LENGTH);
  const cipher = crypto.createCipheriv("aes-256-gcm", signingKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [TOKEN_VERSION, base64UrlEncode(iv), base64UrlEncode(tag), base64UrlEncode(ciphertext)].join(".");
}

function openToken(token: string): TokenPayload | null {
  if (typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== TOKEN_VERSION) return null;

  const [, ivPart, tagPart, ciphertextPart] = parts;
  let plaintext: string;
  try {
    const iv = Buffer.from(ivPart, "base64url");
    const tag = Buffer.from(tagPart, "base64url");
    if (iv.length !== GCM_IV_LENGTH || tag.length !== GCM_TAG_LENGTH) return null;

    const decipher = crypto.createDecipheriv("aes-256-gcm", signingKey(), iv);
    decipher.setAuthTag(tag);
    plaintext = Buffer.concat([
      decipher.update(Buffer.from(ciphertextPart, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    // 任何字节被动过（含 tag 不匹配）都会抛在这里：直接当无效令牌。
    return null;
  }

  try {
    const parsed = JSON.parse(plaintext) as Partial<TokenPayload>;
    if (typeof parsed.u !== "string" || !parsed.u) return null;
    if (typeof parsed.m !== "number" || !METHOD_BY_CODE[parsed.m]) return null;
    if (typeof parsed.iat !== "number" || !Number.isFinite(parsed.iat)) return null;
    if (typeof parsed.exp !== "number" || !Number.isFinite(parsed.exp)) return null;
    return {
      u: parsed.u,
      m: parsed.m,
      iat: parsed.iat,
      exp: parsed.exp,
      j: typeof parsed.j === "string" ? parsed.j : "",
      // RC-41 裁决二：`ua`/`ip` 必须从密文里还原出来，否则 validate 里的 UA 绑定与
      // 异地判定永远看不到它们（写入时存了、读取时丢掉 = 绑定形同虚设）。
      ua: typeof parsed.ua === "string" && parsed.ua ? parsed.ua : undefined,
      ip: typeof parsed.ip === "string" && parsed.ip ? parsed.ip : undefined,
    };
  } catch {
    return null;
  }
}

function pruneRevocationCache(now = Date.now()): void {
  for (const [key, entry] of revocationCache.entries()) {
    if (now - entry.fetchedAt > REVOCATION_KEY_TTL_MS) revocationCache.delete(key);
  }
  if (revocationCache.size > REVOCATION_CACHE_MAX_ENTRIES) {
    const ordered = [...revocationCache.entries()].sort((a, b) => a[1].fetchedAt - b[1].fetchedAt);
    for (const [key] of ordered.slice(0, revocationCache.size - REVOCATION_CACHE_MAX_ENTRIES)) {
      revocationCache.delete(key);
    }
  }
}

/** 同步读本地水位；缓存缺失/过期时顺带触发一次异步刷新（本次仍用现有值判定）。 */
function cachedWatermark(cacheKey: string): number {
  const now = Date.now();
  const entry = revocationCache.get(cacheKey);
  if (!entry || now - entry.fetchedAt > REVOCATION_REFRESH_MS) {
    scheduleRevocationRefresh(cacheKey);
  }
  return entry?.watermark ?? 0;
}

function scheduleRevocationRefresh(cacheKey: string): void {
  if (inFlightRefreshes.has(cacheKey)) return;
  inFlightRefreshes.add(cacheKey);
  void sharedStateStore
    .get<number>(cacheKey)
    .then((value) => {
      const watermark = typeof value === "number" && Number.isFinite(value) ? value : 0;
      const previous = revocationCache.get(cacheKey);
      // 水位只增不减：并发刷新时不能被更旧的值覆盖。
      if (!previous || watermark >= previous.watermark) {
        revocationCache.set(cacheKey, { watermark, fetchedAt: Date.now() });
      } else {
        revocationCache.set(cacheKey, { watermark: previous.watermark, fetchedAt: Date.now() });
      }
      pruneRevocationCache();
    })
    .catch((error) => {
      logger.warn("[SecuritySession] 刷新撤销水位失败，本次沿用本地水位", {
        cacheKey,
        error: error instanceof Error ? error.message : String(error),
      });
    })
    .finally(() => {
      inFlightRefreshes.delete(cacheKey);
    });
}

/** 写撤销水位：本地立即生效（同步校验马上能看到），共享层写穿让其它实例在刷新窗口内收敛。 */
function setWatermark(cacheKey: string, watermark: number): void {
  const previous = revocationCache.get(cacheKey);
  const next = Math.max(watermark, previous?.watermark ?? 0);
  revocationCache.set(cacheKey, { watermark: next, fetchedAt: Date.now() });
  pruneRevocationCache();
  void sharedStateStore
    .set(cacheKey, next, REVOCATION_KEY_TTL_MS)
    .catch((error) =>
      logger.warn("[SecuritySession] 写撤销水位失败（仅本实例立即生效）", {
        cacheKey,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
}

function securitySessionTtlMs(): number {
  const configured = config.securitySession?.ttlSeconds;
  if (typeof configured === "number" && Number.isFinite(configured) && configured >= 60) {
    return Math.min(configured, 3600) * 1000;
  }
  return DEFAULT_PROFILE_VERIFICATION_TTL_MS;
}

/** UA 摘要：只存 32 位十六进制摘要，不存明文（不新增一份可关联的指纹）。 */
export function userAgentDigest(userAgent: string | undefined | null): string | undefined {
  const value = typeof userAgent === "string" ? userAgent.trim() : "";
  if (!value) return undefined;
  return crypto.createHash("sha256").update(value).digest("hex").slice(0, 32);
}

export function createProfileVerificationSession(
  userId: string,
  method: ProfileVerificationMethod,
  binding: ProfileVerificationBinding = {},
): ProfileVerificationSession {
  const perUserKey = `${REVOCATION_KEY_PREFIX}${userId}`;
  const now = Date.now();
  // 时钟回拨或跨实例偏斜时，本地已知水位可能已经跑到 now 前面；此时把签发时间抬到
  // 「已知水位 + 1ms」，保证新令牌在任何实例上都严格新于现有水位，不会被自己人的缓存误杀。
  const watermark = Math.max(cachedWatermark(perUserKey), cachedWatermark(GLOBAL_REVOCATION_KEY));
  const issuedAt = Math.max(now, watermark + 1);
  const expiresAt = issuedAt + securitySessionTtlMs();
  const userAgentHash = userAgentDigest(binding.userAgent);
  const issuedIp = typeof binding.ipAddress === "string" ? binding.ipAddress.trim().slice(0, 128) : undefined;
  const session: ProfileVerificationSession = {
    token: sealToken({
      u: userId,
      m: METHOD_CODES[method],
      iat: issuedAt,
      exp: expiresAt,
      j: crypto.randomUUID(),
      ua: userAgentHash,
      ip: issuedIp,
    }),
    userId,
    method,
    createdAt: issuedAt,
    expiresAt,
    userAgentHash,
    issuedIp,
  };

  // 「同一用户只保留最新一枚会话」：把该用户的水位推到签发时刻，旧令牌（iat 更早）立即失效。
  setWatermark(perUserKey, issuedAt);
  return session;
}

export function validateProfileVerificationSession(
  userId: string,
  token: string,
  binding: ProfileVerificationBinding = {},
): ProfileVerificationSession | null {
  const payload = openToken(token);
  if (!payload) return null;
  if (payload.u !== userId) return null;
  if (payload.exp <= Date.now()) return null;

  // RC-41 裁决二：**UA 不匹配立即失效**（不参数可配）。防的是令牌被拿到另一环境重放；
  // 只有签发时记了 UA 摘要、且本次请求带了 UA 时才比 —— 老令牌（无 ua 字段）按历史行为放行。
  if (payload.ua && (config.securitySession?.bindUserAgent ?? true)) {
    const current = userAgentDigest(binding.userAgent);
    if (current && current !== payload.ua) return null;
  }

  // 水位严格大于签发时间才算被撤销，因此「刚签发的那一枚」不会被自己写下的水位误杀。
  if (payload.iat < cachedWatermark(`${REVOCATION_KEY_PREFIX}${userId}`)) return null;
  if (payload.iat < cachedWatermark(GLOBAL_REVOCATION_KEY)) return null;

  return {
    token,
    userId,
    method: METHOD_BY_CODE[payload.m] as ProfileVerificationMethod,
    createdAt: payload.iat,
    expiresAt: payload.exp,
    userAgentHash: payload.ua,
    issuedIp: payload.ip,
  };
}

/** 仅供测试：清空本地撤销水位缓存（不碰共享层，等价于「刚启动的干净进程」）。 */
export function resetSecuritySessionCacheForTests(): void {
  revocationCache.clear();
  inFlightRefreshes.clear();
}

/** 结束该用户的全部安全会话（本地立即生效，跨实例 ≤ REVOCATION_REFRESH_MS 收敛）。 */
export function clearProfileVerificationSessions(userId: string): void {
  setWatermark(`${REVOCATION_KEY_PREFIX}${userId}`, Date.now());
}

/**
 * 立即结束全站所有安全会话（管理后台紧急撑销）。
 * 自包含令牌无法枚举，因此返回**本实例已知的、被这次水位覆盖的会话数下界**（仅供面板展示）。
 */
export function clearAllProfileVerificationSessions(): number {
  const now = Date.now();
  let locallyCovered = 0;
  for (const [key, entry] of revocationCache.entries()) {
    if (key.startsWith(REVOCATION_KEY_PREFIX) && entry.watermark < now) locallyCovered += 1;
  }
  setWatermark(GLOBAL_REVOCATION_KEY, now);
  return locallyCovered;
}

function emailChallengeKey(userId: string): string {
  return `${EMAIL_CHALLENGE_KEY_PREFIX}${userId}`;
}

export async function createEmailChangeChallenge(
  userId: string,
  newEmail: string,
): Promise<{
  success: boolean;
  code?: string;
  challengeId?: string;
  retryAfterMs?: number;
  error?: string;
}> {
  try {
    return await sharedStateStore.withLock(`${emailChallengeKey(userId)}:lock`, 30_000, () =>
      createEmailChangeChallengeUnlocked(userId, newEmail),
    );
  } catch (error) {
    if (!(error instanceof SharedStateLockedError)) throw error;
    return { success: false, retryAfterMs: 1_000, error: "验证码操作正在进行，请稍后重试" };
  }
}

async function createEmailChangeChallengeUnlocked(userId: string, newEmail: string) {
  const now = Date.now();
  const existing = await sharedStateStore.get<PendingEmailChangeChallenge>(emailChallengeKey(userId));

  if (
    existing &&
    now - existing.lastSentAt < EMAIL_CHANGE_RESEND_INTERVAL_MS
  ) {
    return {
      success: false,
      error: "验证码发送过于频繁，请稍后再试",
      retryAfterMs: EMAIL_CHANGE_RESEND_INTERVAL_MS - (now - existing.lastSentAt),
    };
  }

  const challenge: PendingEmailChangeChallenge = {
    challengeId: crypto.randomUUID(),
    userId,
    newEmail,
    code: generateEmailCode(),
    createdAt: now,
    expiresAt: now + EMAIL_CHANGE_CODE_TTL_MS,
    lastSentAt: now,
    attempts: 0,
  };

  await sharedStateStore.set(emailChallengeKey(userId), challenge, EMAIL_CHANGE_CODE_TTL_MS);

  return {
    success: true,
    code: challenge.code,
    challengeId: challenge.challengeId,
  };
}

export async function validateEmailChangeChallenge(
  userId: string,
  newEmail: string,
  code: string,
): Promise<{
  success: boolean;
  status: number;
  error?: string;
}> {
  try {
    return await sharedStateStore.withLock(`${emailChallengeKey(userId)}:lock`, 30_000, () =>
      validateEmailChangeChallengeUnlocked(userId, newEmail, code),
    );
  } catch (error) {
    if (!(error instanceof SharedStateLockedError)) throw error;
    return { success: false, status: 429, error: "验证码操作正在进行，请稍后重试" };
  }
}

async function validateEmailChangeChallengeUnlocked(userId: string, newEmail: string, code: string) {
  const key = emailChallengeKey(userId);
  const challenge = await sharedStateStore.get<PendingEmailChangeChallenge>(key);
  if (!challenge) {
    return {
      success: false,
      status: 400,
      error: "请先向新邮箱发送验证码",
    };
  }

  if (challenge.newEmail !== newEmail) {
    return {
      success: false,
      status: 400,
      error: "验证码与当前待验证邮箱不匹配，请重新发送",
    };
  }

  if (challenge.expiresAt <= Date.now()) {
    await sharedStateStore.delete(key);
    return {
      success: false,
      status: 400,
      error: "验证码已过期，请重新发送",
    };
  }

  if (challenge.attempts >= MAX_EMAIL_CHANGE_ATTEMPTS) {
    await sharedStateStore.delete(key);
    return {
      success: false,
      status: 429,
      error: "验证码尝试次数过多，请重新发送",
    };
  }

  if (challenge.code !== code) {
    const attempts = challenge.attempts + 1;
    // 失败次数按剩余有效期续写，避免过期挑战被重新计数的同时不无限留档。
    await sharedStateStore.set(
      key,
      { ...challenge, attempts },
      Math.max(1, challenge.expiresAt - Date.now()),
    );

    if (attempts >= MAX_EMAIL_CHANGE_ATTEMPTS) {
      await sharedStateStore.delete(key);
      return {
        success: false,
        status: 429,
        error: "验证码尝试次数过多，请重新发送",
      };
    }

    return {
      success: false,
      status: 400,
      error: "验证码错误",
    };
  }

  return {
    success: true,
    status: 200,
  };
}

export async function clearEmailChangeChallenge(
  userId: string,
  expectedChallengeId?: string,
  expectedCode?: string,
): Promise<void> {
  await sharedStateStore.withLock(`${emailChallengeKey(userId)}:lock`, 30_000, async () => {
    const key = emailChallengeKey(userId);
    const current = await sharedStateStore.get<PendingEmailChangeChallenge>(key);
    // A slow failed send or profile save must not erase a more recent challenge.
    if (expectedChallengeId && current?.challengeId !== expectedChallengeId) return;
    if (expectedCode && current?.code !== expectedCode) return;
    await sharedStateStore.delete(key);
  });
}

function generateEmailCode(length = 6): string {
  let code = "";
  for (let index = 0; index < length; index += 1) {
    code += crypto.randomInt(0, 10).toString();
  }
  return code;
}

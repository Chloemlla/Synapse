import {
  cloneRuntimeConfigDefaults,
  type NexaiSigningRuntimeConfig,
  type ProxycheckRuntimeConfig,
  type QqGuardSigningRuntimeConfig,
  type RegistrationInviteRuntimeConfig,
  type TicketAttachmentRuntimeConfig,
} from "../../config/runtimeConfigDefaults";
import { RuntimeConfigModel } from "../../models/runtimeConfigModel";
import logger from "../../utils/logger";
import { assessStoredVerificationKey, PROXYCHECK_HMAC_KEY_LENGTH } from "../proxycheck/proxycheckSignature";
import {
  deleteLoadedKey,
  getCache,
  getDefaults,
  invalidateHotCache,
  markLoadedKey,
  readRuntimeConfigDoc,
  setInitialized,
  writeRuntimeConfigDoc,
} from "./coreStore";
import {
  asObject,
  hasOwnKey,
  maskSecret,
  normalizeBoolean,
  normalizeInteger,
  normalizeOptionalString,
  normalizeSigningMode,
} from "./typesAndConstants";

export function normalizeStoredNexaiSigningConfig(
  value: unknown,
  defaults = getDefaults().nexaiSigning,
): NexaiSigningRuntimeConfig {
  const raw = asObject(value);

  return {
    mode: normalizeSigningMode(raw.mode, defaults.mode),
    appSignSecret: normalizeOptionalString(raw.appSignSecret, defaults.appSignSecret, 1024),
    appSignSecretPrev: normalizeOptionalString(raw.appSignSecretPrev, defaults.appSignSecretPrev, 1024),
    maxDriftMs: normalizeInteger(raw.maxDriftMs, defaults.maxDriftMs, 1000, 24 * 60 * 60 * 1000),
  };
}

/**
 * Runtime-mutable request-signature settings. The middleware reads the in-memory cache
 * on every request, so successful saves take effect without restarting this process.
 */
export async function getNexaiSigningSetting(): Promise<{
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
  const config = doc ? normalizeStoredNexaiSigningConfig(doc.value) : getDefaults().nexaiSigning;
  getCache().nexaiSigning = config;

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

export async function setNexaiSigningSetting(
  input: Partial<NexaiSigningRuntimeConfig> | Record<string, unknown>,
): Promise<{ updatedAt: string }> {
  const currentDoc = await readRuntimeConfigDoc("NEXAI_SIGNING");
  const current = currentDoc
    ? normalizeStoredNexaiSigningConfig(currentDoc.value)
    : getCache().nexaiSigning;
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

  getCache().nexaiSigning = nextConfig;
  markLoadedKey("NEXAI_SIGNING");
  invalidateHotCache("NEXAI_SIGNING");
  setInitialized(true);

  return { updatedAt: persistedAt.toISOString() };
}

export async function deleteNexaiSigningSetting(): Promise<void> {
  await RuntimeConfigModel.deleteOne({ key: "NEXAI_SIGNING" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
  getCache().nexaiSigning = cloneRuntimeConfigDefaults(getDefaults()).nexaiSigning;
  deleteLoadedKey("NEXAI_SIGNING");
  invalidateHotCache("NEXAI_SIGNING");
}

export function normalizeStoredQqGuardSigningConfig(
  value: unknown,
  defaults = getDefaults().qqGuardSigning,
): QqGuardSigningRuntimeConfig {
  const raw = asObject(value);

  return {
    token: normalizeOptionalString(raw.token, defaults.token, 1024),
    alertEmails: normalizeOptionalString(raw.alertEmails, defaults.alertEmails, 2000),
  };
}

/**
 * QQ 群纪律机器人控制通道共享密钥。verifyQqGuardSignature 每次请求读内存缓存，
 * 保存后无需重启进程即可生效；getter 永不回显明文（token 一律脱敏）。
 */
export async function getQqGuardSigningSetting(): Promise<{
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
  const config = doc ? normalizeStoredQqGuardSigningConfig(doc.value) : getDefaults().qqGuardSigning;
  getCache().qqGuardSigning = config;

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

export async function setQqGuardSigningSetting(
  input: Partial<QqGuardSigningRuntimeConfig> | Record<string, unknown>,
): Promise<{ updatedAt: string }> {
  const currentDoc = await readRuntimeConfigDoc("QQ_GUARD_SIGNING");
  const current = currentDoc
    ? normalizeStoredQqGuardSigningConfig(currentDoc.value)
    : getCache().qqGuardSigning;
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

  getCache().qqGuardSigning = nextConfig;
  markLoadedKey("QQ_GUARD_SIGNING");
  invalidateHotCache("QQ_GUARD_SIGNING");
  setInitialized(true);

  return { updatedAt: persistedAt.toISOString() };
}

export async function deleteQqGuardSigningSetting(): Promise<void> {
  await RuntimeConfigModel.deleteOne({ key: "QQ_GUARD_SIGNING" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
  getCache().qqGuardSigning = cloneRuntimeConfigDefaults(getDefaults()).qqGuardSigning;
  deleteLoadedKey("QQ_GUARD_SIGNING");
  invalidateHotCache("QQ_GUARD_SIGNING");
}

/** 载入时体检只告警一次：周期刷新每 10s 跑一遍，逐次打日志会把日志淹没。 */
let proxycheckStoredKeyWarningLogged = false;

export function normalizeStoredProxycheckConfig(
  value: unknown,
  defaults = getDefaults().proxycheck,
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
 * proxycheck.io IP 风险查询配置。四把密钥一律脱敏回显。其中
 * payloadVerificationKey（验上游响应）与 hmacSecret（验浏览器上报）都是服务端专用，
 * 绝不下发到浏览器（前端探测走 probeKey 派生密钥）。
 */
export async function getProxycheckSetting(): Promise<{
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
  const config = doc ? normalizeStoredProxycheckConfig(doc.value) : getDefaults().proxycheck;
  getCache().proxycheck = config;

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

export async function setProxycheckSetting(
  input: Partial<ProxycheckRuntimeConfig> | Record<string, unknown>,
): Promise<{ updatedAt: string }> {
  const currentDoc = await readRuntimeConfigDoc("PROXYCHECK");
  const current = currentDoc ? normalizeStoredProxycheckConfig(currentDoc.value) : getCache().proxycheck;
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

  getCache().proxycheck = nextConfig;
  markLoadedKey("PROXYCHECK");
  invalidateHotCache("PROXYCHECK");
  setInitialized(true);

  return { updatedAt: persistedAt.toISOString() };
}

export async function deleteProxycheckSetting(): Promise<void> {
  await RuntimeConfigModel.deleteOne({ key: "PROXYCHECK" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
  getCache().proxycheck = cloneRuntimeConfigDefaults(getDefaults()).proxycheck;
  deleteLoadedKey("PROXYCHECK");
  invalidateHotCache("PROXYCHECK");
}

export function normalizeStoredRegistrationInviteConfig(
  value: unknown,
  defaults = getDefaults().registrationInvite,
): RegistrationInviteRuntimeConfig {
  const raw = asObject(value);

  return {
    required: normalizeBoolean(raw.required, defaults.required),
  };
}

// 注册邀请码闸门（REGISTRATION_INVITE）。只能在 env-manager 的「注册邀请码」分区改；
// 保存后 isRegistrationInviteRequired() 立即读到新缓存值，注册接口无需重启即生效。
export async function getRegistrationInviteSetting(): Promise<{
  setting: {
    config: RegistrationInviteRuntimeConfig;
    updatedAt?: string;
  };
}> {
  const doc = await readRuntimeConfigDoc("REGISTRATION_INVITE");
  const config = doc
    ? normalizeStoredRegistrationInviteConfig(doc.value)
    : getDefaults().registrationInvite;
  getCache().registrationInvite = config;

  return {
    setting: {
      config: {
        required: config.required,
      },
      updatedAt: doc?.updatedAt?.toISOString(),
    },
  };
}

export async function setRegistrationInviteSetting(
  input: Partial<RegistrationInviteRuntimeConfig> | Record<string, unknown>,
): Promise<{ updatedAt: string }> {
  const currentDoc = await readRuntimeConfigDoc("REGISTRATION_INVITE");
  const current = currentDoc
    ? normalizeStoredRegistrationInviteConfig(currentDoc.value)
    : getCache().registrationInvite;
  const raw = asObject(input);

  const nextConfig: RegistrationInviteRuntimeConfig = {
    required: hasOwnKey(raw, "required") ? normalizeBoolean(raw.required, current.required) : current.required,
  };

  const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
    "REGISTRATION_INVITE",
    nextConfig as unknown as Record<string, unknown>,
    currentDoc?.updatedAt,
  );

  getCache().registrationInvite = nextConfig;
  markLoadedKey("REGISTRATION_INVITE");
  invalidateHotCache("REGISTRATION_INVITE");
  setInitialized(true);

  return { updatedAt: persistedAt.toISOString() };
}

export async function deleteRegistrationInviteSetting(): Promise<void> {
  await RuntimeConfigModel.deleteOne({ key: "REGISTRATION_INVITE" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
  getCache().registrationInvite = cloneRuntimeConfigDefaults(getDefaults()).registrationInvite;
  deleteLoadedKey("REGISTRATION_INVITE");
  invalidateHotCache("REGISTRATION_INVITE");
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

export function normalizeStoredTicketAttachmentConfig(
  value: unknown,
  defaults = getDefaults().ticketAttachments,
): TicketAttachmentRuntimeConfig {
  const raw = asObject(value);

  return {
    userUploadEnabled: normalizeBoolean(raw.userUploadEnabled, defaults.userUploadEnabled),
    userUploadAllowedUserIds: hasOwnKey(raw, "userUploadAllowedUserIds")
      ? normalizeTicketAttachmentGrantedUserIds(raw.userUploadAllowedUserIds)
      : [...(defaults.userUploadAllowedUserIds ?? [])],
  };
}

// 工单附件开关（TICKET_ATTACHMENTS）。默认关闭：普通用户只能提交附件链接；
// 开启后上传接口才放行。保存后 getCachedConfig().ticketAttachments 立即生效（多实例 ≤ 10s 收敛）。
export async function getTicketAttachmentSetting(): Promise<{
  setting: {
    config: TicketAttachmentRuntimeConfig;
    updatedAt?: string;
  };
}> {
  const doc = await readRuntimeConfigDoc("TICKET_ATTACHMENTS");
  const config = doc
    ? normalizeStoredTicketAttachmentConfig(doc.value)
    : getDefaults().ticketAttachments;
  getCache().ticketAttachments = config;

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

export async function setTicketAttachmentSetting(
  input: Partial<TicketAttachmentRuntimeConfig> | Record<string, unknown>,
): Promise<{ updatedAt: string }> {
  const currentDoc = await readRuntimeConfigDoc("TICKET_ATTACHMENTS");
  const current = currentDoc
    ? normalizeStoredTicketAttachmentConfig(currentDoc.value)
    : getCache().ticketAttachments;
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

  getCache().ticketAttachments = nextConfig;
  markLoadedKey("TICKET_ATTACHMENTS");
  invalidateHotCache("TICKET_ATTACHMENTS");
  setInitialized(true);

  return { updatedAt: persistedAt.toISOString() };
}

export async function deleteTicketAttachmentSetting(): Promise<void> {
  // 这里删的是**运行时配置**而不是用户数据（与相邻的 deleteXxxSetting 同族），
  // 软删除无意义：配置行的存亡就是它的全部语义。
  await RuntimeConfigModel.deleteOne({ key: "TICKET_ATTACHMENTS" }).exec(); // soft-delete-exempt: 重置运行时配置项，非用户数据
  getCache().ticketAttachments = cloneRuntimeConfigDefaults(getDefaults()).ticketAttachments;
  deleteLoadedKey("TICKET_ATTACHMENTS");
  invalidateHotCache("TICKET_ATTACHMENTS");
}

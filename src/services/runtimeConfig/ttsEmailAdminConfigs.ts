import bcrypt from "bcrypt";
import { formatFishAudioCatalogCurl } from "../../config/fishAudioCatalog";
import { BCRYPT_SALT_ROUNDS } from "../../config/passwordPolicy";
import {
  cloneRuntimeConfigDefaults,
  type AdminSecurityRuntimeConfig,
  type EmailRuntimeConfig,
  type TtsRuntimeConfig,
} from "../../config/runtimeConfigDefaults";
import {
  mergeTtsProviderAdminUpdate,
  normalizeTtsProviderRuntimeConfig,
  resolveEnabledTtsProviders,
  type TtsProviderOption,
  type TtsProviderRuntimeConfig,
} from "../../config/ttsProviderConfig";
import { RuntimeConfigModel } from "../../models/runtimeConfigModel";
import { resolveEdgeVoiceOptions } from "../../tts/edge/edge.voices";
import { assertStrongGenerationCode, normalizeGenerationCode } from "../../utils/generationCodePolicy";
import logger from "../../utils/logger";
import { timingSafeStringEqual } from "../../utils/timingSafeCompare";
import {
  deleteLoadedKey,
  getCache,
  getDefaults,
  getLoadedKeys,
  invalidateHotCache,
  isHotCacheFresh,
  markHotCacheFresh,
  markLoadedKey,
  readRuntimeConfigDoc,
  setInitialized,
  writeRuntimeConfigDoc,
} from "./coreStore";
import {
  DOMAIN_PATTERN,
  RESEND_API_KEY_PATTERN,
  asObject,
  maskSecret,
  normalizeBoolean,
  normalizeDomain,
  normalizeInteger,
  normalizeOptionalString,
  preserveMaskedEmailSecret,
} from "./typesAndConstants";

// 弱码告警节流：周期刷新每 10s 全量 normalize 会反复触发同一条告警，节流后每 5 分钟最多一条，
// 避免日志被刷屏；安全语义不变（弱码仍被拒绝，共享码闸门保持关闭）。
let lastWeakGenerationCodeWarnAt = 0;
const WEAK_GENERATION_CODE_WARN_INTERVAL_MS = 5 * 60 * 1000;

export function normalizeStoredTtsConfig(value: unknown, defaults = getDefaults().tts): TtsRuntimeConfig {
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

export async function getTtsSetting(): Promise<{
  setting: {
    config: {
      generationCode: string;
    };
    updatedAt?: string;
  } | null;
}> {
  const doc = await readRuntimeConfigDoc("TTS");
  const config = doc ? normalizeStoredTtsConfig(doc.value) : getDefaults().tts;
  getCache().tts = config;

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

export async function getRawTtsConfig(): Promise<TtsRuntimeConfig> {
  if (isHotCacheFresh("TTS")) return getCache().tts;

  const doc = await readRuntimeConfigDoc("TTS");
  const config = doc ? normalizeStoredTtsConfig(doc.value) : getDefaults().tts;
  getCache().tts = config;
  markHotCacheFresh("TTS");
  return config;
}

export async function setTtsSetting(input: Partial<TtsRuntimeConfig>): Promise<{ updatedAt: string }> {
  const currentDoc = await readRuntimeConfigDoc("TTS");
  const current = currentDoc ? normalizeStoredTtsConfig(currentDoc.value) : getCache().tts;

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

  getCache().tts = nextConfig;
  markLoadedKey("TTS");
  invalidateHotCache("TTS");
  setInitialized(true);

  return { updatedAt: persistedAt.toISOString() };
}

export async function deleteTtsSetting(): Promise<void> {
  await RuntimeConfigModel.deleteOne({ key: "TTS" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
  getCache().tts = cloneRuntimeConfigDefaults(getDefaults()).tts;
  deleteLoadedKey("TTS");
  invalidateHotCache("TTS");
}

export function normalizeStoredTtsProviderConfig(
  value: unknown,
  defaults = getDefaults().ttsProvider,
): TtsProviderRuntimeConfig {
  return normalizeTtsProviderRuntimeConfig(value, defaults);
}

export async function getRawTtsProviderConfig(): Promise<TtsProviderRuntimeConfig> {
  if (isHotCacheFresh("TTS_PROVIDER")) return getCache().ttsProvider;

  const doc = await readRuntimeConfigDoc("TTS_PROVIDER", {
    fallbackOnError: () =>
      getLoadedKeys().has("TTS_PROVIDER")
        ? { value: getCache().ttsProvider as unknown as Record<string, unknown> }
        : null,
  });
  const config = doc
    ? normalizeStoredTtsProviderConfig(doc.value)
    : cloneRuntimeConfigDefaults(getDefaults()).ttsProvider;
  getCache().ttsProvider = config;
  markHotCacheFresh("TTS_PROVIDER");
  return config;
}

export async function getTtsProviderSetting(): Promise<{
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
      getLoadedKeys().has("TTS_PROVIDER")
        ? { value: getCache().ttsProvider as unknown as Record<string, unknown> }
        : null,
  });
  const config = doc
    ? normalizeStoredTtsProviderConfig(doc.value)
    : cloneRuntimeConfigDefaults(getDefaults()).ttsProvider;
  getCache().ttsProvider = config;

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

export async function setTtsProviderSetting(input: unknown): Promise<{ updatedAt: string }> {
  const currentDoc = await readRuntimeConfigDoc("TTS_PROVIDER");
  const current = currentDoc
    ? normalizeStoredTtsProviderConfig(currentDoc.value)
    : getCache().ttsProvider;
  const nextConfig = mergeTtsProviderAdminUpdate(current, input);

  const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
    "TTS_PROVIDER",
    nextConfig as unknown as Record<string, unknown>,
    currentDoc?.updatedAt,
  );

  getCache().ttsProvider = nextConfig;
  markLoadedKey("TTS_PROVIDER");
  invalidateHotCache("TTS_PROVIDER");
  setInitialized(true);
  return { updatedAt: persistedAt.toISOString() };
}

/** 写入刷新到的微软语音音色清单；管理端的保存路径不会触碰该字段。 */
export async function setEdgeVoiceCatalog(
  catalog: TtsProviderOption[],
): Promise<{ count: number; updatedAt: string }> {
  const currentDoc = await readRuntimeConfigDoc("TTS_PROVIDER");
  const current = currentDoc
    ? normalizeStoredTtsProviderConfig(currentDoc.value)
    : cloneRuntimeConfigDefaults(getDefaults()).ttsProvider;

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

  getCache().ttsProvider = nextConfig;
  markLoadedKey("TTS_PROVIDER");
  invalidateHotCache("TTS_PROVIDER");
  setInitialized(true);
  return { count: catalog.length, updatedAt: persistedAt.toISOString() };
}

export function normalizeStoredEmailConfig(value: unknown, defaults = getDefaults().email): EmailRuntimeConfig {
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

export async function getEmailSetting(): Promise<{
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
  const config = doc ? normalizeStoredEmailConfig(doc.value) : getDefaults().email;
  getCache().email = config;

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

export async function setEmailSetting(input: Partial<EmailRuntimeConfig>): Promise<{ updatedAt: string }> {
  const currentDoc = await readRuntimeConfigDoc("EMAIL");
  const current = currentDoc ? normalizeStoredEmailConfig(currentDoc.value) : getCache().email;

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

  getCache().email = nextConfig;
  markLoadedKey("EMAIL");
  invalidateHotCache("EMAIL");
  setInitialized(true);

  return { updatedAt: persistedAt.toISOString() };
}

export async function deleteEmailSetting(): Promise<void> {
  await RuntimeConfigModel.deleteOne({ key: "EMAIL" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
  getCache().email = cloneRuntimeConfigDefaults(getDefaults()).email;
  deleteLoadedKey("EMAIL");
  invalidateHotCache("EMAIL");
}

export function normalizeStoredAdminSecurityConfig(
  value: unknown,
  defaults = getDefaults().adminSecurity,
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

export async function getAdminSecuritySetting(): Promise<{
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
  const config = doc ? normalizeStoredAdminSecurityConfig(doc.value) : getDefaults().adminSecurity;
  getCache().adminSecurity = config;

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
export async function hasAdminSecurityPassword(
  field: "operationPassword" | "serverStatusPassword" | "publicShortUrlPassword",
): Promise<boolean> {
  const stored = await readRuntimeConfigDoc("ADMIN_SECURITY");
  const config = stored
    ? normalizeStoredAdminSecurityConfig(stored.value)
    : getCache().adminSecurity;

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
export async function verifyAdminSecurityPassword(
  field: "operationPassword" | "serverStatusPassword" | "publicShortUrlPassword",
  candidate: unknown,
): Promise<boolean> {
  if (typeof candidate !== "string" || !candidate) return false;

  const stored = await readRuntimeConfigDoc("ADMIN_SECURITY");
  const config = stored
    ? normalizeStoredAdminSecurityConfig(stored.value)
    : getCache().adminSecurity;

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

export async function setAdminSecuritySetting(input: Partial<AdminSecurityRuntimeConfig>): Promise<{ updatedAt: string }> {
  const currentDoc = await readRuntimeConfigDoc("ADMIN_SECURITY");
  const current = currentDoc
    ? normalizeStoredAdminSecurityConfig(currentDoc.value)
    : getCache().adminSecurity;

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

  getCache().adminSecurity = nextConfig;
  markLoadedKey("ADMIN_SECURITY");
  invalidateHotCache("ADMIN_SECURITY");
  setInitialized(true);

  return { updatedAt: persistedAt.toISOString() };
}

export async function deleteAdminSecuritySetting(): Promise<void> {
  await RuntimeConfigModel.deleteOne({ key: "ADMIN_SECURITY" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
  getCache().adminSecurity = cloneRuntimeConfigDefaults(getDefaults()).adminSecurity;
  deleteLoadedKey("ADMIN_SECURITY");
  invalidateHotCache("ADMIN_SECURITY");
}

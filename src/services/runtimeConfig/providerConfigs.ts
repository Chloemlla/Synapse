import {
  cloneRuntimeConfigDefaults,
  type GoogleAuthRuntimeConfig,
  type IpqsRuntimeConfig,
  type LinuxDoRuntimeConfig,
  type SynapseAndroidRuntimeConfig,
} from "../../config/runtimeConfigDefaults";
import { RuntimeConfigModel } from "../../models/runtimeConfigModel";
import { normalizeScamalyticsUser, validateScamalyticsUser } from "../../utils/scamalytics";
import {
  normalizeStoredExtensionConfig,
  parseExtensionConfigPatch,
  readLegacyExtensionConfig,
} from "../bilibili/bilibiliExtensionBundle";
import { mongoose } from "../infra/mongoService";
import {
  deleteLoadedKey,
  getCache,
  getDefaults,
  incrementBilibiliExtensionWriteRevision,
  invalidateHotCache,
  markLoadedKey,
  readRuntimeConfigDoc,
  setInitialized,
  writeRuntimeConfigDoc,
} from "./coreStore";
import {
  assertGoogleAuthClientIdForGsi,
  extractGoogleAuthClientId,
  isInstalledOnlyGoogleOAuthClientJson,
  isValidGoogleWebClientId,
  looksLikeGoogleOAuthClientJson,
} from "./googleAuthHelpers";
import {
  asObject,
  hasOwnKey,
  maskSecret,
  normalizeBoolean,
  normalizeInteger,
  normalizeOptionalString,
  normalizeSha256FingerprintList,
  normalizeString,
  normalizeStringArray,
  normalizeUrl,
} from "./typesAndConstants";

export async function migrateBilibiliExtensionSetting() {
  const value = readLegacyExtensionConfig(process.env);
  if (!value) return null;
  // Only the first instance inserts; an existing override (including cleared fields) always wins.
  return RuntimeConfigModel.findOneAndUpdate(
    { key: "BILIBILI_EXTENSION" },
    { $setOnInsert: { value, updatedAt: new Date() } },
    { upsert: true, returnDocument: "after" },
  ).lean().exec();
}

export function getBilibiliExtensionSetting() {
  const { publicKey, clientId, baseUrl } = getCache().bilibiliExtension;
  return {
    configured: { publicKey: Boolean(publicKey), clientId: Boolean(clientId), baseUrl: Boolean(baseUrl) },
  };
}

export async function setBilibiliExtensionSetting(input: unknown): Promise<void> {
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
  getCache().bilibiliExtension = normalizeStoredExtensionConfig(doc.value);
  markLoadedKey("BILIBILI_EXTENSION");
  incrementBilibiliExtensionWriteRevision();
}

export function normalizeStoredIpqsConfig(value: unknown, defaults = getDefaults().ipqs): IpqsRuntimeConfig {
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

export async function getIpqsSetting(): Promise<{
  setting: {
    config: Omit<IpqsRuntimeConfig, "apiKeys"> & {
      apiKeyCount: number;
      apiKeysMasked: string[];
    };
    updatedAt?: string;
  };
}> {
  const doc = await readRuntimeConfigDoc("IPQS");
  const config = doc ? normalizeStoredIpqsConfig(doc.value) : getDefaults().ipqs;
  getCache().ipqs = config;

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

export async function setIpqsSetting(input: Partial<IpqsRuntimeConfig>): Promise<{ updatedAt: string }> {
  const currentDoc = await readRuntimeConfigDoc("IPQS");
  const current = currentDoc ? normalizeStoredIpqsConfig(currentDoc.value) : getCache().ipqs;
  const apiKeys =
    input.apiKeys === undefined ? current.apiKeys : normalizeStringArray(input.apiKeys, current.apiKeys);
  const scamalyticsUser =
    input.scamalyticsUser === undefined
      ? current.scamalyticsUser
      : validateScamalyticsUser(input.scamalyticsUser) ||
        normalizeScamalyticsUser(getDefaults().ipqs.scamalyticsUser, "");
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

  getCache().ipqs = nextConfig;
  markLoadedKey("IPQS");
  invalidateHotCache("IPQS");
  setInitialized(true);

  return { updatedAt: persistedAt.toISOString() };
}

export async function deleteIpqsSetting(): Promise<void> {
  await RuntimeConfigModel.deleteOne({ key: "IPQS" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
  getCache().ipqs = cloneRuntimeConfigDefaults(getDefaults()).ipqs;
  deleteLoadedKey("IPQS");
  invalidateHotCache("IPQS");
}

export function normalizeStoredLinuxDoConfig(value: unknown, defaults = getDefaults().linuxdo): LinuxDoRuntimeConfig {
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

export async function getLinuxDoSetting(): Promise<{
  setting: {
    config: Omit<LinuxDoRuntimeConfig, "clientSecret"> & {
      clientSecret: string;
    };
    updatedAt?: string;
  };
}> {
  const doc = await readRuntimeConfigDoc("LINUXDO");
  const config = doc ? normalizeStoredLinuxDoConfig(doc.value) : getDefaults().linuxdo;
  getCache().linuxdo = config;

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

export async function setLinuxDoSetting(input: Partial<LinuxDoRuntimeConfig>): Promise<{ updatedAt: string }> {
  const currentDoc = await readRuntimeConfigDoc("LINUXDO");
  const current = currentDoc ? normalizeStoredLinuxDoConfig(currentDoc.value) : getCache().linuxdo;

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

  getCache().linuxdo = nextConfig;
  markLoadedKey("LINUXDO");
  invalidateHotCache("LINUXDO");
  setInitialized(true);

  return { updatedAt: persistedAt.toISOString() };
}

export async function deleteLinuxDoSetting(): Promise<void> {
  await RuntimeConfigModel.deleteOne({ key: "LINUXDO" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
  getCache().linuxdo = cloneRuntimeConfigDefaults(getDefaults()).linuxdo;
  deleteLoadedKey("LINUXDO");
  invalidateHotCache("LINUXDO");
}

export function normalizeStoredGoogleAuthConfig(
  value: unknown,
  defaults = getDefaults().googleAuth,
): GoogleAuthRuntimeConfig {
  const extracted = extractGoogleAuthClientId(value);
  const candidate = extracted || defaults.clientId;
  return {
    clientId: isValidGoogleWebClientId(candidate) ? candidate.trim() : "",
  };
}

export async function getGoogleAuthSetting(): Promise<{
  setting: {
    config: GoogleAuthRuntimeConfig;
    updatedAt?: string;
  };
}> {
  const doc = await readRuntimeConfigDoc("GOOGLE_AUTH");
  const config = doc ? normalizeStoredGoogleAuthConfig(doc.value) : getDefaults().googleAuth;
  getCache().googleAuth = config;

  return {
    setting: {
      config: {
        clientId: config.clientId,
      },
      updatedAt: doc?.updatedAt?.toISOString(),
    },
  };
}

export async function setGoogleAuthSetting(
  input: Partial<GoogleAuthRuntimeConfig> | Record<string, unknown>,
): Promise<{ updatedAt: string }> {
  const currentDoc = await readRuntimeConfigDoc("GOOGLE_AUTH");
  const current = currentDoc ? normalizeStoredGoogleAuthConfig(currentDoc.value) : getCache().googleAuth;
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

  getCache().googleAuth = nextConfig;
  markLoadedKey("GOOGLE_AUTH");
  invalidateHotCache("GOOGLE_AUTH");
  setInitialized(true);

  return { updatedAt: persistedAt.toISOString() };
}

export async function deleteGoogleAuthSetting(): Promise<void> {
  await RuntimeConfigModel.deleteOne({ key: "GOOGLE_AUTH" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
  getCache().googleAuth = cloneRuntimeConfigDefaults(getDefaults()).googleAuth;
  deleteLoadedKey("GOOGLE_AUTH");
  invalidateHotCache("GOOGLE_AUTH");
}

export function normalizeStoredSynapseAndroidConfig(
  value: unknown,
  defaults = getDefaults().synapseAndroid,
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

export async function getSynapseAndroidSetting(): Promise<{
  setting: {
    config: SynapseAndroidRuntimeConfig;
    updatedAt?: string;
    assetlinksPath: string;
  };
}> {
  const doc = await readRuntimeConfigDoc("SYNAPSE_ANDROID");
  const config = doc ? normalizeStoredSynapseAndroidConfig(doc.value) : getDefaults().synapseAndroid;
  getCache().synapseAndroid = config;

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

export async function setSynapseAndroidSetting(
  input: Partial<SynapseAndroidRuntimeConfig> | Record<string, unknown>,
): Promise<{ updatedAt: string }> {
  const currentDoc = await readRuntimeConfigDoc("SYNAPSE_ANDROID");
  const current = currentDoc
    ? normalizeStoredSynapseAndroidConfig(currentDoc.value)
    : getCache().synapseAndroid;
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

  getCache().synapseAndroid = nextConfig;
  markLoadedKey("SYNAPSE_ANDROID");
  invalidateHotCache("SYNAPSE_ANDROID");
  setInitialized(true);

  return { updatedAt: persistedAt.toISOString() };
}

export async function deleteSynapseAndroidSetting(): Promise<void> {
  await RuntimeConfigModel.deleteOne({ key: "SYNAPSE_ANDROID" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
  getCache().synapseAndroid = cloneRuntimeConfigDefaults(getDefaults()).synapseAndroid;
  deleteLoadedKey("SYNAPSE_ANDROID");
  invalidateHotCache("SYNAPSE_ANDROID");
}

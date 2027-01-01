import {
  CdictUpstreamValidationError,
  maskedCdictUpstreamSetting,
  mergeCdictUpstreamUpdate,
  normalizeStoredCdictUpstreamConfig,
} from "../../config/cdictUpstreamConfig";
import {
  cloneRuntimeConfigDefaults,
  type CdictSigningRuntimeConfig,
  type DeepLXRuntimeConfig,
  type NexaiRuntimeConfig,
} from "../../config/runtimeConfigDefaults";
import { RuntimeConfigModel } from "../../models/runtimeConfigModel";
import { validatePublicUrl } from "../../utils/ssrfGuard";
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
  SIGNING_MODES,
  TRUSTED_DEEPLX_BASE_URL,
  asObject,
  buildDeepLXTranslateUrl,
  hasOwnKey,
  maskSecret,
  normalizeDeepLXBaseUrl,
  normalizeDuration,
  normalizeInteger,
  normalizeOptionalString,
  normalizeSigningMode,
  normalizeUrl,
} from "./typesAndConstants";

export async function getCdictUpstreamSetting() {
  const doc = await readRuntimeConfigDoc("CDICT_UPSTREAM");
  const config = normalizeStoredCdictUpstreamConfig(doc?.value, getDefaults().cdictUpstream);
  getCache().cdictUpstream = config;
  return { setting: { config: maskedCdictUpstreamSetting(config), updatedAt: doc?.updatedAt?.toISOString() } };
}

export async function setCdictUpstreamSetting(input: unknown): Promise<{ updatedAt: string }> {
  const doc = await readRuntimeConfigDoc("CDICT_UPSTREAM");
  const current = normalizeStoredCdictUpstreamConfig(doc?.value, getDefaults().cdictUpstream);
  const next = mergeCdictUpstreamUpdate(input, current);
  // Save-time DNS validation gives administrators immediate feedback. Transport also
  // checks the actual socket lookup, so rebinding after saving cannot bypass this.
  for (const url of [next.translateBaseUrl, next.ttsUrl]) {
    if (!(await validatePublicUrl(url)).ok) {
      throw new CdictUpstreamValidationError("上游地址必须指向可解析的公网 HTTPS 服务");
    }
  }
  const { updatedAt } = await writeRuntimeConfigDoc(
    "CDICT_UPSTREAM",
    next as unknown as Record<string, unknown>,
    doc?.updatedAt,
  ).catch(() => {
    // Mongo validation/write errors can include the update document. Do not let
    // a caller accidentally log or expose the credential-bearing exception.
    throw new Error("保存 CDict 上游配置失败，请刷新后重试");
  });
  getCache().cdictUpstream = next;
  markLoadedKey("CDICT_UPSTREAM");
  invalidateHotCache("CDICT_UPSTREAM");
  setInitialized(true);
  return { updatedAt: updatedAt.toISOString() };
}

export async function deleteCdictUpstreamSetting(): Promise<void> {
  await RuntimeConfigModel.deleteOne({ key: "CDICT_UPSTREAM" }).exec(); // soft-delete-exempt: 重置部署默认配置，非用户数据
  getCache().cdictUpstream = { ...getDefaults().cdictUpstream };
  deleteLoadedKey("CDICT_UPSTREAM");
  invalidateHotCache("CDICT_UPSTREAM");
}

export function normalizeStoredCdictSigningConfig(
  value: unknown,
  defaults = getDefaults().cdictSigning,
): CdictSigningRuntimeConfig {
  const raw = asObject(value);

  return {
    mode: normalizeSigningMode(raw.mode, defaults.mode),
    appSignSecret: normalizeOptionalString(raw.appSignSecret, defaults.appSignSecret, 1024),
    appSignSecretPrev: normalizeOptionalString(raw.appSignSecretPrev, defaults.appSignSecretPrev, 1024),
    maxDriftMs: normalizeInteger(raw.maxDriftMs, defaults.maxDriftMs, 1000, 24 * 60 * 60 * 1000),
  };
}

export async function getCdictSigningSetting(): Promise<{
  setting: {
    config: {
      mode: CdictSigningRuntimeConfig["mode"];
      appSignSecret: string;
      appSignSecretPrev: string;
      hasAppSignSecret: boolean;
      hasAppSignSecretPrev: boolean;
      maxDriftMs: number;
    };
    updatedAt?: string;
  };
}> {
  const doc = await readRuntimeConfigDoc("CDICT_SIGNING");
  const config = doc ? normalizeStoredCdictSigningConfig(doc.value) : getDefaults().cdictSigning;
  getCache().cdictSigning = config;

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

export async function setCdictSigningSetting(
  input: Partial<CdictSigningRuntimeConfig> | Record<string, unknown>,
): Promise<{ updatedAt: string }> {
  const currentDoc = await readRuntimeConfigDoc("CDICT_SIGNING");
  const current = currentDoc
    ? normalizeStoredCdictSigningConfig(currentDoc.value)
    : getCache().cdictSigning;
  const obj = asObject(input);

  let nextMode = current.mode;
  if (hasOwnKey(obj, "mode")) {
    const candidate = typeof obj.mode === "string" ? obj.mode.trim().toLowerCase() : "";
    if (!(SIGNING_MODES as readonly string[]).includes(candidate)) {
      throw new Error("CDICT_REQUEST_SIGNING 必须是 off、soft 或 enforce");
    }
    nextMode = candidate as CdictSigningRuntimeConfig["mode"];
  }

  const updateSecret = (key: "appSignSecret" | "appSignSecretPrev", currentValue: string): string => {
    if (!hasOwnKey(obj, key)) return currentValue;
    if (typeof obj[key] !== "string") throw new Error(`${key} 必须是字符串`);
    const value = obj[key].trim();
    if (!value) return currentValue;
    if (value.length < 32) throw new Error(`${key} 至少需要 32 个字符`);
    return value.slice(0, 1024);
  };

  const nextAppSignSecret = updateSecret("appSignSecret", current.appSignSecret);
  const nextAppSignSecretPrev = obj.clearAppSignSecretPrev === true
    ? ""
    : updateSecret("appSignSecretPrev", current.appSignSecretPrev);

  let nextMaxDriftMs = current.maxDriftMs;
  if (hasOwnKey(obj, "maxDriftMs")) {
    const value = Number(obj.maxDriftMs);
    if (!Number.isInteger(value) || value < 1000 || value > 24 * 60 * 60 * 1000) {
      throw new Error("CDICT_SIG_MAX_DRIFT_MS 必须是 1000 到 86400000 之间的整数");
    }
    nextMaxDriftMs = value;
  }

  const nextConfig: CdictSigningRuntimeConfig = {
    mode: nextMode,
    appSignSecret: nextAppSignSecret,
    appSignSecretPrev: nextAppSignSecretPrev,
    maxDriftMs: nextMaxDriftMs,
  };

  const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
    "CDICT_SIGNING",
    nextConfig as unknown as Record<string, unknown>,
    currentDoc?.updatedAt,
  );

  getCache().cdictSigning = nextConfig;
  markLoadedKey("CDICT_SIGNING");
  invalidateHotCache("CDICT_SIGNING");
  setInitialized(true);

  return { updatedAt: persistedAt.toISOString() };
}

export async function deleteCdictSigningSetting(): Promise<void> {
  await RuntimeConfigModel.deleteOne({ key: "CDICT_SIGNING" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
  getCache().cdictSigning = cloneRuntimeConfigDefaults(getDefaults()).cdictSigning;
  deleteLoadedKey("CDICT_SIGNING");
  invalidateHotCache("CDICT_SIGNING");
}

export function normalizeStoredDeepLXConfig(value: unknown, defaults = getDefaults().deeplx): DeepLXRuntimeConfig {
  const raw = asObject(value);

  return {
    baseUrl: normalizeDeepLXBaseUrl(raw.baseUrl, defaults.baseUrl),
    apiKey: normalizeOptionalString(raw.apiKey, defaults.apiKey, 2048),
  };
}

export async function getDeepLXSetting(): Promise<{
  setting: {
    config: {
      baseUrl: string;
      apiKey: string;
      requestUrl: string;
    };
    updatedAt?: string;
  };
}> {
  const doc = await readRuntimeConfigDoc("DEEPLX");
  const config = doc ? normalizeStoredDeepLXConfig(doc.value) : getDefaults().deeplx;
  getCache().deeplx = config;

  return {
    setting: {
      config: {
        baseUrl: config.baseUrl,
        apiKey: maskSecret(config.apiKey),
        requestUrl: buildDeepLXTranslateUrl(config.baseUrl, maskSecret(config.apiKey)),
      },
      updatedAt: doc?.updatedAt?.toISOString(),
    },
  };
}

export async function setDeepLXSetting(input: Partial<DeepLXRuntimeConfig>): Promise<{ updatedAt: string }> {
  const currentDoc = await readRuntimeConfigDoc("DEEPLX");
  const current = currentDoc ? normalizeStoredDeepLXConfig(currentDoc.value) : getCache().deeplx;
  const requestedBaseUrl =
    input.baseUrl === undefined ? current.baseUrl : normalizeUrl(input.baseUrl, current.baseUrl);

  if (requestedBaseUrl !== TRUSTED_DEEPLX_BASE_URL) {
    throw new Error(`DeepLX Base URL 仅允许 ${TRUSTED_DEEPLX_BASE_URL}`);
  }

  const nextConfig: DeepLXRuntimeConfig = {
    baseUrl: TRUSTED_DEEPLX_BASE_URL,
    apiKey:
      typeof input.apiKey === "string" && input.apiKey.trim().length > 0
        ? input.apiKey.trim().slice(0, 2048)
        : current.apiKey,
  };

  const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
    "DEEPLX",
    nextConfig as unknown as Record<string, unknown>,
    currentDoc?.updatedAt,
  );

  getCache().deeplx = nextConfig;
  markLoadedKey("DEEPLX");
  invalidateHotCache("DEEPLX");
  setInitialized(true);

  return { updatedAt: persistedAt.toISOString() };
}

export async function deleteDeepLXSetting(): Promise<void> {
  await RuntimeConfigModel.deleteOne({ key: "DEEPLX" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
  getCache().deeplx = cloneRuntimeConfigDefaults(getDefaults()).deeplx;
  deleteLoadedKey("DEEPLX");
  invalidateHotCache("DEEPLX");
}

export function normalizeStoredNexaiConfig(value: unknown, defaults = getDefaults().nexai): NexaiRuntimeConfig {
  const raw = asObject(value);
  const google = asObject(raw.google);
  const github = asObject(raw.github);

  return {
    jwtSecret: normalizeOptionalString(raw.jwtSecret, defaults.jwtSecret, 1024),
    jwtExpiresIn: normalizeDuration(raw.jwtExpiresIn, defaults.jwtExpiresIn),
    refreshExpiresIn: normalizeDuration(raw.refreshExpiresIn, defaults.refreshExpiresIn),
    google: {
      clientId: normalizeOptionalString(google.clientId, defaults.google.clientId, 512),
    },
    github: {
      clientId: normalizeOptionalString(github.clientId, defaults.github.clientId, 512),
      clientSecret: normalizeOptionalString(github.clientSecret, defaults.github.clientSecret, 1024),
    },
    frontendUrl: normalizeUrl(raw.frontendUrl, defaults.frontendUrl),
  };
}

export async function getNexaiSetting(): Promise<{
  setting: {
    config: Omit<NexaiRuntimeConfig, "jwtSecret" | "github"> & {
      jwtSecret: string;
      github: {
        clientId: string;
        clientSecret: string;
      };
    };
    updatedAt?: string;
  };
}> {
  const doc = await readRuntimeConfigDoc("NEXAI");
  const config = doc ? normalizeStoredNexaiConfig(doc.value) : getDefaults().nexai;
  getCache().nexai = config;

  return {
    setting: {
      config: {
        jwtSecret: maskSecret(config.jwtSecret),
        jwtExpiresIn: config.jwtExpiresIn,
        refreshExpiresIn: config.refreshExpiresIn,
        google: {
          clientId: config.google.clientId,
        },
        github: {
          clientId: config.github.clientId,
          clientSecret: maskSecret(config.github.clientSecret),
        },
        frontendUrl: config.frontendUrl,
      },
      updatedAt: doc?.updatedAt?.toISOString(),
    },
  };
}

export async function setNexaiSetting(input: Partial<NexaiRuntimeConfig>): Promise<{ updatedAt: string }> {
  const currentDoc = await readRuntimeConfigDoc("NEXAI");
  const current = currentDoc ? normalizeStoredNexaiConfig(currentDoc.value) : getCache().nexai;
  const inputGoogle = asObject(input.google);
  const inputGithub = asObject(input.github);

  const nextConfig: NexaiRuntimeConfig = {
    jwtSecret:
      typeof input.jwtSecret === "string" && input.jwtSecret.trim().length > 0
        ? input.jwtSecret.trim().slice(0, 1024)
        : current.jwtSecret,
    jwtExpiresIn: normalizeDuration(input.jwtExpiresIn, current.jwtExpiresIn),
    refreshExpiresIn: normalizeDuration(input.refreshExpiresIn, current.refreshExpiresIn),
    google: {
      clientId: normalizeOptionalString(inputGoogle.clientId, current.google.clientId, 512),
    },
    github: {
      clientId: normalizeOptionalString(inputGithub.clientId, current.github.clientId, 512),
      clientSecret:
        typeof inputGithub.clientSecret === "string" && inputGithub.clientSecret.trim().length > 0
          ? inputGithub.clientSecret.trim().slice(0, 1024)
          : current.github.clientSecret,
    },
    frontendUrl: normalizeUrl(input.frontendUrl, current.frontendUrl),
  };

  const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
    "NEXAI",
    nextConfig as unknown as Record<string, unknown>,
    currentDoc?.updatedAt,
  );

  getCache().nexai = nextConfig;
  markLoadedKey("NEXAI");
  invalidateHotCache("NEXAI");
  setInitialized(true);

  return { updatedAt: persistedAt.toISOString() };
}

export async function deleteNexaiSetting(): Promise<void> {
  await RuntimeConfigModel.deleteOne({ key: "NEXAI" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
  getCache().nexai = cloneRuntimeConfigDefaults(getDefaults()).nexai;
  deleteLoadedKey("NEXAI");
  invalidateHotCache("NEXAI");
}

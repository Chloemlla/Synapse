import {
  cloneRuntimeConfigDefaults,
  type CapAccountProtectionRuntimeConfig,
} from "../../config/runtimeConfigDefaults";
import { RuntimeConfigModel } from "../../models/runtimeConfigModel";
import { isValidCapSiteKey, sanitizeCapEndpoint, validateCapEndpoint } from "../turnstile/capEndpoint";
import { CAP_DEFAULT_API_ENDPOINT } from "../turnstile/constants";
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
  normalizeOptionalString,
} from "./typesAndConstants";

export function normalizeStoredCapAccountProtectionConfig(
  value: unknown,
  defaults = getDefaults().capAccountProtection,
): CapAccountProtectionRuntimeConfig {
  const raw = asObject(value);
  const rawSiteKey = hasOwnKey(raw, "siteKey")
    ? normalizeOptionalString(raw.siteKey, defaults.siteKey, 64)
    : defaults.siteKey;
  const siteKey = rawSiteKey && isValidCapSiteKey(rawSiteKey) ? rawSiteKey.trim() : "";

  const rawEndpoint = hasOwnKey(raw, "apiEndpoint")
    ? normalizeOptionalString(raw.apiEndpoint, defaults.apiEndpoint || CAP_DEFAULT_API_ENDPOINT, 512)
    : defaults.apiEndpoint || CAP_DEFAULT_API_ENDPOINT;
  const apiEndpoint = sanitizeCapEndpoint(rawEndpoint);

  return {
    enabled: normalizeBoolean(raw.enabled, defaults.enabled),
    siteKey,
    secretKey: normalizeOptionalString(raw.secretKey, defaults.secretKey, 1024),
    apiEndpoint,
    panelSecret: normalizeOptionalString(raw.panelSecret, defaults.panelSecret, 1024),
  };
}

export async function getCapAccountProtectionConfig(): Promise<CapAccountProtectionRuntimeConfig> {
  const doc = await readRuntimeConfigDoc("CAP_ACCOUNT_PROTECTION");
  const config = doc
    ? normalizeStoredCapAccountProtectionConfig(doc.value)
    : cloneRuntimeConfigDefaults(getDefaults()).capAccountProtection;
  getCache().capAccountProtection = config;
  return config;
}

export async function getCapAccountProtectionSetting(): Promise<{
  setting: {
    config: {
      enabled: boolean;
      siteKey: string;
      apiEndpoint: string;
      secretKey: string;
      hasSecretKey: boolean;
      panelSecret: string;
      hasPanelSecret: boolean;
    };
    updatedAt?: string;
  };
}> {
  const doc = await readRuntimeConfigDoc("CAP_ACCOUNT_PROTECTION");
  const config = doc
    ? normalizeStoredCapAccountProtectionConfig(doc.value)
    : getCache().capAccountProtection;
  getCache().capAccountProtection = config;

  return {
    setting: {
      config: {
        enabled: config.enabled,
        siteKey: config.siteKey,
        apiEndpoint: config.apiEndpoint,
        secretKey: maskSecret(config.secretKey),
        hasSecretKey: config.secretKey.length > 0,
        panelSecret: maskSecret(config.panelSecret),
        hasPanelSecret: config.panelSecret.length > 0,
      },
      updatedAt: doc?.updatedAt?.toISOString(),
    },
  };
}

export async function setCapAccountProtectionSetting(
  input: Partial<CapAccountProtectionRuntimeConfig> | Record<string, unknown>,
): Promise<{ updatedAt: string }> {
  const currentDoc = await readRuntimeConfigDoc("CAP_ACCOUNT_PROTECTION");
  const current = currentDoc
    ? normalizeStoredCapAccountProtectionConfig(currentDoc.value)
    : getCache().capAccountProtection;
  const obj = asObject(input);

  const nextEnabled = hasOwnKey(obj, "enabled")
    ? normalizeBoolean(obj.enabled, current.enabled)
    : current.enabled;

  let nextSiteKey = current.siteKey;
  if (hasOwnKey(obj, "siteKey")) {
    const candidate = typeof obj.siteKey === "string" ? obj.siteKey.trim() : "";
    if (!candidate) {
      nextSiteKey = "";
    } else if (!isValidCapSiteKey(candidate)) {
      throw new Error("Cap Site Key 格式非法（应为 10 位十六进制）");
    } else {
      nextSiteKey = candidate;
    }
  }

  let nextApiEndpoint = current.apiEndpoint || CAP_DEFAULT_API_ENDPOINT;
  if (hasOwnKey(obj, "apiEndpoint")) {
    const candidate = typeof obj.apiEndpoint === "string" ? obj.apiEndpoint.trim() : "";
    const validation = validateCapEndpoint(candidate);
    if (!validation.ok) {
      throw new Error(validation.reason || "Cap 实例地址非法");
    }
    nextApiEndpoint = validation.origin;
  }

  // Secret fields: leaving the field blank preserves the currently stored secret.
  const nextSecretKey =
    typeof obj.secretKey === "string" && obj.secretKey.trim().length > 0
      ? obj.secretKey.trim().slice(0, 1024)
      : current.secretKey;

  const nextPanelSecret =
    typeof obj.panelSecret === "string" && obj.panelSecret.trim().length > 0
      ? obj.panelSecret.trim().slice(0, 1024)
      : current.panelSecret;

  const nextConfig: CapAccountProtectionRuntimeConfig = {
    enabled: nextEnabled,
    siteKey: nextSiteKey,
    secretKey: nextSecretKey,
    apiEndpoint: nextApiEndpoint,
    panelSecret: nextPanelSecret,
  };

  const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
    "CAP_ACCOUNT_PROTECTION",
    nextConfig as unknown as Record<string, unknown>,
    currentDoc?.updatedAt,
  );

  getCache().capAccountProtection = nextConfig;
  markLoadedKey("CAP_ACCOUNT_PROTECTION");
  invalidateHotCache("CAP_ACCOUNT_PROTECTION");
  setInitialized(true);

  return { updatedAt: persistedAt.toISOString() };
}

export async function deleteCapAccountProtectionSetting(): Promise<void> {
  await RuntimeConfigModel.deleteOne({ key: "CAP_ACCOUNT_PROTECTION" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
  getCache().capAccountProtection = cloneRuntimeConfigDefaults(getDefaults()).capAccountProtection;
  deleteLoadedKey("CAP_ACCOUNT_PROTECTION");
  invalidateHotCache("CAP_ACCOUNT_PROTECTION");
}

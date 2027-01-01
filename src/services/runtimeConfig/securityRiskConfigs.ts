import {
  cloneRuntimeConfigDefaults,
  type AccountRiskRuntimeConfig,
  type FirstVisitVerificationRuntimeConfig,
  type MobileTokenIntegrityRuntimeConfig,
  type MobileTokenRotationRiskRuntimeConfig,
  type RegionPolicyRuntimeConfig,
  type SecuritySessionRuntimeConfig,
} from "../../config/runtimeConfigDefaults";
import { RuntimeConfigModel } from "../../models/runtimeConfigModel";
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
  ACCOUNT_RISK_AUTO_CAPS,
  ACCOUNT_RISK_STEP_UP_MODES,
  DEVICE_INTEGRITY_LEVELS,
  INTEGRITY_MODES,
  REGION_POLICY_MODES,
  ROTATION_RISK_GEO_SCOPES,
  asObject,
  hasOwnKey,
  normalizeBoolean,
  normalizeCountryList,
  normalizeInteger,
  normalizeOptionalString,
} from "./typesAndConstants";

export function normalizeStoredFirstVisitVerificationConfig(
  value: unknown,
  defaults = getDefaults().firstVisitVerification,
): FirstVisitVerificationRuntimeConfig {
  const raw = asObject(value);

  return {
    enabled: normalizeBoolean(raw.enabled, defaults.enabled),
  };
}

// 首访验证闸门（FIRST_VISIT_VERIFICATION）。只能在 env-manager 的「首访验证闸门」分区改；
// 保存后 config.enableFirstVisitVerification 立即读到新缓存值，无需重启即生效。
// 它是所有「未验证是否要卡」判据的同一个开关（/api/ip-verification 中间件、Turnstile/hCaptcha
// 校验、访问令牌签发、以及 proxycheck 的 first_visit_gate），所以这里不提供任何「只关某一环」的细粒度字段。
export async function getFirstVisitVerificationSetting(): Promise<{
  setting: {
    config: FirstVisitVerificationRuntimeConfig;
    updatedAt?: string;
  };
}> {
  const doc = await readRuntimeConfigDoc("FIRST_VISIT_VERIFICATION");
  const config = doc
    ? normalizeStoredFirstVisitVerificationConfig(doc.value)
    : getDefaults().firstVisitVerification;
  getCache().firstVisitVerification = config;

  return {
    setting: {
      config: {
        enabled: config.enabled,
      },
      updatedAt: doc?.updatedAt?.toISOString(),
    },
  };
}

export async function setFirstVisitVerificationSetting(
  input: Partial<FirstVisitVerificationRuntimeConfig> | Record<string, unknown>,
): Promise<{ updatedAt: string }> {
  const currentDoc = await readRuntimeConfigDoc("FIRST_VISIT_VERIFICATION");
  const current = currentDoc
    ? normalizeStoredFirstVisitVerificationConfig(currentDoc.value)
    : getCache().firstVisitVerification;
  const raw = asObject(input);

  const nextConfig: FirstVisitVerificationRuntimeConfig = {
    enabled: hasOwnKey(raw, "enabled") ? normalizeBoolean(raw.enabled, current.enabled) : current.enabled,
  };

  const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
    "FIRST_VISIT_VERIFICATION",
    nextConfig as unknown as Record<string, unknown>,
    currentDoc?.updatedAt,
  );

  getCache().firstVisitVerification = nextConfig;
  markLoadedKey("FIRST_VISIT_VERIFICATION");
  invalidateHotCache("FIRST_VISIT_VERIFICATION");
  setInitialized(true);

  return { updatedAt: persistedAt.toISOString() };
}

export async function deleteFirstVisitVerificationSetting(): Promise<void> {
  await RuntimeConfigModel.deleteOne({ key: "FIRST_VISIT_VERIFICATION" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
  getCache().firstVisitVerification = cloneRuntimeConfigDefaults(
    getDefaults(),
  ).firstVisitVerification;
  deleteLoadedKey("FIRST_VISIT_VERIFICATION");
  invalidateHotCache("FIRST_VISIT_VERIFICATION");
}

export function normalizeStoredMobileTokenIntegrityConfig(
  value: unknown,
  defaults = getDefaults().mobileTokenIntegrity,
): MobileTokenIntegrityRuntimeConfig {
  const raw = asObject(value);
  const mode = typeof raw.mode === "string" ? raw.mode.trim().toLowerCase() : "";
  const minDeviceIntegrity =
    typeof raw.minDeviceIntegrity === "string" &&
    (DEVICE_INTEGRITY_LEVELS as readonly string[]).includes(raw.minDeviceIntegrity.trim().toUpperCase())
      ? (raw.minDeviceIntegrity.trim().toUpperCase() as MobileTokenIntegrityRuntimeConfig["minDeviceIntegrity"])
      : defaults.minDeviceIntegrity;

  return {
    mode:
      mode === "observe" || mode === "enforce" || mode === "off"
        ? (mode as MobileTokenIntegrityRuntimeConfig["mode"])
        : defaults.mode,
    packageName: normalizeOptionalString(raw.packageName, defaults.packageName, 255),
    cloudProjectNumber: normalizeOptionalString(raw.cloudProjectNumber, defaults.cloudProjectNumber, 32),
    serviceAccountEmail: normalizeOptionalString(raw.serviceAccountEmail, defaults.serviceAccountEmail, 320),
    // 私钥是多行 PEM，normalizeOptionalString 会 trim 掉首尾空白但保留内部换行。
    serviceAccountPrivateKey: normalizeOptionalString(
      raw.serviceAccountPrivateKey,
      defaults.serviceAccountPrivateKey,
      8192,
    ),
    minDeviceIntegrity,
    requirePlayRecognizedApp: normalizeBoolean(raw.requirePlayRecognizedApp, defaults.requirePlayRecognizedApp),
    requireLicensedAccount: normalizeBoolean(raw.requireLicensedAccount, defaults.requireLicensedAccount),
    nonceTtlSeconds: normalizeInteger(raw.nonceTtlSeconds, defaults.nonceTtlSeconds, 30, 3600),
    timeoutMs: normalizeInteger(raw.timeoutMs, defaults.timeoutMs, 1000, 30_000),
    failOpen: normalizeBoolean(raw.failOpen, defaults.failOpen),
    downgradedTtlHours: normalizeInteger(raw.downgradedTtlHours, defaults.downgradedTtlHours, 1, 720),
    maxTokenAgeSeconds: normalizeInteger(raw.maxTokenAgeSeconds, defaults.maxTokenAgeSeconds, 60, 86_400),
  };
}

// Play Integrity 设备证明（MOBILE_TOKEN_INTEGRITY）。mode 只能从这里升档：
// off → observe（只记日志）→ enforce（判定并降级），保存后 ≤10s 在多实例收敛。
export async function getMobileTokenIntegritySetting(): Promise<{
  setting: {
    config: {
      mode: MobileTokenIntegrityRuntimeConfig["mode"];
      packageName: string;
      cloudProjectNumber: string;
      serviceAccountEmail: string;
      serviceAccountPrivateKey: string;
      hasServiceAccountPrivateKey: boolean;
      minDeviceIntegrity: MobileTokenIntegrityRuntimeConfig["minDeviceIntegrity"];
      requirePlayRecognizedApp: boolean;
      requireLicensedAccount: boolean;
      nonceTtlSeconds: number;
      timeoutMs: number;
      failOpen: boolean;
      downgradedTtlHours: number;
      maxTokenAgeSeconds: number;
    };
    updatedAt?: string;
  };
}> {
  const doc = await readRuntimeConfigDoc("MOBILE_TOKEN_INTEGRITY");
  const config = doc
    ? normalizeStoredMobileTokenIntegrityConfig(doc.value)
    : getDefaults().mobileTokenIntegrity;
  getCache().mobileTokenIntegrity = config;

  return {
    setting: {
      config: {
        mode: config.mode,
        packageName: config.packageName,
        cloudProjectNumber: config.cloudProjectNumber,
        serviceAccountEmail: config.serviceAccountEmail,
        // PEM 的掩码没有信息量，反而会漏出首尾；这里只回"配了没有"。
        serviceAccountPrivateKey: config.serviceAccountPrivateKey ? "********" : "",
        hasServiceAccountPrivateKey: config.serviceAccountPrivateKey.length > 0,
        minDeviceIntegrity: config.minDeviceIntegrity,
        requirePlayRecognizedApp: config.requirePlayRecognizedApp,
        requireLicensedAccount: config.requireLicensedAccount,
        nonceTtlSeconds: config.nonceTtlSeconds,
        timeoutMs: config.timeoutMs,
        failOpen: config.failOpen,
        downgradedTtlHours: config.downgradedTtlHours,
        maxTokenAgeSeconds: config.maxTokenAgeSeconds,
      },
      updatedAt: doc?.updatedAt?.toISOString(),
    },
  };
}

export async function setMobileTokenIntegritySetting(
  input: Partial<MobileTokenIntegrityRuntimeConfig> | Record<string, unknown>,
): Promise<{ updatedAt: string }> {
  const currentDoc = await readRuntimeConfigDoc("MOBILE_TOKEN_INTEGRITY");
  const current = currentDoc
    ? normalizeStoredMobileTokenIntegrityConfig(currentDoc.value)
    : getCache().mobileTokenIntegrity;
  const raw = asObject(input);

  let nextMode = current.mode;
  if (hasOwnKey(raw, "mode")) {
    const candidate = typeof raw.mode === "string" ? raw.mode.trim().toLowerCase() : "";
    if (!(INTEGRITY_MODES as readonly string[]).includes(candidate)) {
      throw new Error("MOBILE_TOKEN_INTEGRITY_MODE 必须是 off、observe 或 enforce");
    }
    nextMode = candidate as MobileTokenIntegrityRuntimeConfig["mode"];
  }

  const updateSecret = (key: string, currentValue: string): string => {
    if (!hasOwnKey(raw, key)) return currentValue;
    if (typeof raw[key] !== "string") throw new Error(`${key} 必须是字符串`);
    const value = (raw[key] as string).trim();
    if (!value) return currentValue;
    if (!value.includes("BEGIN") || !value.includes("PRIVATE KEY")) {
      throw new Error("serviceAccountPrivateKey 必须是含 BEGIN/END PRIVATE KEY 的 PEM 私钥");
    }
    return value.slice(0, 8192);
  };

  // 掩码回显值会被原样提交回来，不能拿它当新密钥写库。
  const submittedKey = typeof raw.serviceAccountPrivateKey === "string" ? raw.serviceAccountPrivateKey.trim() : "";
  const keepExistingKey = !submittedKey || submittedKey === "********";
  const nextConfig = normalizeStoredMobileTokenIntegrityConfig(
    {
      ...raw,
      serviceAccountPrivateKey: raw.clearServiceAccountPrivateKey === true
        ? ""
        : keepExistingKey
          ? current.serviceAccountPrivateKey
          : updateSecret("serviceAccountPrivateKey", current.serviceAccountPrivateKey),
    },
    current,
  );

  if (nextConfig.mode !== "off") {
    // 缺配置时本层只会恒判"无法判定"，升档等于骗自己，直接拒绝。
    const missing = [
      nextConfig.packageName ? "" : "packageName",
      nextConfig.cloudProjectNumber ? "" : "cloudProjectNumber",
      nextConfig.serviceAccountEmail ? "" : "serviceAccountEmail",
      nextConfig.serviceAccountPrivateKey ? "" : "serviceAccountPrivateKey",
    ].filter(Boolean);
    if (missing.length > 0) {
      throw new Error(`启用设备证明前需要先补齐：${missing.join("、")}`);
    }
  }

  const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
    "MOBILE_TOKEN_INTEGRITY",
    nextConfig as unknown as Record<string, unknown>,
    currentDoc?.updatedAt,
  );

  getCache().mobileTokenIntegrity = nextConfig;
  markLoadedKey("MOBILE_TOKEN_INTEGRITY");
  invalidateHotCache("MOBILE_TOKEN_INTEGRITY");
  setInitialized(true);

  return { updatedAt: persistedAt.toISOString() };
}

export async function deleteMobileTokenIntegritySetting(): Promise<void> {
  await RuntimeConfigModel.deleteOne({ key: "MOBILE_TOKEN_INTEGRITY" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
  getCache().mobileTokenIntegrity = cloneRuntimeConfigDefaults(
    getDefaults(),
  ).mobileTokenIntegrity;
  deleteLoadedKey("MOBILE_TOKEN_INTEGRITY");
  invalidateHotCache("MOBILE_TOKEN_INTEGRITY");
}

export function normalizeStoredMobileTokenRotationRiskConfig(
  value: unknown,
  defaults = getDefaults().mobileTokenRotationRisk,
): MobileTokenRotationRiskRuntimeConfig {
  const raw = asObject(value);
  const scope =
    typeof raw.geoJumpScope === "string" &&
    (ROTATION_RISK_GEO_SCOPES as readonly string[]).includes(raw.geoJumpScope.trim().toLowerCase())
      ? (raw.geoJumpScope.trim().toLowerCase() as MobileTokenRotationRiskRuntimeConfig["geoJumpScope"])
      : defaults.geoJumpScope;

  return {
    enabled: normalizeBoolean(raw.enabled, defaults.enabled),
    // 上限 24 小时：再长就没有"提级"的意义了。
    elevatedIntervalMinutes: normalizeInteger(
      raw.elevatedIntervalMinutes,
      defaults.elevatedIntervalMinutes,
      5,
      1440,
    ),
    geoJumpEnabled: normalizeBoolean(raw.geoJumpEnabled, defaults.geoJumpEnabled),
    geoJumpScope: scope,
    newDeviceTrustHours: normalizeInteger(raw.newDeviceTrustHours, defaults.newDeviceTrustHours, 1, 720),
    carryOverVerificationPending: normalizeBoolean(
      raw.carryOverVerificationPending,
      defaults.carryOverVerificationPending,
    ),
  };
}

// 风险分级轮换（MOBILE_TOKEN_ROTATION_RISK）：全是阈值，没有机密字段，
// 保存后 ≤10s 在多实例收敛；关掉即回到 24 小时节奏。
export async function getMobileTokenRotationRiskSetting(): Promise<{
  setting: {
    config: MobileTokenRotationRiskRuntimeConfig;
    updatedAt?: string;
  };
}> {
  const doc = await readRuntimeConfigDoc("MOBILE_TOKEN_ROTATION_RISK");
  const config = doc
    ? normalizeStoredMobileTokenRotationRiskConfig(doc.value)
    : getDefaults().mobileTokenRotationRisk;
  getCache().mobileTokenRotationRisk = config;

  return {
    setting: {
      config: { ...config },
      updatedAt: doc?.updatedAt?.toISOString(),
    },
  };
}

export async function setMobileTokenRotationRiskSetting(
  input: Partial<MobileTokenRotationRiskRuntimeConfig> | Record<string, unknown>,
): Promise<{ updatedAt: string }> {
  const currentDoc = await readRuntimeConfigDoc("MOBILE_TOKEN_ROTATION_RISK");
  const current = currentDoc
    ? normalizeStoredMobileTokenRotationRiskConfig(currentDoc.value)
    : getCache().mobileTokenRotationRisk;
  const raw = asObject(input);

  const nextConfig = normalizeStoredMobileTokenRotationRiskConfig(raw, current);

  if (nextConfig.enabled && nextConfig.elevatedIntervalMinutes >= 24 * 60) {
    // 提级间隔不小于默认节奏，开了等于没开，直接拒绝而不是静默接受。
    throw new Error("提级轮换间隔必须小于 1440 分钟（默认节奏），否则开关没有意义");
  }

  const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
    "MOBILE_TOKEN_ROTATION_RISK",
    nextConfig as unknown as Record<string, unknown>,
    currentDoc?.updatedAt,
  );

  getCache().mobileTokenRotationRisk = nextConfig;
  markLoadedKey("MOBILE_TOKEN_ROTATION_RISK");
  invalidateHotCache("MOBILE_TOKEN_ROTATION_RISK");
  setInitialized(true);

  return { updatedAt: persistedAt.toISOString() };
}

export async function deleteMobileTokenRotationRiskSetting(): Promise<void> {
  await RuntimeConfigModel.deleteOne({ key: "MOBILE_TOKEN_ROTATION_RISK" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
  getCache().mobileTokenRotationRisk = cloneRuntimeConfigDefaults(
    getDefaults(),
  ).mobileTokenRotationRisk;
  deleteLoadedKey("MOBILE_TOKEN_ROTATION_RISK");
  invalidateHotCache("MOBILE_TOKEN_ROTATION_RISK");
}

export function normalizeStoredAccountRiskConfig(
  value: unknown,
  defaults = getDefaults().accountRisk,
): AccountRiskRuntimeConfig {
  const raw = asObject(value);
  const cap =
    typeof raw.autoEscalationCap === "string" &&
    (ACCOUNT_RISK_AUTO_CAPS as readonly string[]).includes(raw.autoEscalationCap.trim().toLowerCase())
      ? (raw.autoEscalationCap.trim().toLowerCase() as AccountRiskRuntimeConfig["autoEscalationCap"])
      : defaults.autoEscalationCap;
  const stepUpMode =
    typeof raw.stepUpMode === "string" &&
    (ACCOUNT_RISK_STEP_UP_MODES as readonly string[]).includes(raw.stepUpMode.trim().toLowerCase())
      ? (raw.stepUpMode.trim().toLowerCase() as AccountRiskRuntimeConfig["stepUpMode"])
      : defaults.stepUpMode;

  const watchScoreThreshold = normalizeInteger(raw.watchScoreThreshold, defaults.watchScoreThreshold, 0, 100);
  const restrictedScoreThreshold = normalizeInteger(
    raw.restrictedScoreThreshold,
    defaults.restrictedScoreThreshold,
    0,
    100,
  );
  const dangerScoreThreshold = normalizeInteger(raw.dangerScoreThreshold, defaults.dangerScoreThreshold, 0, 100);

  return {
    enabled: normalizeBoolean(raw.enabled, defaults.enabled),
    evaluateOnLogin: normalizeBoolean(raw.evaluateOnLogin, defaults.evaluateOnLogin),
    windowDays: normalizeInteger(raw.windowDays, defaults.windowDays, 1, 365),
    ipSignalRetentionDays: normalizeInteger(raw.ipSignalRetentionDays, defaults.ipSignalRetentionDays, 7, 3650),
    highRiskIpScore: normalizeInteger(raw.highRiskIpScore, defaults.highRiskIpScore, 1, 100),
    minDistinctHighRiskIps: normalizeInteger(raw.minDistinctHighRiskIps, defaults.minDistinctHighRiskIps, 1, 100),
    // 单调性兜底：三个阈值必须非递减，否则“高分升低档”会出现不可解释的档位抖动。
    // 不报错是因为这三个值常被一起保存，逐个拒绝会把“改到一半”的配置卡在半路。
    watchScoreThreshold,
    restrictedScoreThreshold: Math.max(restrictedScoreThreshold, watchScoreThreshold),
    dangerScoreThreshold: Math.max(dangerScoreThreshold, restrictedScoreThreshold, watchScoreThreshold),
    autoEscalationCap: cap,
    newAccountWatchDays: normalizeInteger(raw.newAccountWatchDays, defaults.newAccountWatchDays, 0, 365),
    stepUpTtlSeconds: normalizeInteger(raw.stepUpTtlSeconds, defaults.stepUpTtlSeconds, 60, 7 * 24 * 3600),
    stepUpMode,
    stepUpEnabled: normalizeBoolean(raw.stepUpEnabled, defaults.stepUpEnabled),
    stepUpChallengeTtlSeconds: normalizeInteger(
      raw.stepUpChallengeTtlSeconds,
      defaults.stepUpChallengeTtlSeconds,
      30,
      3600,
    ),
    stepUpGrantTtlSeconds: normalizeInteger(raw.stepUpGrantTtlSeconds, defaults.stepUpGrantTtlSeconds, 5, 600),
    stepUpGrantMaxUses: normalizeInteger(raw.stepUpGrantMaxUses, defaults.stepUpGrantMaxUses, 1, 5),
    ipRecheckEnabled: normalizeBoolean(raw.ipRecheckEnabled, defaults.ipRecheckEnabled),
    sharingDetectionEnabled: normalizeBoolean(raw.sharingDetectionEnabled, defaults.sharingDetectionEnabled),
    sharingSessionWindowMinutes: normalizeInteger(
      raw.sharingSessionWindowMinutes,
      defaults.sharingSessionWindowMinutes,
      1,
      120,
    ),
    sharingMinDevices: normalizeInteger(raw.sharingMinDevices, defaults.sharingMinDevices, 2, 50),
    sharingMinCountries: normalizeInteger(raw.sharingMinCountries, defaults.sharingMinCountries, 2, 20),
    sharingMinConcurrentSessions: normalizeInteger(
      raw.sharingMinConcurrentSessions,
      defaults.sharingMinConcurrentSessions,
      2,
      50,
    ),
    sharingScoreWeight: normalizeInteger(raw.sharingScoreWeight, defaults.sharingScoreWeight, 0, 100),
    fingerprintComponentsEnabled: normalizeBoolean(
      raw.fingerprintComponentsEnabled,
      defaults.fingerprintComponentsEnabled,
    ),
  };
}

// 账户风险聚合与逐步验证（ACCOUNT_RISK / RC-06 / RC-12 / RC-02）。纯阈值与开关，
// 没有机密字段（与 signing 类不同），因此读也要管理员、写要超管。
export async function getAccountRiskSetting(): Promise<{
  setting: {
    config: AccountRiskRuntimeConfig;
    updatedAt?: string;
  };
}> {
  const doc = await readRuntimeConfigDoc("ACCOUNT_RISK");
  const config = doc ? normalizeStoredAccountRiskConfig(doc.value) : getDefaults().accountRisk;
  getCache().accountRisk = config;

  return {
    setting: {
      config: { ...config },
      updatedAt: doc?.updatedAt?.toISOString(),
    },
  };
}

export async function setAccountRiskSetting(
  input: Partial<AccountRiskRuntimeConfig> | Record<string, unknown>,
): Promise<{ updatedAt: string }> {
  const currentDoc = await readRuntimeConfigDoc("ACCOUNT_RISK");
  const current = currentDoc ? normalizeStoredAccountRiskConfig(currentDoc.value) : getCache().accountRisk;
  const raw = asObject(input);

  const nextConfig = normalizeStoredAccountRiskConfig(raw, current);

  if (nextConfig.enabled && nextConfig.autoEscalationCap === "restricted" && nextConfig.windowDays < 7) {
    // 7 天是信息论下限：窗口比新号观察期还短时，“多次命中”根本来不及累积。
    throw new Error("窗口小于 7 天不能开启 restricted 级自动升档：观察样本不足，必然误报");
  }

  const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
    "ACCOUNT_RISK",
    nextConfig as unknown as Record<string, unknown>,
    currentDoc?.updatedAt,
  );

  getCache().accountRisk = nextConfig;
  markLoadedKey("ACCOUNT_RISK");
  invalidateHotCache("ACCOUNT_RISK");
  setInitialized(true);

  return { updatedAt: persistedAt.toISOString() };
}

export async function deleteAccountRiskSetting(): Promise<void> {
  await RuntimeConfigModel.deleteOne({ key: "ACCOUNT_RISK" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
  getCache().accountRisk = cloneRuntimeConfigDefaults(getDefaults()).accountRisk;
  deleteLoadedKey("ACCOUNT_RISK");
  invalidateHotCache("ACCOUNT_RISK");
}

export function normalizeStoredSecuritySessionConfig(
  value: unknown,
  defaults = getDefaults().securitySession,
): SecuritySessionRuntimeConfig {
  const raw = asObject(value);
  return {
    // 3～5 分钟是审计给的区间；下限 60s 只是因为运维可能为了排障临时压得更短。
    ttlSeconds: normalizeInteger(raw.ttlSeconds, defaults.ttlSeconds, 60, 3600),
    bindUserAgent: normalizeBoolean(raw.bindUserAgent, defaults.bindUserAgent),
    revokeOnGeoJump: normalizeBoolean(raw.revokeOnGeoJump, defaults.revokeOnGeoJump),
  };
}

// 安全会话（SECURITY_SESSION / RC-40 / RC-41）。纯阈值与开关，读要管理员、写要超管。
export async function getSecuritySessionSetting(): Promise<{
  setting: { config: SecuritySessionRuntimeConfig; updatedAt?: string };
}> {
  const doc = await readRuntimeConfigDoc("SECURITY_SESSION");
  const config = doc ? normalizeStoredSecuritySessionConfig(doc.value) : getDefaults().securitySession;
  getCache().securitySession = config;
  return { setting: { config: { ...config }, updatedAt: doc?.updatedAt?.toISOString() } };
}

export async function setSecuritySessionSetting(
  input: Partial<SecuritySessionRuntimeConfig> | Record<string, unknown>,
): Promise<{ updatedAt: string }> {
  const currentDoc = await readRuntimeConfigDoc("SECURITY_SESSION");
  const current = currentDoc
    ? normalizeStoredSecuritySessionConfig(currentDoc.value)
    : getCache().securitySession;
  const nextConfig = normalizeStoredSecuritySessionConfig(asObject(input), current);

  const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
    "SECURITY_SESSION",
    nextConfig as unknown as Record<string, unknown>,
    currentDoc?.updatedAt,
  );

  getCache().securitySession = nextConfig;
  markLoadedKey("SECURITY_SESSION");
  invalidateHotCache("SECURITY_SESSION");
  setInitialized(true);
  return { updatedAt: persistedAt.toISOString() };
}

export async function deleteSecuritySessionSetting(): Promise<void> {
  await RuntimeConfigModel.deleteOne({ key: "SECURITY_SESSION" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
  getCache().securitySession = cloneRuntimeConfigDefaults(getDefaults()).securitySession;
  deleteLoadedKey("SECURITY_SESSION");
  invalidateHotCache("SECURITY_SESSION");
}

export function normalizeStoredRegionPolicyConfig(
  value: unknown,
  defaults = getDefaults().regionPolicy,
): RegionPolicyRuntimeConfig {
  const raw = asObject(value);
  const mode =
    typeof raw.mode === "string" && (REGION_POLICY_MODES as readonly string[]).includes(raw.mode.trim().toLowerCase())
      ? (raw.mode.trim().toLowerCase() as RegionPolicyRuntimeConfig["mode"])
      : defaults.mode;
  return {
    mode,
    allowedCountries: normalizeCountryList(raw.allowedCountries),
    blockedCountries: normalizeCountryList(raw.blockedCountries),
    failOpen: normalizeBoolean(raw.failOpen, defaults.failOpen),
  };
}

// 地区限制（REGION_POLICY / RC-13）。
export async function getRegionPolicySetting(): Promise<{
  setting: { config: RegionPolicyRuntimeConfig; updatedAt?: string };
}> {
  const doc = await readRuntimeConfigDoc("REGION_POLICY");
  const config = doc ? normalizeStoredRegionPolicyConfig(doc.value) : getDefaults().regionPolicy;
  getCache().regionPolicy = config;
  return { setting: { config: { ...config }, updatedAt: doc?.updatedAt?.toISOString() } };
}

export async function setRegionPolicySetting(
  input: Partial<RegionPolicyRuntimeConfig> | Record<string, unknown>,
): Promise<{ updatedAt: string }> {
  const currentDoc = await readRuntimeConfigDoc("REGION_POLICY");
  const current = currentDoc ? normalizeStoredRegionPolicyConfig(currentDoc.value) : getCache().regionPolicy;
  const nextConfig = normalizeStoredRegionPolicyConfig(asObject(input), current);

  if (nextConfig.mode !== "off" && nextConfig.allowedCountries.length === 0 && nextConfig.blockedCountries.length === 0) {
    // 开了限制却两份名单都空 = “所有地区都不可用”。判据没配置就不该生效，显式报错而不是静默锁死全站。
    throw new Error("开启地区限制前必须先配置至少一个国家（白名单或黑名单）");
  }

  const { updatedAt: persistedAt } = await writeRuntimeConfigDoc(
    "REGION_POLICY",
    nextConfig as unknown as Record<string, unknown>,
    currentDoc?.updatedAt,
  );
  getCache().regionPolicy = nextConfig;
  markLoadedKey("REGION_POLICY");
  invalidateHotCache("REGION_POLICY");
  setInitialized(true);
  return { updatedAt: persistedAt.toISOString() };
}

export async function deleteRegionPolicySetting(): Promise<void> {
  await RuntimeConfigModel.deleteOne({ key: "REGION_POLICY" }).exec(); // soft-delete-exempt: 删除后台配置覆盖以恢复部署默认值，非用户记录
  getCache().regionPolicy = cloneRuntimeConfigDefaults(getDefaults()).regionPolicy;
  deleteLoadedKey("REGION_POLICY");
  invalidateHotCache("REGION_POLICY");
}

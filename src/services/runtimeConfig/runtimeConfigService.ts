import { refreshLumenConfig } from "../../config/lumen";
import {
  cloneRuntimeConfigDefaults,
  type AccountRiskRuntimeConfig,
  type AdminSecurityRuntimeConfig,
  type CapAccountProtectionRuntimeConfig,
  type CdictSigningRuntimeConfig,
  type DeepLXRuntimeConfig,
  type EmailRuntimeConfig,
  type FirstVisitVerificationRuntimeConfig,
  type GoogleAuthRuntimeConfig,
  type IpqsRuntimeConfig,
  type LinuxDoRuntimeConfig,
  type MobileTokenIntegrityRuntimeConfig,
  type MobileTokenRotationRiskRuntimeConfig,
  type NexaiRuntimeConfig,
  type NexaiSigningRuntimeConfig,
  type ProxycheckRuntimeConfig,
  type QqGuardSigningRuntimeConfig,
  type RegionPolicyRuntimeConfig,
  type RegistrationInviteRuntimeConfig,
  type RuntimeConfigDefaults,
  type SecuritySessionRuntimeConfig,
  type SynapseAndroidRuntimeConfig,
  type TicketAttachmentRuntimeConfig,
  type TtsRuntimeConfig,
} from "../../config/runtimeConfigDefaults";
import type { TtsProviderOption } from "../../config/ttsProviderConfig";
import { type RuntimeConfigKey, RuntimeConfigModel } from "../../models/runtimeConfigModel";
import logger from "../../utils/logger";
import { BilibiliExtensionBundleError } from "../bilibili/bilibiliExtensionBundle";
import { mongoose } from "../infra/mongoService";
import { applyCacheForKey } from "./applyCache";
import {
  clearHotCacheExpiry,
  clearLoadedKeys,
  ensurePeriodicRefresh,
  getBilibiliExtensionMigrationChecked,
  getBilibiliExtensionWriteRevision,
  getCache,
  getDefaults,
  getLoadedKeys,
  isInitialized,
  markLoadedKey,
  setBilibiliExtensionMigrationChecked,
  setCache,
  setDefaults,
  setInitialized,
} from "./coreStore";
import {
  deleteGoogleAuthSetting,
  deleteIpqsSetting,
  deleteLinuxDoSetting,
  deleteSynapseAndroidSetting,
  getBilibiliExtensionSetting,
  getGoogleAuthSetting,
  getIpqsSetting,
  getLinuxDoSetting,
  getSynapseAndroidSetting,
  migrateBilibiliExtensionSetting,
  setBilibiliExtensionSetting,
  setGoogleAuthSetting,
  setIpqsSetting,
  setLinuxDoSetting,
  setSynapseAndroidSetting,
} from "./providerConfigs";
import {
  deleteAccountRiskSetting,
  deleteFirstVisitVerificationSetting,
  deleteMobileTokenIntegritySetting,
  deleteMobileTokenRotationRiskSetting,
  deleteRegionPolicySetting,
  deleteSecuritySessionSetting,
  getAccountRiskSetting,
  getFirstVisitVerificationSetting,
  getMobileTokenIntegritySetting,
  getMobileTokenRotationRiskSetting,
  getRegionPolicySetting,
  getSecuritySessionSetting,
  setAccountRiskSetting,
  setFirstVisitVerificationSetting,
  setMobileTokenIntegritySetting,
  setMobileTokenRotationRiskSetting,
  setRegionPolicySetting,
  setSecuritySessionSetting,
} from "./securityRiskConfigs";
import {
  deleteCdictSigningSetting,
  deleteCdictUpstreamSetting,
  deleteDeepLXSetting,
  deleteNexaiSetting,
  getCdictSigningSetting,
  getCdictUpstreamSetting,
  getDeepLXSetting,
  getNexaiSetting,
  setCdictSigningSetting,
  setCdictUpstreamSetting,
  setDeepLXSetting,
  setNexaiSetting,
} from "./serviceConfigs";
import {
  deleteNexaiSigningSetting,
  deleteProxycheckSetting,
  deleteQqGuardSigningSetting,
  deleteRegistrationInviteSetting,
  deleteTicketAttachmentSetting,
  getNexaiSigningSetting,
  getProxycheckSetting,
  getQqGuardSigningSetting,
  getRegistrationInviteSetting,
  getTicketAttachmentSetting,
  setNexaiSigningSetting,
  setProxycheckSetting,
  setQqGuardSigningSetting,
  setRegistrationInviteSetting,
  setTicketAttachmentSetting,
} from "./signingConfigs";
import {
  deleteCapAccountProtectionSetting,
  getCapAccountProtectionConfig,
  getCapAccountProtectionSetting,
  setCapAccountProtectionSetting,
} from "./capAccountProtectionConfig";
import {
  deleteLumenSetting,
  getLumenSetting,
  setLumenSetting,
} from "./lumenConfig";
import {
  deleteAdminSecuritySetting,
  deleteEmailSetting,
  deleteTtsSetting,
  getAdminSecuritySetting,
  getEmailSetting,
  getRawTtsConfig,
  getRawTtsProviderConfig,
  getTtsProviderSetting,
  getTtsSetting,
  hasAdminSecurityPassword,
  setAdminSecuritySetting,
  setEdgeVoiceCatalog,
  setEmailSetting,
  setTtsProviderSetting,
  setTtsSetting,
  verifyAdminSecurityPassword,
} from "./ttsEmailAdminConfigs";
import { RUNTIME_CONFIG_KEYS } from "./typesAndConstants";

export {
  GOOGLE_WEB_CLIENT_ID_PATTERN,
  isValidGoogleWebClientId,
  extractGoogleAuthClientId,
  looksLikeGoogleOAuthClientJson,
  isInstalledOnlyGoogleOAuthClientJson,
  assertGoogleAuthClientIdForGsi,
} from "./googleAuthHelpers";

export { normalizeTicketAttachmentGrantedUserIds } from "./signingConfigs";

export class RuntimeConfigService {
  static configureDefaults(defaults: RuntimeConfigDefaults): void {
    const nextDefaults = cloneRuntimeConfigDefaults(defaults);
    setDefaults(nextDefaults);
    clearHotCacheExpiry();

    const loadedKeys = getLoadedKeys();
    const cache = getCache();

    if (!loadedKeys.has("IPQS")) {
      cache.ipqs = cloneRuntimeConfigDefaults(defaults).ipqs;
    }
    if (!loadedKeys.has("LINUXDO")) {
      cache.linuxdo = cloneRuntimeConfigDefaults(defaults).linuxdo;
    }
    if (!loadedKeys.has("GOOGLE_AUTH")) {
      cache.googleAuth = cloneRuntimeConfigDefaults(defaults).googleAuth;
    }
    if (!loadedKeys.has("DEEPLX")) {
      cache.deeplx = cloneRuntimeConfigDefaults(defaults).deeplx;
    }
    if (!loadedKeys.has("NEXAI")) {
      cache.nexai = cloneRuntimeConfigDefaults(defaults).nexai;
    }
    if (!loadedKeys.has("TTS")) {
      cache.tts = cloneRuntimeConfigDefaults(defaults).tts;
    }
    if (!loadedKeys.has("TTS_PROVIDER")) {
      cache.ttsProvider = cloneRuntimeConfigDefaults(defaults).ttsProvider;
    }
    if (!loadedKeys.has("EMAIL")) {
      cache.email = cloneRuntimeConfigDefaults(defaults).email;
    }
    if (!loadedKeys.has("ADMIN_SECURITY")) {
      cache.adminSecurity = cloneRuntimeConfigDefaults(defaults).adminSecurity;
    }
    if (!loadedKeys.has("SYNAPSE_ANDROID")) {
      cache.synapseAndroid = cloneRuntimeConfigDefaults(defaults).synapseAndroid;
    }
    if (!loadedKeys.has("NEXAI_SIGNING")) {
      cache.nexaiSigning = cloneRuntimeConfigDefaults(defaults).nexaiSigning;
    }
    if (!loadedKeys.has("CDICT_SIGNING")) {
      cache.cdictSigning = cloneRuntimeConfigDefaults(defaults).cdictSigning;
    }
    if (!loadedKeys.has("CDICT_UPSTREAM")) {
      cache.cdictUpstream = { ...defaults.cdictUpstream };
    }
    if (!loadedKeys.has("QQ_GUARD_SIGNING")) {
      cache.qqGuardSigning = cloneRuntimeConfigDefaults(defaults).qqGuardSigning;
    }
    if (!loadedKeys.has("PROXYCHECK")) {
      cache.proxycheck = cloneRuntimeConfigDefaults(defaults).proxycheck;
    }
    if (!loadedKeys.has("REGISTRATION_INVITE")) {
      cache.registrationInvite = cloneRuntimeConfigDefaults(defaults).registrationInvite;
    }
    if (!loadedKeys.has("TICKET_ATTACHMENTS")) {
      cache.ticketAttachments = cloneRuntimeConfigDefaults(defaults).ticketAttachments;
    }
    if (!loadedKeys.has("FIRST_VISIT_VERIFICATION")) {
      cache.firstVisitVerification = cloneRuntimeConfigDefaults(defaults).firstVisitVerification;
    }
    if (!loadedKeys.has("MOBILE_TOKEN_INTEGRITY")) {
      cache.mobileTokenIntegrity = cloneRuntimeConfigDefaults(defaults).mobileTokenIntegrity;
    }
    if (!loadedKeys.has("MOBILE_TOKEN_ROTATION_RISK")) {
      cache.mobileTokenRotationRisk = cloneRuntimeConfigDefaults(defaults).mobileTokenRotationRisk;
    }
    if (!loadedKeys.has("ACCOUNT_RISK")) {
      cache.accountRisk = cloneRuntimeConfigDefaults(defaults).accountRisk;
    }
    if (!loadedKeys.has("SECURITY_SESSION")) {
      cache.securitySession = cloneRuntimeConfigDefaults(defaults).securitySession;
    }
    if (!loadedKeys.has("REGION_POLICY")) {
      cache.regionPolicy = cloneRuntimeConfigDefaults(defaults).regionPolicy;
    }
    if (!loadedKeys.has("CAP_ACCOUNT_PROTECTION")) {
      cache.capAccountProtection = cloneRuntimeConfigDefaults(defaults).capAccountProtection;
    }
    if (!loadedKeys.has("LUMEN")) {
      cache.lumen = cloneRuntimeConfigDefaults(defaults).lumen;
      refreshLumenConfig(cache.lumen);
    }
  }

  static getCachedConfig(): RuntimeConfigDefaults {
    return getCache();
  }

  static async initialize(force = false): Promise<void> {
    if (mongoose.connection.readyState !== 1) return;
    if (isInitialized() && !force) return;

    const extensionRevision = getBilibiliExtensionWriteRevision();
    const docs = await RuntimeConfigModel.find({
      key: { $in: [...RUNTIME_CONFIG_KEYS] },
    })
      .lean()
      .exec();

    if (!getBilibiliExtensionMigrationChecked()) {
      try {
        if (!docs.some((doc) => doc.key === "BILIBILI_EXTENSION")) {
          const migrated = await migrateBilibiliExtensionSetting();
          if (migrated) docs.push(migrated);
        }
        setBilibiliExtensionMigrationChecked(true);
      } catch (error) {
        // 此设置迁移失败不能让其他运行时配置失效；数据库暂时不可用则在下次刷新时重试。
        const invalidLegacy = error instanceof BilibiliExtensionBundleError;
        setBilibiliExtensionMigrationChecked(invalidLegacy);
        logger.warn("[RuntimeConfig] 未能迁移 B 站扩展配置", {
          reason: invalidLegacy ? "invalid_legacy_config" : "storage_error",
        });
      }
    }

    const nextCache = cloneRuntimeConfigDefaults(getDefaults());
    clearLoadedKeys();

    // G5-37: 一次性原子替换 runtimeConfigCache，遍历期间读者看不到"一半新一半旧"的混合配置；
    // 不再从旧缓存回抄（避免 DB 已删除的 key 被"复活"）。
    for (const doc of docs) {
      if (!doc?.key) continue;
      applyCacheForKey(nextCache, doc.key as RuntimeConfigKey, doc.value);
      markLoadedKey(doc.key as RuntimeConfigKey);
    }

    // 正在刷新旧快照时，本实例保存成功的新值不能被覆盖回旧状态。
    if (extensionRevision !== getBilibiliExtensionWriteRevision()) {
      nextCache.bilibiliExtension = getCache().bilibiliExtension;
      markLoadedKey("BILIBILI_EXTENSION");
    }
    setCache(nextCache);
    clearHotCacheExpiry();
    setInitialized(true);
    ensurePeriodicRefresh(() => RuntimeConfigService.initialize(true));
    logger.info("[RuntimeConfig] Loaded runtime config from MongoDB", {
      loadedKeys: Array.from(getLoadedKeys()),
    });
  }

  static getBilibiliExtensionSetting() {
    return getBilibiliExtensionSetting();
  }

  static setBilibiliExtensionSetting(input: unknown): Promise<void> {
    return setBilibiliExtensionSetting(input);
  }

  static getIpqsSetting() {
    return getIpqsSetting();
  }

  static setIpqsSetting(input: Partial<IpqsRuntimeConfig>) {
    return setIpqsSetting(input);
  }

  static deleteIpqsSetting() {
    return deleteIpqsSetting();
  }

  static getLinuxDoSetting() {
    return getLinuxDoSetting();
  }

  static setLinuxDoSetting(input: Partial<LinuxDoRuntimeConfig>) {
    return setLinuxDoSetting(input);
  }

  static deleteLinuxDoSetting() {
    return deleteLinuxDoSetting();
  }

  static getGoogleAuthSetting() {
    return getGoogleAuthSetting();
  }

  static setGoogleAuthSetting(input: Partial<GoogleAuthRuntimeConfig> | Record<string, unknown>) {
    return setGoogleAuthSetting(input);
  }

  static deleteGoogleAuthSetting() {
    return deleteGoogleAuthSetting();
  }

  static getSynapseAndroidSetting() {
    return getSynapseAndroidSetting();
  }

  static setSynapseAndroidSetting(input: Partial<SynapseAndroidRuntimeConfig> | Record<string, unknown>) {
    return setSynapseAndroidSetting(input);
  }

  static deleteSynapseAndroidSetting() {
    return deleteSynapseAndroidSetting();
  }

  static getNexaiSigningSetting() {
    return getNexaiSigningSetting();
  }

  static setNexaiSigningSetting(input: Partial<NexaiSigningRuntimeConfig> | Record<string, unknown>) {
    return setNexaiSigningSetting(input);
  }

  static deleteNexaiSigningSetting() {
    return deleteNexaiSigningSetting();
  }

  static getQqGuardSigningSetting() {
    return getQqGuardSigningSetting();
  }

  static setQqGuardSigningSetting(input: Partial<QqGuardSigningRuntimeConfig> | Record<string, unknown>) {
    return setQqGuardSigningSetting(input);
  }

  static deleteQqGuardSigningSetting() {
    return deleteQqGuardSigningSetting();
  }

  static getProxycheckSetting() {
    return getProxycheckSetting();
  }

  static setProxycheckSetting(input: Partial<ProxycheckRuntimeConfig> | Record<string, unknown>) {
    return setProxycheckSetting(input);
  }

  static deleteProxycheckSetting() {
    return deleteProxycheckSetting();
  }

  static getRegistrationInviteSetting() {
    return getRegistrationInviteSetting();
  }

  static setRegistrationInviteSetting(input: Partial<RegistrationInviteRuntimeConfig> | Record<string, unknown>) {
    return setRegistrationInviteSetting(input);
  }

  static deleteRegistrationInviteSetting() {
    return deleteRegistrationInviteSetting();
  }

  static getTicketAttachmentSetting() {
    return getTicketAttachmentSetting();
  }

  static setTicketAttachmentSetting(input: Partial<TicketAttachmentRuntimeConfig> | Record<string, unknown>) {
    return setTicketAttachmentSetting(input);
  }

  static deleteTicketAttachmentSetting() {
    return deleteTicketAttachmentSetting();
  }

  static getFirstVisitVerificationSetting() {
    return getFirstVisitVerificationSetting();
  }

  static setFirstVisitVerificationSetting(
    input: Partial<FirstVisitVerificationRuntimeConfig> | Record<string, unknown>,
  ) {
    return setFirstVisitVerificationSetting(input);
  }

  static deleteFirstVisitVerificationSetting() {
    return deleteFirstVisitVerificationSetting();
  }

  static getMobileTokenIntegritySetting() {
    return getMobileTokenIntegritySetting();
  }

  static setMobileTokenIntegritySetting(
    input: Partial<MobileTokenIntegrityRuntimeConfig> | Record<string, unknown>,
  ) {
    return setMobileTokenIntegritySetting(input);
  }

  static deleteMobileTokenIntegritySetting() {
    return deleteMobileTokenIntegritySetting();
  }

  static getMobileTokenRotationRiskSetting() {
    return getMobileTokenRotationRiskSetting();
  }

  static setMobileTokenRotationRiskSetting(
    input: Partial<MobileTokenRotationRiskRuntimeConfig> | Record<string, unknown>,
  ) {
    return setMobileTokenRotationRiskSetting(input);
  }

  static deleteMobileTokenRotationRiskSetting() {
    return deleteMobileTokenRotationRiskSetting();
  }

  static getAccountRiskSetting() {
    return getAccountRiskSetting();
  }

  static setAccountRiskSetting(input: Partial<AccountRiskRuntimeConfig> | Record<string, unknown>) {
    return setAccountRiskSetting(input);
  }

  static deleteAccountRiskSetting() {
    return deleteAccountRiskSetting();
  }

  static getSecuritySessionSetting() {
    return getSecuritySessionSetting();
  }

  static setSecuritySessionSetting(input: Partial<SecuritySessionRuntimeConfig> | Record<string, unknown>) {
    return setSecuritySessionSetting(input);
  }

  static deleteSecuritySessionSetting() {
    return deleteSecuritySessionSetting();
  }

  static getRegionPolicySetting() {
    return getRegionPolicySetting();
  }

  static setRegionPolicySetting(input: Partial<RegionPolicyRuntimeConfig> | Record<string, unknown>) {
    return setRegionPolicySetting(input);
  }

  static deleteRegionPolicySetting() {
    return deleteRegionPolicySetting();
  }

  static getCdictUpstreamSetting() {
    return getCdictUpstreamSetting();
  }

  static setCdictUpstreamSetting(input: unknown) {
    return setCdictUpstreamSetting(input);
  }

  static deleteCdictUpstreamSetting() {
    return deleteCdictUpstreamSetting();
  }

  static getCdictSigningSetting() {
    return getCdictSigningSetting();
  }

  static setCdictSigningSetting(input: Partial<CdictSigningRuntimeConfig> | Record<string, unknown>) {
    return setCdictSigningSetting(input);
  }

  static deleteCdictSigningSetting() {
    return deleteCdictSigningSetting();
  }

  static getDeepLXSetting() {
    return getDeepLXSetting();
  }

  static setDeepLXSetting(input: Partial<DeepLXRuntimeConfig>) {
    return setDeepLXSetting(input);
  }

  static deleteDeepLXSetting() {
    return deleteDeepLXSetting();
  }

  static getNexaiSetting() {
    return getNexaiSetting();
  }

  static setNexaiSetting(input: Partial<NexaiRuntimeConfig>) {
    return setNexaiSetting(input);
  }

  static deleteNexaiSetting() {
    return deleteNexaiSetting();
  }

  static getTtsSetting() {
    return getTtsSetting();
  }

  static getRawTtsConfig() {
    return getRawTtsConfig();
  }

  static setTtsSetting(input: Partial<TtsRuntimeConfig>) {
    return setTtsSetting(input);
  }

  static deleteTtsSetting() {
    return deleteTtsSetting();
  }

  static getRawTtsProviderConfig() {
    return getRawTtsProviderConfig();
  }

  static getTtsProviderSetting() {
    return getTtsProviderSetting();
  }

  static setTtsProviderSetting(input: unknown) {
    return setTtsProviderSetting(input);
  }

  static setEdgeVoiceCatalog(catalog: TtsProviderOption[]) {
    return setEdgeVoiceCatalog(catalog);
  }

  static getEmailSetting() {
    return getEmailSetting();
  }

  static setEmailSetting(input: Partial<EmailRuntimeConfig>) {
    return setEmailSetting(input);
  }

  static deleteEmailSetting() {
    return deleteEmailSetting();
  }

  static getAdminSecuritySetting() {
    return getAdminSecuritySetting();
  }

  static hasAdminSecurityPassword(field: "operationPassword" | "serverStatusPassword" | "publicShortUrlPassword") {
    return hasAdminSecurityPassword(field);
  }

  static verifyAdminSecurityPassword(
    field: "operationPassword" | "serverStatusPassword" | "publicShortUrlPassword",
    candidate: unknown,
  ) {
    return verifyAdminSecurityPassword(field, candidate);
  }

  static setAdminSecuritySetting(input: Partial<AdminSecurityRuntimeConfig>) {
    return setAdminSecuritySetting(input);
  }

  static deleteAdminSecuritySetting() {
    return deleteAdminSecuritySetting();
  }

  static getCapAccountProtectionConfig() {
    return getCapAccountProtectionConfig();
  }

  static getCapAccountProtectionSetting() {
    return getCapAccountProtectionSetting();
  }

  static setCapAccountProtectionSetting(
    input: Partial<CapAccountProtectionRuntimeConfig> | Record<string, unknown>,
  ) {
    return setCapAccountProtectionSetting(input);
  }

  static deleteCapAccountProtectionSetting() {
    return deleteCapAccountProtectionSetting();
  }

  static getLumenSetting() {
    return getLumenSetting();
  }

  static setLumenSetting(input: unknown) {
    return setLumenSetting(input);
  }

  static deleteLumenSetting() {
    return deleteLumenSetting();
  }
}

import { normalizeStoredCdictUpstreamConfig } from "../../config/cdictUpstreamConfig";
import { refreshLumenConfig } from "../../config/lumen";
import type { RuntimeConfigDefaults } from "../../config/runtimeConfigDefaults";
import type { RuntimeConfigKey } from "../../models/runtimeConfigModel";
import logger from "../../utils/logger";
import { normalizeStoredExtensionConfig } from "../bilibili/bilibiliExtensionBundle";
import { getDefaults } from "./coreStore";
import {
  normalizeStoredGoogleAuthConfig,
  normalizeStoredIpqsConfig,
  normalizeStoredLinuxDoConfig,
  normalizeStoredSynapseAndroidConfig,
} from "./providerConfigs";
import {
  normalizeStoredAccountRiskConfig,
  normalizeStoredFirstVisitVerificationConfig,
  normalizeStoredMobileTokenIntegrityConfig,
  normalizeStoredMobileTokenRotationRiskConfig,
  normalizeStoredRegionPolicyConfig,
  normalizeStoredSecuritySessionConfig,
} from "./securityRiskConfigs";
import {
  normalizeStoredCdictSigningConfig,
  normalizeStoredDeepLXConfig,
  normalizeStoredNexaiConfig,
} from "./serviceConfigs";
import {
  normalizeStoredNexaiSigningConfig,
  normalizeStoredProxycheckConfig,
  normalizeStoredQqGuardSigningConfig,
  normalizeStoredRegistrationInviteConfig,
  normalizeStoredTicketAttachmentConfig,
} from "./signingConfigs";
import { normalizeStoredCapAccountProtectionConfig } from "./capAccountProtectionConfig";
import { normalizeStoredLumenConfig } from "./lumenConfig";
import {
  normalizeStoredAdminSecurityConfig,
  normalizeStoredEmailConfig,
  normalizeStoredTtsConfig,
  normalizeStoredTtsProviderConfig,
} from "./ttsEmailAdminConfigs";

// G5-37: 纯函数——只写传入的 target 缓存，不在遍历中改在用的 runtimeConfigCache。
export function applyCacheForKey(target: RuntimeConfigDefaults, key: RuntimeConfigKey, value: unknown): void {
  switch (key) {
    case "IPQS":
      target.ipqs = normalizeStoredIpqsConfig(value);
      return;
    case "LINUXDO":
      target.linuxdo = normalizeStoredLinuxDoConfig(value);
      return;
    case "GOOGLE_AUTH":
      target.googleAuth = normalizeStoredGoogleAuthConfig(value);
      return;
    case "DEEPLX":
      target.deeplx = normalizeStoredDeepLXConfig(value);
      return;
    case "TTS":
      target.tts = normalizeStoredTtsConfig(value);
      return;
    case "TTS_PROVIDER":
      target.ttsProvider = normalizeStoredTtsProviderConfig(value);
      return;
    case "EMAIL":
      target.email = normalizeStoredEmailConfig(value);
      return;
    case "ADMIN_SECURITY":
      target.adminSecurity = normalizeStoredAdminSecurityConfig(value);
      return;
    case "SYNAPSE_ANDROID":
      target.synapseAndroid = normalizeStoredSynapseAndroidConfig(value);
      return;
    case "NEXAI_SIGNING":
      target.nexaiSigning = normalizeStoredNexaiSigningConfig(value);
      return;
    case "CDICT_SIGNING":
      target.cdictSigning = normalizeStoredCdictSigningConfig(value);
      return;
    case "CDICT_UPSTREAM":
      target.cdictUpstream = normalizeStoredCdictUpstreamConfig(value, getDefaults().cdictUpstream);
      return;
    case "QQ_GUARD_SIGNING":
      target.qqGuardSigning = normalizeStoredQqGuardSigningConfig(value);
      return;
    case "PROXYCHECK":
      target.proxycheck = normalizeStoredProxycheckConfig(value);
      return;
    case "REGISTRATION_INVITE":
      target.registrationInvite = normalizeStoredRegistrationInviteConfig(value);
      return;
    case "BILIBILI_EXTENSION":
      target.bilibiliExtension = normalizeStoredExtensionConfig(value);
      return;
    case "TICKET_ATTACHMENTS":
      target.ticketAttachments = normalizeStoredTicketAttachmentConfig(value);
      return;
    case "FIRST_VISIT_VERIFICATION":
      target.firstVisitVerification = normalizeStoredFirstVisitVerificationConfig(value);
      return;
    case "MOBILE_TOKEN_INTEGRITY":
      target.mobileTokenIntegrity = normalizeStoredMobileTokenIntegrityConfig(value);
      return;
    case "MOBILE_TOKEN_ROTATION_RISK":
      target.mobileTokenRotationRisk = normalizeStoredMobileTokenRotationRiskConfig(value);
      return;
    case "ACCOUNT_RISK":
      target.accountRisk = normalizeStoredAccountRiskConfig(value);
      return;
    case "SECURITY_SESSION":
      target.securitySession = normalizeStoredSecuritySessionConfig(value);
      return;
    case "REGION_POLICY":
      target.regionPolicy = normalizeStoredRegionPolicyConfig(value);
      return;
    case "CAP_ACCOUNT_PROTECTION":
      target.capAccountProtection = normalizeStoredCapAccountProtectionConfig(value);
      return;
    case "LUMEN": {
      const config = normalizeStoredLumenConfig(value, target.lumen);
      target.lumen = config;
      refreshLumenConfig(config);
      return;
    }
    case "NEXAI":
      target.nexai = normalizeStoredNexaiConfig(value);
      return;
    default:
      // 未收录的 key 绝不当作 NEXAI 配置解析，避免新增配置项悄悄清空包含 jwtSecret 的 nexai 缓存。
      logger.warn("[RuntimeConfig] 未知 runtime config key", { key });
  }
}

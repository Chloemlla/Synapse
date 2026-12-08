import getApiBaseUrl from '../../api';
import { getSecuritySessionToken } from '../../hooks/useSecuritySession';


const API_BASE_URL = getApiBaseUrl();

export const API_URL = `${API_BASE_URL}/api/admin/envs`;
export const CONFIGURATION_NOTICE_API = `${API_BASE_URL}/api/health/configuration-notice`;
export const OUTEMAIL_API = `${API_BASE_URL}/api/admin/outemail/settings`;
export const EMAIL_SYSTEM_API = `${API_BASE_URL}/api/admin/email-system/setting`;
export const MODLIST_API = `${API_BASE_URL}/api/admin/modlist/setting`;
export const TTS_API = `${API_BASE_URL}/api/admin/tts/setting`;
export const TTS_PROVIDER_ADMIN_API = `${API_BASE_URL}/api/admin/tts/provider`;
export const TTS_EDGE_VOICES_REFRESH_API = `${API_BASE_URL}/api/admin/tts/provider/edge-voices/refresh`;
export const LIBRECHAT_PROVIDERS_API = `${API_BASE_URL}/api/librechat/admin/providers`;
/** GeoGebra 工作台的 AI 提供商：来源选择 + 独立配置 / 复用 LibreChat 提供者。 */
export const GEOGEBRA_AI_SETTING_API = `${API_BASE_URL}/api/admin/geogebra/ai/setting`;
export const SHORTURL_AES_API = `${API_BASE_URL}/api/shorturl/admin/aes-key`;
export const WEBHOOK_SECRET_API = `${API_BASE_URL}/api/admin/webhook/secret`;
export const IPFS_CONFIG_API = `${API_BASE_URL}/api/ipfs/settings`;
export const TURNSTILE_CONFIG_API = `${API_BASE_URL}/api/turnstile/config`;
export const HCAPTCHA_CONFIG_API = `${API_BASE_URL}/api/turnstile/hcaptcha-config`;
export const CLARITY_CONFIG_API = `${API_BASE_URL}/api/tts/clarity/config`;
export const GITHUB_BILLING_CONFIG_API = `${API_BASE_URL}/api/github-billing/config`;
export const GITHUB_BILLING_MULTI_CONFIG_API = `${API_BASE_URL}/api/github-billing/multi-config`;
export const GOOGLE_AUTH_API = `${API_BASE_URL}/api/admin/google-auth/setting`;
export const NEXAI_SETTING_API = `${API_BASE_URL}/api/admin/nexai/setting`;
export const NEXAI_SIGNING_API = `${API_BASE_URL}/api/admin/nexai-signing/setting`;
export const QQ_GUARD_SIGNING_API = `${API_BASE_URL}/api/admin/qq-guard-signing/setting`;
export const PROXYCHECK_API = `${API_BASE_URL}/api/admin/proxycheck/setting`;
export const REGISTRATION_INVITE_API = `${API_BASE_URL}/api/admin/registration-invite/setting`;
export const FIRST_VISIT_VERIFICATION_API = `${API_BASE_URL}/api/admin/first-visit-verification/setting`;
export const CDICT_SIGNING_API = `${API_BASE_URL}/api/admin/cdict-signing/setting`;
export const CDICT_UPSTREAM_API = `${API_BASE_URL}/api/admin/cdict-upstream/setting`;
export const SYNAPSE_ANDROID_API = `${API_BASE_URL}/api/admin/synapse-android/setting`;
export const BILIBILI_SYNC_EXTENSION_API = `${API_BASE_URL}/api/admin/bilibili-extension/setting`;
export const CDICT_DONATION_API = `${API_BASE_URL}/api/admin/cdict-donation/setting`;
export const CDICT_DONATION_CLAIMS_API = `${API_BASE_URL}/api/admin/cdict-donation/claims`;
export const CDICT_DONATE_PUBLIC_API = `${API_BASE_URL}/api/cdict/donate`;
export const ECOENCHANTS_TOKEN_API = `${API_BASE_URL}/api/admin/envs`;
export const ECOENCHANTS_WEBHOOK_API = `${API_BASE_URL}/api/admin/envs`;
export const SECURITY_SECRET_API = `${API_BASE_URL}/api/admin/envs`;
export const REVEAL_KEY_API = `${API_BASE_URL}/api/admin/envs/reveal-key`;
export const END_SECURITY_SESSIONS_API = `${API_BASE_URL}/api/admin/envs/end-sessions`;
export const ROTATE_AES_KEY_API = `${API_BASE_URL}/api/admin/envs/rotate-aes-key`;
export const LUMEN_CONFIG_API = `${API_BASE_URL}/api/admin/lumen-config`;
export const LUMEN_CONFIG_SYNC_API = `${API_BASE_URL}/api/admin/lumen-config/sync-github`;
export const LUMEN_SERVER_API = `${API_BASE_URL}/api/admin/lumen-server/setting`;
export const GOOGLE_WEB_CLIENT_ID_PATTERN = /^[\w-]+\.apps\.googleusercontent\.com$/i;
// 风控策略（RC-06 / RC-40 / RC-41）：账户风险聚合与安全会话。
export const ACCOUNT_RISK_API = `${API_BASE_URL}/api/admin/account-risk/setting`;
export const SECURITY_SESSION_API = `${API_BASE_URL}/api/admin/security-session/setting`;
export const REGION_POLICY_API = `${API_BASE_URL}/api/admin/region-policy/setting`;

export function getAuthHeaders(): Record<string, string> {
  return {};
}

/**
 * 包装 fetch，自动携带 credentials: 'include' 以发送 cookie 认证。
 * env-manager 所有 API 调用都应使用此函数而非原始 fetch。
 */
export function authFetch(url: string, init?: RequestInit): Promise<Response> {
  // 敏感写端点（/api/admin/envs 的 POST/DELETE、reveal-key、rotate-aes-key、end-sessions）
  // 现在都要求安全会话（RC-32/RC-41）。这里统一附带，避免每个分区各传一遍、
  // 漏传就在保存时得到看不懂的 403。没有有效会话时不带，后端照常拒绝。
  const securityToken = getSecuritySessionToken();
  const headers = new Headers(init?.headers || {});
  if (securityToken) headers.set('x-verification-token', securityToken);
  return fetch(url, { ...init, headers, credentials: 'include' });
}

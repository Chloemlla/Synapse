export type RuntimeConfigSectionKey = 'ipqs' | 'linuxdo' | 'googleAuth' | 'deeplx' | 'nexai' | 'adminSecurity';

export interface IpqsSettingResponse {
  config: {
    enabled: boolean;
    scamalyticsUser?: string;
    strictness: number;
    allowPublicAccessPoints: boolean;
    lighterPenalties: boolean;
    timeoutMs: number;
    monthlyQuotaPerKey: number;
    challengeFraudScore: number;
    tokenTtlMinutes: number;
    failOpen: boolean;
    apiKeyCount: number;
    apiKeysMasked: string[];
  };
  updatedAt?: string;
}

export interface LinuxDoSettingResponse {
  config: {
    clientId: string;
    clientSecret: string;
    discoveryUrl: string;
    scopes: string;
    authorizationEndpoint: string;
    tokenEndpoint: string;
    userEndpoint: string;
    forumBaseUrl: string;
    callbackUrl: string;
    frontendCallbackUrl: string;
  };
  updatedAt?: string;
}

export interface GoogleAuthSettingResponse {
  config: {
    clientId: string;
  };
  updatedAt?: string;
}

export interface DeepLXSettingResponse {
  config: {
    baseUrl: string;
    apiKey: string;
    requestUrl: string;
  };
  updatedAt?: string;
}

export interface NexaiSettingResponse {
  config: {
    jwtSecret: string;
    jwtExpiresIn: string;
    refreshExpiresIn: string;
    google: {
      clientId: string;
    };
    github: {
      clientId: string;
      clientSecret: string;
    };
    frontendUrl: string;
  };
  updatedAt?: string;
}

export interface AdminSecuritySettingResponse {
  config: {
    operationPassword: string;
    serverStatusPassword: string;
    publicShortUrlEnabled: boolean;
    publicShortUrlPassword: string;
  };
  updatedAt?: string;
}

export function parseApiKeys(input: string): string[] {
  return Array.from(
    new Set(
      input
        .split(/[\r\n,]+/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  );
}

export function buildDeepLXRequestUrl(baseUrl: string, apiKey?: string): string {
  const normalizedBaseUrl = (baseUrl || 'https://api.deeplx.org').trim().replace(/\/+$/, '');
  const keySegment = (apiKey || '<api-key>').trim() || '<api-key>';
  return `${normalizedBaseUrl}/${keySegment}/translate`;
}

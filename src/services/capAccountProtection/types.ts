export type CapAccountEvent =
  | "login"
  | "signup"
  | "password_reset"
  | "magic_link_request"
  | "otp_request"
  | "password_change"
  | "email_change"
  | "phone_change"
  | "mfa_change"
  | "recovery"
  | "oauth_link";

export type CapAccountMethod =
  | "password"
  | "passkey"
  | "oauth"
  | "sso"
  | "magic_link"
  | "email_otp"
  | "sms_otp";

export type CapAccountFactor =
  | "passkey"
  | "security_key"
  | "totp"
  | "push"
  | "sms"
  | "email"
  | "recovery_codes";

export type CapReportReason =
  | "unknown_account"
  | "bad_password"
  | "locked"
  | "mfa_failed"
  | "other";

export type CapAccountVerdict = "allow" | "challenge" | "deny";

export interface CapAccountPayload {
  event: CapAccountEvent;
  identifier: string;
  id?: string;
  method?: CapAccountMethod;
  provider?: string;
  phone?: string;
  lastActive?: string | number;
  createdAt?: string | number;
  factors?: CapAccountFactor[];
  device?: string;
  fingerprint?: string;
  device_tokens?: Record<string, string>;
}

export interface CapStepupInfo {
  id: string;
  channel: "email" | "sms";
  code?: string;
  link?: string;
  from?: string;
  expiresAt?: string | number;
}

export interface CapAccountVerdictResult {
  verdict?: CapAccountVerdict;
  proven?: boolean;
  suggest?: string;
  stepup?: CapStepupInfo;
  stepupError?: string;
  retryAfter?: number;
  error?: string;
}

export interface CapSiteverifyAccountResult {
  success: boolean;
  account?: CapAccountVerdictResult;
  error?: string;
}

export interface CapStepupResponse {
  stepup?: CapStepupInfo;
  stepupError?: string;
  retryAfter?: number;
  error?: string;
}

export interface CapStepupVerifyResult {
  success: boolean;
  error?: string;
  attemptsLeft?: number;
}

export interface ResolvedCapAccountConfig {
  enabled: boolean;
  siteKey: string | null;
  secretKey: string | null;
  apiEndpoint: string;
  panelSecret: string | null;
}

import axios from "axios";
import logger from "../../utils/logger";
import type { User } from "../../utils/userStorageTypes";
import { RuntimeConfigService } from "../runtimeConfig/runtimeConfigService";
import { getCapConfig } from "../turnstile/cap";
import { isValidCapSiteKey, sanitizeCapEndpoint } from "../turnstile/capEndpoint";
import { CAP_VERIFY_TIMEOUT_MS } from "../turnstile/constants";
import { assessClientRisk, recordVerificationOutcome } from "../turnstile/risk";
import { generateUniqueTraceId, persistTurnstileTrace } from "../turnstile/trace";
import { validateToken } from "../turnstile/validators";
import type {
  CapAccountEvent,
  CapAccountFactor,
  CapAccountMethod,
  CapAccountPayload,
  CapAccountVerdictResult,
  CapReportReason,
  CapSiteverifyAccountResult,
  CapStepupResponse,
  CapStepupVerifyResult,
  ResolvedCapAccountConfig,
} from "./types";

const CAP_ACCOUNT_REPORT_TIMEOUT_MS = CAP_VERIFY_TIMEOUT_MS;

function normalizeSiteKey(value: string | null | undefined): string | null {
  return isValidCapSiteKey(value) ? value.trim() : null;
}

/**
 * 解析 Cap 账号保护运行时配置。
 * 优先级：RuntimeConfigService（CAP_ACCOUNT_PROTECTION） → 既有 cap_settings / 环境变量回落。
 * 禁止在源码中硬编码 siteKey 或 secretKey。
 */
export async function resolveCapAccountRuntimeConfig(): Promise<ResolvedCapAccountConfig> {
  const [rc, legacy] = await Promise.all([
    RuntimeConfigService.getCapAccountProtectionConfig(),
    getCapConfig(),
  ]);

  const effectiveSiteKey = normalizeSiteKey(rc.siteKey) || normalizeSiteKey(legacy.siteKey);
  const effectiveSecretKey = rc.secretKey?.trim() || legacy.secretKey?.trim() || null;
  const effectiveEndpoint = sanitizeCapEndpoint(rc.apiEndpoint || legacy.apiEndpoint);
  const effectivePanelSecret = rc.panelSecret?.trim() || null;

  return {
    enabled: rc.enabled && Boolean(effectiveSiteKey) && Boolean(effectiveSecretKey),
    siteKey: effectiveSiteKey,
    secretKey: effectiveSecretKey,
    apiEndpoint: effectiveEndpoint,
    panelSecret: effectivePanelSecret,
  };
}

/** 从用户记录提取 Cap 支持的已登记验证因素，仅使用规范枚举值。 */
export function extractUserCapFactors(user: User): CapAccountFactor[] {
  const factors: CapAccountFactor[] = [];
  if (user.passkeyEnabled || (Array.isArray(user.passkeyCredentials) && user.passkeyCredentials.length > 0)) {
    factors.push("passkey");
  }
  if (user.totpEnabled) {
    factors.push("totp");
  }
  if (Array.isArray(user.backupCodes) && user.backupCodes.length > 0) {
    factors.push("recovery_codes");
  }
  if (typeof user.email === "string" && user.email.trim().length > 0) {
    factors.push("email");
  }
  return factors;
}

/**
 * 构建发送给 Cap siteverify 的 `account` 对象。
 * 当账号不存在（`user === null`）时只保留 event/identifier/method/provider/phone，不泄露或伪造账号字段；
 * 绝不发送密码，也不把分析/日志指纹填入 `device`。
 */
export function buildUserCapAccountPayload(
  user: User | null,
  params: {
    event: CapAccountEvent;
    identifier: string;
    method?: CapAccountMethod;
    provider?: string;
    phone?: string;
    device?: string;
    fingerprint?: string;
    device_tokens?: Record<string, string>;
  },
): CapAccountPayload {
  const payload: CapAccountPayload = {
    event: params.event,
    identifier: params.identifier,
  };
  if (params.method) payload.method = params.method;
  if (params.provider) payload.provider = params.provider;
  if (params.phone) payload.phone = params.phone;
  if (params.device) payload.device = params.device;
  if (params.fingerprint) payload.fingerprint = params.fingerprint;
  if (params.device_tokens && Object.keys(params.device_tokens).length > 0) {
    payload.device_tokens = params.device_tokens;
  }

  if (user) {
    payload.id = user.id;
    if (user.lastLoginAt) payload.lastActive = user.lastLoginAt;
    if (user.createdAt) payload.createdAt = user.createdAt;
    const factors = extractUserCapFactors(user);
    if (factors.length > 0) {
      payload.factors = factors;
    }
  }

  return payload;
}

/**
 * 调用 Cap `/siteverify` 并附带 `account` 与 `remoteip`。
 * fail-closed：网络异常、配置缺失或无效 token 均返回 `{ success: false }` 并落 trace。
 */
export async function verifyCapTokenWithAccount(
  token: string,
  options: { remoteIp?: string; account?: CapAccountPayload } = {},
): Promise<CapSiteverifyAccountResult> {
  const traceId = generateUniqueTraceId();
  const remoteIp = options.remoteIp || "unknown";

  const fail = async (reason: string, errorCode: string, errorMessage: string): Promise<CapSiteverifyAccountResult> => {
    const riskAssessment = assessClientRisk(remoteIp, undefined, undefined);
    await persistTurnstileTrace({
      traceId,
      time: new Date(),
      ip: remoteIp,
      ua: undefined,
      success: false,
      reason,
      errorCode,
      errorMessage,
      fingerprint: undefined,
      riskLevel: riskAssessment.riskLevel,
      riskScore: riskAssessment.riskScore,
      riskReasons: riskAssessment.riskReasons,
      verificationMethod: "trycap",
    });
    return { success: false, error: errorMessage };
  };

  try {
    const validatedToken = validateToken(token);
    if (!validatedToken) {
      return await fail("invalid_input", "INVALID_INPUT", "输入参数无效");
    }

    const cfg = await resolveCapAccountRuntimeConfig();
    if (!cfg.siteKey || !cfg.secretKey) {
      logger.warn("[CapAccount] 密钥未配置或格式非法，拒绝验证请求", { traceId, hasSiteKey: !!cfg.siteKey });
      return await fail("service_unavailable", "SERVICE_UNAVAILABLE", "trycap 服务未配置");
    }

    const body: Record<string, unknown> = {
      secret: cfg.secretKey,
      response: validatedToken,
    };
    if (options.remoteIp && options.remoteIp !== "unknown") {
      body.remoteip = options.remoteIp;
    }
    if (options.account) {
      body.account = options.account;
    }

    const response = await axios.post<CapSiteverifyAccountResult>(
      `${cfg.apiEndpoint}/${encodeURIComponent(cfg.siteKey)}/siteverify`,
      body,
      { headers: { "Content-Type": "application/json" }, timeout: CAP_VERIFY_TIMEOUT_MS },
    );

    const now = new Date();
    const data = response.data;
    if (!data?.success) {
      recordVerificationOutcome(remoteIp, undefined, false, now);
      logger.warn("[CapAccount] siteverify 验证失败", {
        error: data?.error,
        remoteIp,
        traceId,
        event: options.account?.event,
      });
      await persistTurnstileTrace({
        traceId,
        time: now,
        ip: remoteIp,
        ua: undefined,
        success: false,
        reason: "verification_failed",
        errorCode: "VERIFICATION_FAILED",
        errorMessage: `trycap 验证失败: ${data?.error || "未知错误"}`,
        fingerprint: undefined,
        riskLevel: assessClientRisk(remoteIp, undefined, undefined).riskLevel,
        riskScore: assessClientRisk(remoteIp, undefined, undefined).riskScore,
        riskReasons: assessClientRisk(remoteIp, undefined, undefined).riskReasons,
        verificationMethod: "trycap",
      });
      return { success: false, account: data?.account, error: data?.error || "verification_failed" };
    }

    recordVerificationOutcome(remoteIp, undefined, true, now);
    const riskAssessment = assessClientRisk(remoteIp, undefined, undefined);
    await persistTurnstileTrace({
      traceId,
      time: now,
      ip: remoteIp,
      ua: undefined,
      success: true,
      reason: "verification_success",
      errorCode: null,
      errorMessage: null,
      fingerprint: undefined,
      riskLevel: riskAssessment.riskLevel,
      riskScore: riskAssessment.riskScore,
      riskReasons: riskAssessment.riskReasons,
      verificationMethod: "trycap",
    });

    if (data.account?.error) {
      logger.warn("[CapAccount] siteverify 返回 account.error", {
        accountError: data.account.error,
        event: options.account?.event,
        traceId,
      });
    }

    return { success: true, account: data.account };
  } catch (error) {
    recordVerificationOutcome(remoteIp, undefined, false, new Date());
    logger.error("[CapAccount] siteverify 请求失败", {
      error: error instanceof Error ? error.message : String(error),
      remoteIp,
      traceId,
      event: options.account?.event,
    });
    return await fail("network_error", "NETWORK_ERROR", error instanceof Error ? error.message : "网络请求失败");
  }
}

/**
 * 上报账号尝试结果至 Cap `/{siteKey}/report`。
 * 所有尝试（成功、失败、未知账号）均应在 siteverify 后 15 分钟内上报。
 */
export async function reportCapAccountAttempt(params: {
  response: string;
  status: "succeeded" | "failed";
  reason?: CapReportReason;
  amr?: string[];
  factor?: CapAccountFactor;
}): Promise<CapAccountVerdictResult | null> {
  if (!params.response) return null;
  try {
    const cfg = await resolveCapAccountRuntimeConfig();
    if (!cfg.enabled || !cfg.siteKey || !cfg.secretKey) return null;

    const body: Record<string, unknown> = {
      secret: cfg.secretKey,
      response: params.response,
      status: params.status,
    };
    if (params.status === "failed" && params.reason) {
      body.reason = params.reason;
    }
    if (Array.isArray(params.amr) && params.amr.length > 0) {
      body.amr = params.amr;
    }
    if (params.factor) {
      body.factor = params.factor;
    }

    const res = await axios.post<{ account?: CapAccountVerdictResult }>(
      `${cfg.apiEndpoint}/${encodeURIComponent(cfg.siteKey)}/report`,
      body,
      { headers: { "Content-Type": "application/json" }, timeout: CAP_ACCOUNT_REPORT_TIMEOUT_MS },
    );

    return res.data?.account ?? null;
  } catch (error) {
    logger.warn("[CapAccount] report 请求失败", {
      status: params.status,
      reason: params.reason,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/** 请求 Cap 生成 step-up 验证码/链接（重发或 siteverify/report 未直接下发 stepup 时调用）。 */
export async function requestCapStepup(params: {
  response?: string;
  account?: CapAccountPayload;
  channel?: "email" | "sms";
  phone?: string;
}): Promise<CapStepupResponse | null> {
  try {
    const cfg = await resolveCapAccountRuntimeConfig();
    if (!cfg.enabled || !cfg.siteKey || !cfg.secretKey) return null;

    const body: Record<string, unknown> = {
      secret: cfg.secretKey,
    };
    if (params.response) body.response = params.response;
    if (params.account) body.account = params.account;
    if (params.channel) body.channel = params.channel;
    if (params.phone) body.phone = params.phone;

    const res = await axios.post<CapStepupResponse>(
      `${cfg.apiEndpoint}/${encodeURIComponent(cfg.siteKey)}/stepup`,
      body,
      { headers: { "Content-Type": "application/json" }, timeout: CAP_ACCOUNT_REPORT_TIMEOUT_MS },
    );
    return res.data ?? null;
  } catch (error) {
    const data = axios.isAxiosError(error) ? (error.response?.data as CapStepupResponse | undefined) : undefined;
    if (data?.stepupError || data?.error) {
      return data;
    }
    logger.warn("[CapAccount] stepup 请求失败", {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/** 校验用户输入的 Cap step-up 验证码或点击的邮件验证链接。 */
export async function verifyCapStepup(params: {
  id?: string;
  code?: string;
  link?: string;
  account?: { id: string };
}): Promise<CapStepupVerifyResult> {
  try {
    const cfg = await resolveCapAccountRuntimeConfig();
    if (!cfg.siteKey || !cfg.secretKey) {
      return { success: false, error: "service_unavailable" };
    }

    const body: Record<string, unknown> = { secret: cfg.secretKey };
    if (params.id) body.id = params.id;
    if (params.code) body.code = params.code;
    if (params.link) body.link = params.link;
    if (params.account) body.account = params.account;

    const res = await axios.post<CapStepupVerifyResult>(
      `${cfg.apiEndpoint}/${encodeURIComponent(cfg.siteKey)}/stepup/verify`,
      body,
      { headers: { "Content-Type": "application/json" }, timeout: CAP_ACCOUNT_REPORT_TIMEOUT_MS },
    );
    return res.data ?? { success: false, error: "invalid_response" };
  } catch (error) {
    const data = axios.isAxiosError(error) ? (error.response?.data as CapStepupVerifyResult | undefined) : undefined;
    if (data && typeof data.success === "boolean") {
      return data;
    }
    logger.warn("[CapAccount] stepup/verify 请求失败", {
      error: error instanceof Error ? error.message : String(error),
    });
    return { success: false, error: "network_error" };
  }
}

/** 在用户通过应用自身二次验证（TOTP / Passkey / 恢复码）后通知 Cap 信任当前会话与网络。 */
export async function trustCapAccountSession(params: {
  response: string;
  factor: CapAccountFactor;
}): Promise<boolean> {
  if (!params.response) return false;
  try {
    const cfg = await resolveCapAccountRuntimeConfig();
    if (!cfg.enabled || !cfg.siteKey || !cfg.secretKey) return false;

    await axios.post(
      `${cfg.apiEndpoint}/${encodeURIComponent(cfg.siteKey)}/trust`,
      {
        secret: cfg.secretKey,
        response: params.response,
        factor: params.factor,
      },
      { headers: { "Content-Type": "application/json" }, timeout: CAP_ACCOUNT_REPORT_TIMEOUT_MS },
    );
    return true;
  } catch (error) {
    logger.warn("[CapAccount] trust 请求失败", {
      factor: params.factor,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

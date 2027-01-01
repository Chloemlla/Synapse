import type { Request } from "express";
import { getClientIP } from "../../utils/ipUtils";
import type { User } from "../../utils/userStorageTypes";
import { readCaptchaChallenge } from "../turnstile/challenge";
import {
  buildUserCapAccountPayload,
  resolveCapAccountRuntimeConfig,
  verifyCapTokenWithAccount,
} from "./capAccountClient";
import {
  createPendingCapStepupSession,
  maskEmailAddress,
  sendCapStepupEmail,
} from "./capStepupSessionStore";

export type CapSensitiveEvent =
  | "password_change"
  | "email_change"
  | "phone_change"
  | "mfa_change"
  | "recovery"
  | "oauth_link";

export interface CapSensitiveGuardResult {
  allowed: boolean;
  /** 仅当 Cap 返回 `verdict: "allow"` 且 `proven: true` 时为 true；普通 allow 不算证明。 */
  proven: boolean;
  status?: number;
  body?: Record<string, unknown>;
}

/**
 * 敏感账号变更的 Cap 保护守卫（改密、改邮箱、改手机、MFA 变更、账号找回、绑定第三方账号）。
 *
 * 约定：
 * - 只有 `account.proven === true` 才能跳过应用自身的邮件/短信验证码；
 * - 命中 `challenge` 且已带 `account.stepup` 时，Cap 已生成验证码，不再调 `/report`；
 *   对于 `email_change`，验证码始终发往旧邮箱（`user.email`）。
 */
export async function evaluateCapSensitiveChange(params: {
  req: Request;
  user: User;
  event: CapSensitiveEvent;
  identifier?: string;
}): Promise<CapSensitiveGuardResult> {
  const { token, provider } = readCaptchaChallenge(params.req.body);
  if (provider !== "trycap" || !token) {
    return { allowed: true, proven: false };
  }

  const cfg = await resolveCapAccountRuntimeConfig();
  if (!cfg.enabled) {
    return { allowed: true, proven: false };
  }

  const ip = getClientIP(params.req);
  const identifier = params.identifier || params.user.email || params.user.username;
  const verifyRes = await verifyCapTokenWithAccount(token, {
    remoteIp: ip,
    account: buildUserCapAccountPayload(params.user, {
      event: params.event,
      identifier,
      method: "password",
    }),
  });

  if (!verifyRes.success) {
    return {
      allowed: false,
      proven: false,
      status: 400,
      body: { error: "人机验证失败，请重试" },
    };
  }

  const account = verifyRes.account;
  if (account?.verdict === "deny") {
    return {
      allowed: false,
      proven: false,
      status: 403,
      body: { error: "安全校验未通过，请稍后重试", code: "CAP_ACTION_DENIED" },
    };
  }

  if (account?.verdict === "challenge") {
    if (account.stepup && account.stepup.channel === "email" && params.user.email) {
      const pending = await createPendingCapStepupSession({
        userId: params.user.id,
        username: params.user.username,
        // email_change 时必须发往旧邮箱（user.email），绝不能发往用户提交的新邮箱。
        email: params.user.email,
        identifier,
        stepupId: account.stepup.id,
        channel: account.stepup.channel,
        capToken: token,
        siteverifyAt: Date.now(),
        from: account.stepup.from,
        ip,
        userAgent: String(params.req.headers["user-agent"] || "unknown"),
      });
      await sendCapStepupEmail({
        to: params.user.email,
        username: params.user.username,
        code: account.stepup.code,
        link: account.stepup.link,
        from: account.stepup.from,
      });
      return {
        allowed: false,
        proven: false,
        status: 200,
        body: {
          requiresCapStepup: true,
          pendingToken: pending.pendingToken,
          channel: "email",
          from: account.stepup.from || "",
          maskedEmail: maskEmailAddress(params.user.email),
        },
      };
    }

    if (account.stepupError) {
      return {
        allowed: false,
        proven: false,
        status: 429,
        body: {
          requiresCapStepup: true,
          stepupError: account.stepupError,
          retryAfter: account.retryAfter,
          error: account.retryAfter
            ? `请使用已收到的验证码，或等待 ${account.retryAfter} 秒后重试`
            : "请使用已收到的验证码或稍后重试",
        },
      };
    }

    // 没有下发可用 stepup 时，不放宽任何现有校验（继续要求 Synapse 自己的验证码/安全会话）。
    return { allowed: true, proven: false };
  }

  return {
    allowed: true,
    proven: account?.verdict === "allow" && account?.proven === true,
  };
}

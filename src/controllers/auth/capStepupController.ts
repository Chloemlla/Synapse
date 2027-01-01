import type { Request, Response } from "express";
import { getAuthSessionMetadata, issueTrackedLoginToken } from "../../services/auth/authSessionService";
import {
  buildUserCapAccountPayload,
  requestCapStepup,
  verifyCapStepup,
} from "../../services/capAccountProtection/capAccountClient";
import {
  CAP_STEPUP_TTL_MS,
  consumePendingCapStepupSession,
  getPendingCapStepupSession,
  sendCapStepupEmail,
  updatePendingCapStepupSession,
} from "../../services/capAccountProtection/capStepupSessionStore";
import { scheduleLoginRiskSignals } from "../../services/risk/accountRiskService";
import { setAuthSessionCookie } from "../../utils/authCookie";
import { getClientIP } from "../../utils/ipUtils";
import logger from "../../utils/logger";
import { UserStorage } from "../../utils/userStorage";

const OTHER_BROWSER_MESSAGE = "请在发起登录的原始浏览器标签页中输入邮件里的验证码";

/**
 * 校验 Cap 邮件/链接 step-up 并完成登录。
 */
export async function verifyCapStepupLogin(req: Request, res: Response) {
  try {
    const pendingToken = typeof req.body?.pendingToken === "string" ? req.body.pendingToken.trim() : "";
    const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
    const link = typeof req.body?.link === "string" ? req.body.link.trim() : "";

    if (!code && !link) {
      return res.status(400).json({ error: "请提供验证码或验证链接", code: "CAP_STEPUP_MISSING_PROOF" });
    }

    // 在没有 pending 会话的浏览器打开邮件链接：调用 Cap 告知并提示回到原标签页输入验证码。
    if (link && !pendingToken) {
      const verifyResult = await verifyCapStepup({ link });
      if (verifyResult.error === "other_browser" || !verifyResult.success) {
        return res.status(400).json({
          success: false,
          code: "CAP_STEPUP_OTHER_BROWSER",
          error: OTHER_BROWSER_MESSAGE,
        });
      }
    }

    if (!pendingToken) {
      return res.status(400).json({
        success: false,
        code: "CAP_STEPUP_SESSION_MISSING",
        error: "验证会话已失效，请重新登录",
      });
    }

    const session = await getPendingCapStepupSession(pendingToken);
    if (!session) {
      return res.status(400).json({
        success: false,
        code: "CAP_STEPUP_SESSION_EXPIRED",
        error: "验证会话已过期，请重新登录",
      });
    }

    const verifyResult = code
      ? await verifyCapStepup({
          id: session.stepupId,
          code,
          account: { id: session.userId },
        })
      : await verifyCapStepup({
          id: session.stepupId,
          link,
        });

    if (!verifyResult.success) {
      if (verifyResult.error === "wrong_code") {
        return res.status(400).json({
          success: false,
          code: "CAP_STEPUP_WRONG_CODE",
          error: "验证码不正确",
          attemptsLeft: verifyResult.attemptsLeft,
        });
      }
      if (verifyResult.error === "other_browser") {
        return res.status(400).json({
          success: false,
          code: "CAP_STEPUP_OTHER_BROWSER",
          error: OTHER_BROWSER_MESSAGE,
        });
      }
      return res.status(400).json({
        success: false,
        code: "CAP_STEPUP_FAILED",
        error: "验证失败或已过期，请重新发送验证码或重新登录",
      });
    }

    const consumed = await consumePendingCapStepupSession(pendingToken);
    if (!consumed) {
      return res.status(400).json({
        success: false,
        code: "CAP_STEPUP_SESSION_EXPIRED",
        error: "验证会话已被使用或已过期，请重新登录",
      });
    }

    const user = await UserStorage.getUserById(consumed.userId);
    if (!user) {
      return res.status(401).json({ error: "用户名/邮箱或密码错误", code: "INVALID_CREDENTIALS" });
    }
    if ((user as any).accountStatus === "suspended") {
      return res.status(403).json({
        error: "账户已被封停",
        code: "ACCOUNT_SUSPENDED",
        supportEmail: "support@chloemlla.com",
      });
    }

    const ip = getClientIP(req);
    const token = await issueTrackedLoginToken(user, getAuthSessionMetadata(req, { ipAddress: ip }));
    scheduleLoginRiskSignals(user.id, ip);

    UserStorage.updateUser(user.id, {
      lastLoginIp: ip,
      lastLoginAt: new Date().toISOString(),
    } as any).catch((e) => {
      logger.warn("[CapStepup] 更新 lastLoginIp 失败", e);
    });

    const { id, username, email, role, isTranslationEnabled, translationAccessUntil, accountStatus } = user as any;
    setAuthSessionCookie(req, res, token);
    return res.json({
      user: { id, username, email, role, isTranslationEnabled, translationAccessUntil, accountStatus },
      token,
      authMode: "cookie+bearer",
    });
  } catch (error) {
    logger.error("[CapStepup] 校验异常", { error: error instanceof Error ? error.message : String(error) });
    return res.status(500).json({ error: "安全验证失败，请稍后重试" });
  }
}

/**
 * 重新发送 Cap step-up 验证码。
 * 距离 siteverify 15 分钟内传 response token；超过后改传 account。
 */
export async function resendCapStepupCode(req: Request, res: Response) {
  try {
    const pendingToken = typeof req.body?.pendingToken === "string" ? req.body.pendingToken.trim() : "";
    if (!pendingToken) {
      return res.status(400).json({ error: "验证会话缺失", code: "CAP_STEPUP_SESSION_MISSING" });
    }

    const session = await getPendingCapStepupSession(pendingToken);
    if (!session) {
      return res.status(400).json({ error: "验证会话已过期，请重新登录", code: "CAP_STEPUP_SESSION_EXPIRED" });
    }

    const withinWindow = Boolean(session.capToken) && Date.now() - session.siteverifyAt < CAP_STEPUP_TTL_MS;
    const user = await UserStorage.getUserById(session.userId);
    const requested = await requestCapStepup(
      withinWindow
        ? { response: session.capToken, channel: "email" }
        : {
            account: buildUserCapAccountPayload(user, {
              event: "login",
              identifier: session.identifier,
              method: "password",
            }),
            channel: "email",
          },
    );

    if (!requested || requested.stepupError || !requested.stepup) {
      const retryAfter = requested?.retryAfter;
      return res.status(429).json({
        success: false,
        stepupError: requested?.stepupError || "rate_limited",
        retryAfter,
        error: retryAfter
          ? `发送过于频繁，请使用现有验证码或等待 ${retryAfter} 秒后重试`
          : "暂时无法重发验证码，请稍后重试",
      });
    }

    await updatePendingCapStepupSession(pendingToken, {
      stepupId: requested.stepup.id,
      from: requested.stepup.from ?? session.from,
      channel: requested.stepup.channel,
    });

    await sendCapStepupEmail({
      to: session.email,
      username: session.username,
      code: requested.stepup.code,
      link: requested.stepup.link,
      from: requested.stepup.from ?? session.from,
    });

    return res.json({
      success: true,
      message: "新的验证码已发送至您的邮箱",
    });
  } catch (error) {
    logger.error("[CapStepup] 重发验证码异常", { error: error instanceof Error ? error.message : String(error) });
    return res.status(500).json({ error: "重发验证码失败，请稍后重试" });
  }
}

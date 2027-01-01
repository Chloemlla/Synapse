import type { Request, Response } from "express";
import jwt from "jsonwebtoken";
import { config } from "../../config/config";
import { sendEmail } from "../../services/email/emailSender";
import { TOTPService } from "../../services/auth/totpService";
import { verifyAndConsumeTotpCode } from "../../services/auth/totpVerificationService";
import {
  generateBackupCodeUsedEmailHtml,
  generateLoginIpChangedEmailHtml,
  generateTOTPDisabledEmailHtml,
  generateTOTPEnabledEmailHtml,
} from "../../templates/emailTemplates";
import { getAuthSessionMetadata, issueTrackedLoginToken } from "../../services/auth/authSessionService";
import { scheduleLoginRiskSignals } from "../../services/risk/accountRiskService";
import {
  TWO_FACTOR_ATTEMPT_POLICY,
  checkVerificationAttempts,
  recordVerificationAttempt,
} from "../../services/auth/verificationAttemptGuard";
import {
  reportCapAccountAttempt,
  trustCapAccountSession,
} from "../../services/capAccountProtection/capAccountClient";
import {
  consumePendingCap2FAToken,
  peekPendingCap2FAToken,
} from "../../services/capAccountProtection/capStepupSessionStore";
import { evaluateCapSensitiveChange } from "../../services/capAccountProtection/capSensitiveActionGuard";
import { setAuthSessionCookie } from "../../utils/authCookie";
import { getClientIP } from "../../utils/ipUtils";
import logger from "../../utils/logger";
import {
  SECURITY_SESSION_BINDING_CHANGED_CODE,
  assertSecuritySessionBinding,
  hasValidSecuritySession,
} from "../../utils/securitySession";
import { UserStorage } from "../../utils/userStorage";

// TOTP验证尝试次数限制：参数与锁定时长收在 services/verificationAttemptGuard.ts，
// 与建立安全会话的步骤验证（routes/admin/profile.ts）共用同一份额度。
const TOTP_LOCKOUT_DURATION = TWO_FACTOR_ATTEMPT_POLICY.lockoutMs; // 15分钟

export class TOTPController {
  private static validatePendingToken(rawPendingToken: unknown, userId: string): { valid: true } | { valid: false; status: number; error: string } {
    if (typeof rawPendingToken !== "string" || rawPendingToken.trim().length === 0) {
      return { valid: false, status: 401, error: "缺少二次验证临时令牌" };
    }

    try {
      const decoded = jwt.verify(rawPendingToken, config.jwtSecret, { algorithms: ["HS256"] }) as any;
      if (decoded?.purpose !== "2fa_pending") {
        return { valid: false, status: 401, error: "二次验证临时令牌无效" };
      }
      if ((decoded.userId || decoded.sub) !== userId) {
        return { valid: false, status: 403, error: "二次验证用户不匹配" };
      }
      return { valid: true };
    } catch (_error) {
      return { valid: false, status: 401, error: "二次验证临时令牌无效或已过期" };
    }
  }

  /**
   * 检查TOTP验证尝试次数（锁定状态跨实例共享，见 services/verificationAttemptGuard.ts）。
   */
  private static checkTOTPAttempts(userId: string) {
    return checkVerificationAttempts(userId);
  }

  /**
   * 记录TOTP验证尝试（成功后清零，失败累加，达到上限写入锁定截止时间）。
   */
  private static recordTOTPAttempt(userId: string, success: boolean): Promise<void> {
    return recordVerificationAttempt(userId, success);
  }

  /**
   * 生成TOTP设置信息
   */
  public static async generateSetup(req: Request, res: Response) {
    try {
      const jwtUser = (req as any).user;
      if (!jwtUser) {
        return res.status(401).json({ error: "未授权访问" });
      }

      const userId = jwtUser.id;

      // 从数据库获取完整的用户信息，包括TOTP相关字段
      const user = await UserStorage.getUserById(userId);
      if (!user) {
        return res.status(404).json({ error: "用户不存在" });
      }

      // 如果已经启用了TOTP，返回错误
      if (user.totpEnabled) {
        return res.status(400).json({ error: "TOTP已经启用" });
      }

      // 生成新的TOTP密钥
      const secret = TOTPService.generateSecret(user.username);

      // 生成otpauth URL和QR码
      const otpauthUrl = TOTPService.generateOTPAuthURL(secret, user.username);
      const qrCodeDataUrl = await TOTPService.generateQRCodeDataURL(secret, user.username);

      // 生成备用恢复码
      const backupCodes = TOTPService.generateBackupCodes();

      // G2-14: 临时保存密钥到用户数据中（还未启用），恢复码落库存哈希。
      await TOTPController.updateUserTOTP(userId, secret, false, backupCodes);

      // 验证保存是否成功
      const updatedUser = await UserStorage.getUserSecretsById(userId);
      logger.info("TOTP设置生成成功:", {
        userId,
        username: user.username,
        secretSaved: !!updatedUser?.totpSecret,
        secretLength: updatedUser?.totpSecret ? updatedUser.totpSecret.length : 0,
        backupCodesSaved: !!(updatedUser?.backupCodes && updatedUser.backupCodes.length > 0),
        backupCodesCount: updatedUser?.backupCodes ? updatedUser.backupCodes.length : 0,
      });

      res.json({
        secret,
        otpauthUrl,
        qrCodeDataUrl,
        backupCodes,
        message: "请使用认证器应用扫描QR码，然后输入6位验证码完成设置",
      });
    } catch (error) {
      logger.error("生成TOTP设置失败:", error);
      res.status(500).json({ error: "生成TOTP设置失败" });
    }
  }

  /**
   * 验证并启用TOTP
   */
  public static async verifyAndEnable(req: Request, res: Response) {
    let currentUser: any = null;
    try {
      const jwtUser = (req as any).user;
      if (!jwtUser) {
        return res.status(401).json({ error: "未授权访问" });
      }

      const userId = jwtUser.id;
      const { token } = req.body;

      if (!token) {
        logger.warn("verifyAndEnable: 未提供验证码", { userId });
        return res.status(400).json({ error: "请提供验证码" });
      }

      // 从数据库获取完整的用户信息，包括TOTP相关字段（G2-22：走专用 secrets 投影）
      currentUser = await UserStorage.getUserSecretsById(userId);
      if (!currentUser) {
        logger.warn("verifyAndEnable: 用户不存在", { userId });
        return res.status(404).json({ error: "用户不存在" });
      }

      if (currentUser.totpEnabled) {
        logger.warn("verifyAndEnable: TOTP已经启用", { userId, username: currentUser.username });
        return res.status(400).json({ error: "TOTP已经启用" });
      }

      const capGuard = await evaluateCapSensitiveChange({
        req,
        user: currentUser,
        event: "mfa_change",
      });
      if (!capGuard.allowed) {
        return res.status(capGuard.status || 400).json(capGuard.body || { error: "安全校验未通过" });
      }

      // 详细调试用户TOTP状态
      logger.info("verifyAndEnable: 用户TOTP状态详情", {
        userId,
        username: currentUser.username,
        totpSecret: currentUser.totpSecret ? "***已设置***" : "未设置",
        totpSecretLength: currentUser.totpSecret ? currentUser.totpSecret.length : 0,
        totpSecretType: typeof currentUser.totpSecret,
        totpEnabled: currentUser.totpEnabled,
        hasBackupCodes: !!(currentUser.backupCodes && currentUser.backupCodes.length > 0),
        backupCodesCount: currentUser.backupCodes ? currentUser.backupCodes.length : 0,
        userKeys: Object.keys(currentUser),
      });

      if (!currentUser.totpSecret || currentUser.totpSecret.trim() === "") {
        logger.warn("verifyAndEnable: 未生成TOTP设置", {
          userId,
          username: currentUser.username,
          totpSecret: currentUser.totpSecret,
          totpSecretType: typeof currentUser.totpSecret,
          totpSecretLength: currentUser.totpSecret ? currentUser.totpSecret.length : 0,
        });
        return res.status(400).json({ error: "请先生成TOTP设置" });
      }

      // 检查TOTP验证尝试次数
      const attemptCheck = await TOTPController.checkTOTPAttempts(userId);
      if (!attemptCheck.allowed) {
        const remainingTime = Math.ceil((attemptCheck.lockedUntil! - Date.now()) / 1000 / 60);
        logger.warn("verifyAndEnable: 验证尝试次数过多", {
          userId,
          username: currentUser.username,
          lockedUntil: attemptCheck.lockedUntil,
        });
        return res.status(429).json({
          error: `验证尝试次数过多，请${remainingTime}分钟后再试`,
          lockedUntil: attemptCheck.lockedUntil,
        });
      }

      // 验证令牌（G2-13：带 counter 重放防护，原子消费）
      // 收口到 verifyAndConsumeTotpCode：旧写法在 counter 缺失时会**静默跳过**消费，
      // 等于同一枚码可重复使用；新实现改为 fail-closed 并把 reused 与 invalid 分开。
      const totpOutcome = await verifyAndConsumeTotpCode({
        userId,
        token,
        secret: currentUser.totpSecret,
        ipAddress: getClientIP(req),
        userAgent: req.headers["user-agent"] || "",
      });
      const isValid = totpOutcome.ok;
      if (totpOutcome.ok === false && totpOutcome.reason === "unavailable") {
        logger.error("verifyAndEnable: 重放防护不可用，拒绝验证", { userId });
        return res.status(503).json({
          error: "验证服务暂时不可用，请稍后重试",
          code: "TOTP_REPLAY_PROTECTION_UNAVAILABLE",
        });
      }
      if (totpOutcome.ok === false && totpOutcome.reason === "reused") {
        // 与 verifyToken 同口径：重放不计入猜错次数，前端提示等新码。
        return res.status(409).json({
          error: "该验证码已被使用，请等待验证器显示新的验证码",
          code: "TOTP_CODE_REUSED",
          retryAfterSeconds: 30,
        });
      }
      logger.info("verifyAndEnable: 验证TOTP令牌", {
        userId,
        username: currentUser.username,
        isValid,
        reason: totpOutcome.ok ? undefined : totpOutcome.reason,
      });

      // 记录验证尝试
      await TOTPController.recordTOTPAttempt(userId, isValid);

      if (!isValid) {
        const remainingAttempts = attemptCheck.remainingAttempts - 1;

        logger.warn("verifyAndEnable: 验证码错误", {
          userId,
          username: currentUser.username,
          remainingAttempts,
        });

        return res.status(400).json({
          error: "验证码错误",
          remainingAttempts,
          lockedUntil: remainingAttempts === 0 ? Date.now() + TOTP_LOCKOUT_DURATION : undefined,
        });
      }

      // 启用TOTP
      await TOTPController.updateUserTOTP(userId, currentUser.totpSecret, true, currentUser.backupCodes || []);

      logger.info("TOTP启用成功:", { userId, username: currentUser.username });

      // 发送邮件通知
      try {
        const time = new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" });
        const ip = getClientIP(req);
        const device = req.headers["user-agent"] || "unknown";
        const emailHtml = generateTOTPEnabledEmailHtml(currentUser.username, time, ip, device);
        sendEmail({
          to: currentUser.email,
          subject: "Synapse 两步验证 (TOTP) 已启用",
          html: emailHtml,
          logTag: "TOTP启用通知",
          // 安全通知邮件（由已认证操作触发，不可被匿名滥用），不占用也不受验证码发送配额限制。
          checkQuota: false,
        })
          .then((result) => {
            if (result.success) {
              logger.info(`[TOTP启用通知] 已发送通知邮件至 ${currentUser.email}`);
            } else {
              logger.warn(`[TOTP启用通知] 邮件发送失败: ${currentUser.email} - ${result.error}`);
            }
          })
          .catch((e) => {
            logger.warn(`[TOTP启用通知] 邮件发送异常: ${currentUser.email}`, e);
          });
      } catch (notifyErr) {
        logger.warn("[TOTP启用通知] 发送通知邮件失败:", notifyErr);
      }

      res.json({
        message: "TOTP设置成功",
        enabled: true,
      });
    } catch (error) {
      logger.error("验证并启用TOTP失败:", {
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
        userId: currentUser?.id,
        username: currentUser?.username,
      });
      res.status(500).json({ error: "验证并启用TOTP失败" });
    }
  }

  /**
   * 验证TOTP令牌（登录时使用）
   */
  public static async verifyToken(req: Request, res: Response) {
    try {
      const { userId, token, backupCode, pendingToken } = req.body;

      if (!userId || (!token && !backupCode)) {
        return res.status(400).json({ error: "请提供用户ID和验证码或恢复码" });
      }

      const pendingTokenCheck = TOTPController.validatePendingToken(pendingToken, userId);
      if (!pendingTokenCheck.valid) {
        return res.status(pendingTokenCheck.status).json({ error: pendingTokenCheck.error });
      }

      const user = await UserStorage.getUserSecretsById(userId);
      if (!user) {
        return res.status(404).json({ error: "用户不存在" });
      }

      if (user.token !== pendingToken || !user.tokenExpiresAt || Date.now() > user.tokenExpiresAt) {
        return res.status(401).json({ error: "二次验证临时令牌无效或已失效" });
      }

      if (!user.totpEnabled) {
        return res.status(400).json({ error: "用户未启用TOTP" });
      }

      // 检查二次验证失败次数（TOTP 令牌与备用恢复码共用同一额度：两条都是「凭据之外的第二个因素」，
      // 分开计数只会让攻击者在两条路径之间来回试探）
      const attemptCheck = await TOTPController.checkTOTPAttempts(userId);
      if (!attemptCheck.allowed) {
        const remainingTime = Math.ceil((attemptCheck.lockedUntil! - Date.now()) / 1000 / 60);
        return res.status(429).json({
          error: `验证尝试次数过多，请${remainingTime}分钟后再试`,
          lockedUntil: attemptCheck.lockedUntil,
        });
      }

      let isValid = false;

      if (token) {
        // 验证TOTP令牌（G2-13：带 counter 重放防护，原子消费）
        // 同 verifyAndEnable：重放与「验证码错误」必须分开，且重放不得被当成猜错次数累计，
        // 否则用户双击一次提交就会白扣一次试错额度。
        const totpOutcome = await verifyAndConsumeTotpCode({
          userId: user.id,
          token,
          secret: user.totpSecret,
          ipAddress: getClientIP(req),
          userAgent: req.headers["user-agent"] || "",
        });
        isValid = totpOutcome.ok;

        if (!totpOutcome.ok && totpOutcome.reason === "unavailable") {
          logger.error("verifyToken: 重放防护不可用，拒绝验证", { userId: user.id });
          return res.status(503).json({
            error: "验证服务暂时不可用，请稍后重试",
            code: "TOTP_REPLAY_PROTECTION_UNAVAILABLE",
          });
        }

        if (!totpOutcome.ok && totpOutcome.reason === "reused") {
          // 不计入失败次数：这是「同一枚码用过两次」，不是猜错。
          return res.status(409).json({
            error: "该验证码已被使用，请等待验证器显示新的验证码",
            code: "TOTP_CODE_REUSED",
            retryAfterSeconds: 30,
          });
        }

        // 记录验证尝试
        await TOTPController.recordTOTPAttempt(userId, isValid);
      } else if (backupCode) {
        // 验证备用恢复码（G2-14：恢复码为哈希存储，verifyBackupCode 返回剩余哈希数组）
        if (!user.backupCodes || user.backupCodes.length === 0) {
          return res.status(400).json({ error: "用户没有设置备用恢复码" });
        }

        // 记录验证前的恢复码数量
        const originalCount = user.backupCodes.length;
        const verifyResult = await TOTPService.verifyBackupCode(backupCode, user.backupCodes);
        isValid = verifyResult.matched;

        if (verifyResult.matched) {
          // 更新用户的备用恢复码（报废已使用的恢复码）
          await TOTPController.updateUserBackupCodes(userId, verifyResult.remainingHashes);

          const remainingCount = verifyResult.remainingHashes.length;

          logger.info("备用恢复码验证成功并已报废:", {
            userId,
            username: user.username,
            originalCount,
            remainingCount,
            codesRemoved: originalCount - remainingCount,
          });

          // 发送邮件通知
          try {
            const time = new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" });
            const ip = getClientIP(req);
            const device = req.headers["user-agent"] || "unknown";
            const emailHtml = generateBackupCodeUsedEmailHtml(user.username, remainingCount, time, ip, device);
            sendEmail({
              to: user.email,
              subject: "Synapse 备用恢复码已使用通知",
              html: emailHtml,
              logTag: "恢复码使用通知",
              // 安全通知邮件（恢复码被使用是必须触达用户的安全事件），不占用也不受验证码发送配额限制。
              checkQuota: false,
            })
              .then((result) => {
                if (result.success) {
                  logger.info(`[恢复码使用通知] 已发送通知邮件至 ${user.email}`);
                } else {
                  logger.warn(`[恢复码使用通知] 邮件发送失败: ${user.email} - ${result.error}`);
                }
              })
              .catch((e) => {
                logger.warn(`[恢复码使用通知] 邮件发送异常: ${user.email}`, e);
              });
          } catch (notifyErr) {
            logger.warn("[恢复码使用通知] 发送通知邮件失败:", notifyErr);
          }

          // 如果恢复码用完，记录警告
          if (remainingCount === 0) {
            logger.warn("用户所有备用恢复码已用完:", {
              userId,
              username: user.username,
            });
          } else if (remainingCount <= 3) {
            logger.warn("用户备用恢复码数量不足:", {
              userId,
              username: user.username,
              remainingCount,
            });
          }
        } else {
          // 记录失败的验证尝试
          logger.warn("备用恢复码验证失败:", {
            userId,
            username: user.username,
            availableCodes: user.backupCodes.length,
          });
        }

        // 恢复码也是「第二个因素」，失败同样计入共用额度；否则攻击者可以在恢复码路径上无限试探
        await TOTPController.recordTOTPAttempt(userId, isValid);
      }

      if (!isValid) {
        if (token || backupCode) {
          const pendingCapToken = await peekPendingCap2FAToken(userId).catch(() => null);
          if (pendingCapToken) {
            void reportCapAccountAttempt({ response: pendingCapToken, status: "failed", reason: "mfa_failed" });
          }
          const attemptCheck = await TOTPController.checkTOTPAttempts(userId);
          const remainingAttempts = attemptCheck.remainingAttempts - 1;

          logger.warn("verifyToken: 二次验证失败", {
            userId,
            username: user.username,
            usedBackupCode: !token && !!backupCode,
            remainingAttempts,
          });

          return res.status(400).json({
            error: token ? "验证码错误" : "恢复码错误",
            remainingAttempts,
            lockedUntil: remainingAttempts <= 0 ? attemptCheck.lockedUntil ?? Date.now() + TOTP_LOCKOUT_DURATION : undefined,
          });
        }
        return res.status(400).json({ error: "缺少二次验证凭据" });
      }

      logger.info("TOTP验证成功:", { userId, username: user.username, usedBackupCode: !!backupCode });
      const consumedCapToken = await consumePendingCap2FAToken(userId).catch(() => null);
      if (consumedCapToken) {
        void trustCapAccountSession({
          response: consumedCapToken,
          factor: backupCode ? "recovery_codes" : "totp",
        });
      }

      await UserStorage.updateUser(user.id, {
        token: undefined,
        tokenExpiresAt: undefined,
      } as any);

      // 异地登录检测：比较当前IP与上次登录IP
      const ip = getClientIP(req);
      const lastIp = user.lastLoginIp;
      if (lastIp && lastIp !== "unknown" && ip !== "unknown" && lastIp !== ip && user.email) {
        try {
          const loginTime = new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" });
          const userAgent = req.headers["user-agent"] || "unknown";
          const emailHtml = generateLoginIpChangedEmailHtml(user.username, ip, lastIp, loginTime, userAgent);
          sendEmail({
            to: user.email,
            subject: "Synapse 异地登录安全提醒",
            html: emailHtml,
            logTag: "异地登录提醒(TOTP)",
            // 安全/账户事件通知（由合法操作触发，不可被匿名滥用），不占用也不受验证码发送配额限制。
            checkQuota: false,
          })
            .then((result) => {
              if (result.success) {
                logger.info(`[异地登录] TOTP路径已发送提醒邮件至 ${user.email}，上次IP=${lastIp}，本次IP=${ip}`);
              } else {
                logger.warn(`[异地登录] TOTP路径提醒邮件发送失败: ${user.email} - ${result.error}`);
              }
            })
            .catch((e) => {
              logger.warn(`[异地登录] TOTP路径提醒邮件发送异常: ${user.email}`, e);
            });
        } catch (notifyErr) {
          logger.warn("[异地登录] TOTP路径发送提醒邮件失败:", notifyErr);
        }
      }

      // 更新上次登录IP和时间
      UserStorage.updateUser(user.id, {
        lastLoginIp: ip,
        lastLoginAt: new Date().toISOString(),
      } as any).catch((e) => {
        logger.warn("[登录] TOTP路径更新lastLoginIp失败:", e);
      });

      // 生成JWT token
      const jwtToken = await issueTrackedLoginToken(user, getAuthSessionMetadata(req, { ipAddress: ip }));

      // RC-06：TOTP 完成二次验证后才是真正的登录成功，在这里沉淀 IP 信号并聚合风险。
      scheduleLoginRiskSignals(user.id, ip);

      logger.info("TOTP验证成功，生成JWT token", {
        userId: user.id,
        username: user.username,
        tokenType: "JWT",
      });

      setAuthSessionCookie(req, res, jwtToken);
      res.json({
        message: "验证成功",
        verified: true,
        token: jwtToken,
        authMode: "cookie+bearer",
      });
    } catch (error) {
      logger.error("验证TOTP令牌失败:", error);
      res.status(500).json({ error: "验证TOTP令牌失败" });
    }
  }

  /**
   * 禁用TOTP
   */
  public static async disable(req: Request, res: Response) {
    try {
      const jwtUser = (req as any).user;
      if (!jwtUser) {
        return res.status(401).json({ error: "未授权访问" });
      }

      const userId = jwtUser.id;

      // 从数据库获取完整的用户信息，包括TOTP相关字段（G2-22：走专用 secrets 投影）
      const user = await UserStorage.getUserSecretsById(userId);
      if (!user) {
        return res.status(404).json({ error: "用户不存在" });
      }

      if (!user.totpEnabled) {
        return res.status(400).json({ error: "TOTP未启用" });
      }

      // 关闭属于双因素配置类操作：路由上的 requireTwoFactorConfigSession 已要求持有 TOTP / Passkey
      // 方式建立的安全会话，验证一次后复用该会话即可，不再要求额外输入 6 位验证码。
      // 这里再挡一层，避免将来路由被改动后变成「一键关闭二次验证」。
      if (!hasValidSecuritySession(req, { requireTwoFactor: true })) {
        logger.warn("disable: 缺少有效的安全会话", { userId });
        return res.status(403).json({
          error: "关闭双因素验证需先建立安全会话",
          code: "SECURITY_SESSION_REQUIRED",
        });
      }
      // RC-41：关闭双因素是最敏感的账户操作之一，跟随统一的环境绑定判定。
      if (!(await assertSecuritySessionBinding(req))) {
        return res.status(403).json({
          error: "登录环境发生变化，请重新建立安全会话",
          code: SECURITY_SESSION_BINDING_CHANGED_CODE,
        });
      }

      const capGuard = await evaluateCapSensitiveChange({
        req,
        user,
        event: "mfa_change",
      });
      if (!capGuard.allowed) {
        return res.status(capGuard.status || 400).json(capGuard.body || { error: "安全校验未通过" });
      }

      // 禁用TOTP
      await TOTPController.updateUserTOTP(userId, "", false, []);

      logger.info("TOTP禁用成功:", { userId, username: user.username });

      // 发送邮件通知
      try {
        const time = new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" });
        const ip = getClientIP(req);
        const device = req.headers["user-agent"] || "unknown";
        const emailHtml = generateTOTPDisabledEmailHtml(user.username, time, ip, device);
        sendEmail({
          to: user.email,
          subject: "Synapse 两步验证 (TOTP) 已禁用",
          html: emailHtml,
          logTag: "TOTP禁用通知",
          // 安全/账户事件通知（由合法操作触发，不可被匿名滥用），不占用也不受验证码发送配额限制。
          checkQuota: false,
        })
          .then((result) => {
            if (result.success) {
              logger.info(`[TOTP禁用通知] 已发送通知邮件至 ${user.email}`);
            } else {
              logger.warn(`[TOTP禁用通知] 邮件发送失败: ${user.email} - ${result.error}`);
            }
          })
          .catch((e) => {
            logger.warn(`[TOTP禁用通知] 邮件发送异常: ${user.email}`, e);
          });
      } catch (notifyErr) {
        logger.warn("[TOTP禁用通知] 发送通知邮件失败:", notifyErr);
      }

      res.json({
        message: "TOTP已禁用",
        enabled: false,
      });
    } catch (error) {
      logger.error("禁用TOTP失败:", error);
      res.status(500).json({ error: "禁用TOTP失败" });
    }
  }

  /**
   * 获取TOTP状态
   */
  public static async getStatus(req: Request, res: Response) {
    try {
      const jwtUser = (req as any).user;
      if (!jwtUser) {
        return res.status(401).json({ error: "未授权访问" });
      }

      // 从数据库获取完整的用户信息，包括TOTP相关字段（G2-22：走专用 secrets 投影）
      const user = await UserStorage.getUserSecretsById(jwtUser.id);
      if (!user) {
        return res.status(404).json({ error: "用户不存在" });
      }

      res.json({
        enabled: user.totpEnabled || false,
        hasBackupCodes: !!(user.backupCodes && user.backupCodes.length > 0),
      });
    } catch (error) {
      logger.error("获取TOTP状态失败:", error);
      res.status(500).json({ error: "获取TOTP状态失败" });
    }
  }

  /**
   * 获取备用恢复码
   *
   * G2-14: 恢复码落库存哈希，明文只在生成时展示一次，本接口不再回显明文。
   */
  public static async getBackupCodes(req: Request, res: Response) {
    try {
      const jwtUser = (req as any).user;
      if (!jwtUser) {
        return res.status(401).json({ error: "未授权访问" });
      }

      // 从数据库获取完整的用户信息，包括TOTP相关字段（G2-22：走专用 secrets 投影）
      const user = await UserStorage.getUserSecretsById(jwtUser.id);
      if (!user) {
        return res.status(404).json({ error: "用户不存在" });
      }

      if (!user.totpEnabled) {
        return res.status(400).json({ error: "TOTP未启用" });
      }

      const remainingCount = Array.isArray(user.backupCodes) ? user.backupCodes.length : 0;
      if (remainingCount === 0) {
        return res.status(404).json({ error: "没有可用的备用恢复码" });
      }

      logger.info("获取备用恢复码状态成功:", {
        userId: user.id,
        username: user.username,
        remainingCodes: remainingCount,
      });

      res.json({
        backupCodes: [],
        remainingCount,
        message: "备用恢复码仅在生成时显示一次，请通过重新生成获取新的恢复码",
      });
    } catch (error) {
      logger.error("获取备用恢复码失败:", error);
      res.status(500).json({ error: "获取备用恢复码失败" });
    }
  }

  /**
   * 重新生成备用恢复码
   */
  public static async regenerateBackupCodes(req: Request, res: Response) {
    try {
      const jwtUser = (req as any).user;
      if (!jwtUser) {
        return res.status(401).json({ error: "未授权访问" });
      }

      const userId = jwtUser.id;

      // 从数据库获取完整的用户信息，包括TOTP相关字段（G2-22：走专用 secrets 投影）
      const user = await UserStorage.getUserSecretsById(userId);
      if (!user) {
        return res.status(404).json({ error: "用户不存在" });
      }

      if (!user.totpEnabled) {
        return res.status(400).json({ error: "TOTP未启用" });
      }

      // 生成新的备用恢复码（G2-14：明文只返回一次，落库存哈希）
      const newBackupCodes = TOTPService.generateBackupCodes();
      await TOTPController.updateUserBackupCodes(userId, newBackupCodes);

      logger.info("备用恢复码重新生成成功:", {
        userId,
        username: user.username,
        newCodesCount: newBackupCodes.length,
        previousCodesCount: user.backupCodes?.length || 0,
      });

      res.json({
        backupCodes: newBackupCodes,
        remainingCount: newBackupCodes.length,
        message: "备用恢复码重新生成成功",
      });
    } catch (error) {
      logger.error("重新生成备用恢复码失败:", error);
      res.status(500).json({ error: "重新生成备用恢复码失败" });
    }
  }

  /**
   * 更新用户TOTP信息
   */
  private static async updateUserTOTP(
    userId: string,
    secret: string,
    enabled: boolean,
    backupCodes: string[],
  ): Promise<void> {
    // G2-14: 恢复码以哈希落库；已哈希的条目原样保留，明文条目转为哈希。
    // 注意：不重置 lastTotpCounter——启用流程里 verifyAndEnable 已通过 consumeTotpCounter
    // 持久化首个 counter，这里若清零会破坏重放防护。
    const hashedBackupCodes = await TOTPController.normalizeBackupCodesForStorage(backupCodes);
    await UserStorage.updateUser(userId, {
      totpSecret: secret,
      totpEnabled: enabled,
      backupCodes: hashedBackupCodes,
    } as any);
  }

  /**
   * 更新用户备用恢复码（明文或已哈希均可，统一转为哈希落库）
   */
  private static async updateUserBackupCodes(userId: string, backupCodes: string[]): Promise<void> {
    const hashedBackupCodes = await TOTPController.normalizeBackupCodesForStorage(backupCodes);
    await UserStorage.updateUser(userId, { backupCodes: hashedBackupCodes });
  }

  private static async normalizeBackupCodesForStorage(codes: string[]): Promise<string[]> {
    // 归一规则（已哈希原样保留 / 明文转哈希）与登录路径共用，见 TOTPService。
    return TOTPService.normalizeBackupCodesForStorage(codes);
  }
}

import type { Request, Response } from "express";
import {
  AuthSessionError,
  listAuthDevices,
  revokeAuthCredential,
  revokeAuthDevice,
} from "../../services/auth/authSessionService";
import { listLinkedAccounts } from "../../services/account/accountIdentityService";
import { buildAccountSecurityOverview } from "../../services/account/accountSecurityOverviewService";
import type { AuthenticatedRequest } from "../../types/authRequest";
import { clearAuthSessionCookie, getTokenFromRequest, setAuthSessionCookie } from "../../utils/authCookie";
import logger from "../../utils/logger";
import { UserStorage } from "../../utils/userStorage";
import type { AccountSecurityFacts } from "../../services/account/userService";

export async function getCurrentUser(req: Request, res: Response) {
  try {
    // Credential parsing and current-user validation belong to authenticateToken.
    const authenticatedReq = req as AuthenticatedRequest;
    const user = authenticatedReq.auth?.user ?? authenticatedReq.user;
    if (!user) {
      return res.status(401).json({
        error: "未登录",
      });
    }
    if (user.accountStatus === "suspended") {
      return res.status(403).json({ error: "账户已被封停", code: "ACCOUNT_SUSPENDED", supportEmail: "support@chloemlla.com" });
    }
    const remainingUsage = await UserStorage.getRemainingUsage(user.id);
    // 不返回avatarBase64和敏感认证凭据
    const {
      password: _password,
      passwordHash: _passwordHash,
      passwordCiphertext: _passwordCiphertext,
      passwordIv: _passwordIv,
      passwordTag: _passwordTag,
      passwordKeyVersion: _passwordKeyVersion,
      totpSecret: _totpSecret,
      backupCodes: _backupCodes,
      passkeyCredentials: _passkeyCredentials,
      pendingChallenge: _pendingChallenge,
      currentChallenge: _currentChallenge,
      passkeyVerified: _passkeyVerified,
      token: _token,
      tokenExpiresAt: _tokenExpiresAt,
      ...userWithoutPassword
    } = user as any;
    res.json({
      ...userWithoutPassword,
      remainingUsage,
    });
  } catch (error) {
    logger.error("获取用户信息失败:", error);
    res.status(500).json({ error: "获取用户信息失败" });
  }
}

export async function listSessions(req: Request, res: Response) {
  try {
    const authenticatedReq = req as AuthenticatedRequest;
    const user = authenticatedReq.auth?.user ?? authenticatedReq.user;
    const token = getTokenFromRequest(req);
    if (!user || !token) return res.status(401).json({ error: "未授权" });
    const devices = await listAuthDevices(user.id, token);
    return res.json({ success: true, devices });
  } catch (error) {
    logger.error("获取登录设备失败", error);
    return res.status(500).json({ error: "获取登录设备失败" });
  }
}

/**
 * 用户自助的「账号安全中心」总览：安全评分、自检清单与建议。
 *
 * 只回答「调用方自己的账号」——不接收任何 userId 参数，避免变成越权读取他人安全状况的接口。
 */
export async function getSecuritySummary(req: Request, res: Response) {
  try {
    const authenticatedReq = req as AuthenticatedRequest;
    const user = authenticatedReq.auth?.user ?? authenticatedReq.user;
    const token = getTokenFromRequest(req);
    if (!user) return res.status(401).json({ error: "未授权" });

    // req.user 可能是精简上下文（authenticateToken 的产物），安全清单要读指纹 / 恢复码 /
    // 双因素凭据等字段，统一回到存储层取一次完整记录。
    const dbUser = (await UserStorage.getUserById(user.id)) ?? user;

    // 恢复码余量与「有没有密码材料」要单独取：PUBLIC_USER_SELECT（G2-22）不含这两项，
    // 拿 dbUser 上的字段算会得到「没有密码」与「恢复码 0 个」，安全清单于是误报
    // ——「已启用 TOTP 却一直提示恢复码已用尽」就是这么来的。
    // 用一次性窄查询取事实（只回布尔/计数，密码材料与恢复码本体不出存储层）。
    let securityFacts: AccountSecurityFacts | null = null;
    try {
      securityFacts = await UserStorage.getAccountSecurityFacts(user.id);
    } catch (error) {
      logger.warn("安全总览：读取账号安全事实失败", error);
    }

    const backupCodesRemainingFromDoc = Array.isArray((dbUser as { backupCodes?: string[] }).backupCodes)
      ? ((dbUser as { backupCodes?: string[] }).backupCodes?.length ?? 0)
      : null;
    // 三档回退：窄事实 → dbUser 上真有这个字段 → 未知（null，不能当成 0）
    const backupCodesRemaining = securityFacts
      ? securityFacts.backupCodesRemaining
      : backupCodesRemainingFromDoc;

    const [linkedAccounts, devices] = await Promise.all([
      listLinkedAccounts(dbUser).catch((error: unknown) => {
        // 身份绑定查询失败不应让整个安全清单 500：清单本身仍能给出双因素 / 恢复码等结论。
        logger.warn("安全总览：读取第三方绑定失败", error);
        return undefined;
      }),
      token
        ? listAuthDevices(dbUser.id, token).catch((error: unknown) => {
            logger.warn("安全总览：读取登录设备失败", error);
            return undefined;
          })
        : Promise.resolve(undefined),
    ]);

    const activeDeviceCount = devices?.filter((device) => !device.revoked).length;
    const otherDeviceCount = devices?.filter((device) => !device.revoked && !device.current).length;

    const overview = buildAccountSecurityOverview(dbUser, linkedAccounts, {
      activeDeviceCount,
      otherDeviceCount,
      backupCodesRemaining,
      hasPasswordMaterial: securityFacts?.hasPassword,
    });

    return res.json({ success: true, data: overview });
  } catch (error) {
    logger.error("获取账号安全总览失败", error);
    return res.status(500).json({ error: "获取账号安全总览失败" });
  }
}

export async function revokeSessionDevice(req: Request, res: Response) {
  try {
    const authenticatedReq = req as AuthenticatedRequest;
    const user = authenticatedReq.auth?.user ?? authenticatedReq.user;
    const token = getTokenFromRequest(req);
    const deviceKey = typeof req.params.deviceKey === "string" ? req.params.deviceKey : "";
    if (!user || !token) return res.status(401).json({ error: "未授权" });
    if (!/^[a-f0-9]{40}$/.test(deviceKey)) return res.status(400).json({ error: "设备标识无效" });
    const result = await revokeAuthDevice(user.id, deviceKey, token);
    return res.json({ success: true, ...result });
  } catch (error) {
    if (error instanceof AuthSessionError) {
      const status = error.code === "CURRENT_SESSION_PROTECTED" ? 409 : error.code === "SESSION_NOT_FOUND" ? 404 : 401;
      return res.status(status).json({ error: error.message, code: error.code });
    }
    logger.error("撤销登录设备失败", error);
    return res.status(500).json({ error: "撤销登录设备失败" });
  }
}

export async function establishSession(req: Request, res: Response) {
  const authenticatedReq = req as AuthenticatedRequest;
  const user = authenticatedReq.auth?.user ?? authenticatedReq.user;
  const token = getTokenFromRequest(req);
  if (!user || !token) {
    return res.status(401).json({ error: "未授权" });
  }

  setAuthSessionCookie(req, res, token);
  return res.status(204).send();
}

export async function logoutHandler(req: Request, res: Response) {
  try {
    clearAuthSessionCookie(req, res);
    const token = req.headers.authorization?.replace("Bearer ", "");
    if (token) {
      try {
        // 解码 JWT 拿 userId，随后撤销对应的 auth_sessions 会话。
        const jwt = require("jsonwebtoken");
        const config = require("../../config/config").config;
        const decoded = jwt.verify(token, config.jwtSecret, { algorithms: ["HS256"] }) as { userId?: string };
        if (decoded.userId) {
          await revokeAuthCredential(decoded.userId, token);
        }
      } catch (_jwtError) {
        // token 已失效时无需撤销
      }
      // 兼容旧的 user.token 字段
      const user = await UserStorage.getUserByToken(token);
      if (user) {
        await UserStorage.updateUser(user.id, {
          token: undefined,
          tokenExpiresAt: undefined,
        });
      }
    }
    res.json({ success: true });
  } catch (_error) {
    res.status(500).json({ error: "登出失败" });
  }
}

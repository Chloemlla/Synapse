/**
 * NexAI 鉴权控制器
 * 处理所有 /api/nexai/auth/* 请求
 */
import type { Request, Response } from "express";
import { config } from "../../config/config";
import { NexaiUserModel } from "../../models/nexaiUserModel";
import { NexaiAuthService } from "../../services/nexai/nexaiAuthService";
import { getClientIP } from "../../utils/ipUtils";
import logger from "../../utils/logger";
import { errorStatus } from "../errorResponse";

/** 安全的用户信息响应（去除敏感字段） */
function sanitizeUser(user: any) {
  const { password, refreshToken, refreshTokenExpiresAt, __v, _id, ...safeUser } = user;
  return safeUser;
}

/**
 * 计算回给客户端的错误文案。
 * 预期的业务错误由服务层显式带 statusCode（400/401/404/409/503…），其 message 可控，照常返回；
 * 未预期异常（无 statusCode，最终落到 500）不回原始 message，记日志后改用通用中文文案。
 */
function clientErrorMessage(error: any, fallback: string, context: string): string {
  if (typeof error?.statusCode === "number") {
    return error.message || fallback;
  }
  logger.error(`[NexAI] ${context} 未预期异常:`, error);
  return fallback;
}

export class NexaiAuthController {
  /**
   * POST /api/nexai/auth/register
   * 邮箱+用户名+密码注册
   */
  static async register(req: Request, res: Response) {
    try {
      const { username, email, password, displayName } = req.body;
      const ip = getClientIP(req);

      const result = await NexaiAuthService.register({
        username,
        email,
        password,
        displayName,
        ip,
      });

      res.status(201).json({
        success: true,
        message: "注册成功",
        data: {
          user: sanitizeUser(result.user),
          accessToken: result.accessToken,
          refreshToken: result.refreshToken,
        },
      });
    } catch (error: any) {
      const statusCode = error.statusCode || 500;
      const response: any = {
        success: false,
        error: clientErrorMessage(error, "注册失败", "register"),
      };
      if (error.validationErrors) {
        response.validationErrors = error.validationErrors;
      }
      res.status(statusCode).json(response);
    }
  }

  /**
   * POST /api/nexai/auth/login
   * 邮箱/用户名 + 密码登录
   */
  static async login(req: Request, res: Response) {
    try {
      const { identifier, username, email, password } = req.body;
      const ip = getClientIP(req);

      // 兼容 identifier 或 username/email 字段
      const loginIdentifier = identifier || username || email;

      const result = await NexaiAuthService.login({
        identifier: loginIdentifier,
        password,
        ip,
      });

      res.json({
        success: true,
        message: "登录成功",
        data: {
          user: sanitizeUser(result.user),
          accessToken: result.accessToken,
          refreshToken: result.refreshToken,
        },
      });
    } catch (error: any) {
      res.status(error.statusCode || 500).json({
        success: false,
        error: clientErrorMessage(error, "登录失败", "login"),
      });
    }
  }

  /**
   * POST /api/nexai/auth/google
   * Google OAuth 登录/注册
   * Body: { idToken: string }
   */
  static async googleAuth(req: Request, res: Response) {
    try {
      const { idToken } = req.body;
      if (!idToken) {
        return res.status(400).json({
          success: false,
          error: "缺少 Google idToken",
        });
      }

      const ip = getClientIP(req);
      const result = await NexaiAuthService.googleAuth({ idToken, ip });

      res.json({
        success: true,
        message: result.isNewUser ? "Google 账号注册成功" : "Google 登录成功",
        data: {
          user: sanitizeUser(result.user),
          accessToken: result.accessToken,
          refreshToken: result.refreshToken,
          isNewUser: result.isNewUser,
        },
      });
    } catch (error: any) {
      res.status(error.statusCode || 500).json({
        success: false,
        error: clientErrorMessage(error, "Google 认证失败", "googleAuth"),
      });
    }
  }

  /**
   * POST /api/nexai/auth/github
   * GitHub OAuth 登录/注册
   * Body: { code: string }
   */
  static async githubAuth(req: Request, res: Response) {
    try {
      const { code } = req.body;
      if (!code) {
        return res.status(400).json({
          success: false,
          error: "缺少 GitHub 授权码",
        });
      }

      const ip = getClientIP(req);
      const result = await NexaiAuthService.githubAuth({ code, ip });

      res.json({
        success: true,
        message: result.isNewUser ? "GitHub 账号注册成功" : "GitHub 登录成功",
        data: {
          user: sanitizeUser(result.user),
          accessToken: result.accessToken,
          refreshToken: result.refreshToken,
          isNewUser: result.isNewUser,
        },
      });
    } catch (error: any) {
      res.status(error.statusCode || 500).json({
        success: false,
        error: clientErrorMessage(error, "GitHub 认证失败", "githubAuth"),
      });
    }
  }

  /**
   * GET /api/nexai/auth/github/callback
   * GitHub OAuth 回调（重定向方式）
   * 用于浏览器端直接重定向的 OAuth 流程
   */
  static async githubCallback(req: Request, res: Response) {
    try {
      const { code } = req.query;
      if (!code || typeof code !== "string") {
        return res.status(400).json({
          success: false,
          error: "缺少 GitHub 授权码",
        });
      }

      const ip = getClientIP(req);
      const result = await NexaiAuthService.githubAuth({ code, ip });

      // 重定向回前端，携带 token 参数
      const frontendUrl = config.nexai.frontendUrl;
      const params = new URLSearchParams({
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
        isNewUser: String(result.isNewUser),
      });
      res.redirect(`${frontendUrl}/nexai/auth/callback?${params.toString()}`);
    } catch (error: any) {
      logger.error("[NexAI] GitHub callback 错误:", error);
      const frontendUrl = config.nexai.frontendUrl;
      // 未预期异常不回原始 message（重定向参数会被前端展示），仅保留可控的业务错误文案。
      const message = typeof error?.statusCode === "number" ? error.message || "认证失败" : "认证失败";
      res.redirect(`${frontendUrl}/nexai/auth/callback?error=${encodeURIComponent(message)}`);
    }
  }

  /**
   * GET /api/nexai/auth/me
   * 获取当前用户信息
   */
  static async getCurrentUser(req: Request, res: Response) {
    try {
      const userId = req.nexaiUser?.id;
      if (!userId) {
        return res.status(401).json({ success: false, error: "未授权" });
      }

      const user = await NexaiAuthService.getUserById(userId);
      if (!user) {
        return res.status(404).json({ success: false, error: "用户不存在" });
      }

      res.json({
        success: true,
        data: { user: sanitizeUser(user) },
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        error: clientErrorMessage(error, "获取用户信息失败", "getCurrentUser"),
      });
    }
  }

  /**
   * POST /api/nexai/auth/refresh
   * 刷新 Access Token
   * Body: { refreshToken: string }
   */
  static async refreshToken(req: Request, res: Response) {
    try {
      const { refreshToken } = req.body;
      if (!refreshToken) {
        return res.status(400).json({
          success: false,
          error: "缺少 refreshToken",
        });
      }

      const ip = getClientIP(req);
      const result = await NexaiAuthService.refreshAccessToken({
        refreshToken,
        ip,
      });

      res.json({
        success: true,
        message: "Token 刷新成功",
        data: {
          accessToken: result.accessToken,
          refreshToken: result.refreshToken,
        },
      });
    } catch (error: any) {
      res.status(error.statusCode || 500).json({
        success: false,
        error: clientErrorMessage(error, "Token 刷新失败", "refreshToken"),
      });
    }
  }

  /**
   * POST /api/nexai/auth/logout
   * 登出
   */
  static async logout(req: Request, res: Response) {
    try {
      const userId = req.nexaiUser?.id;
      if (userId) {
        await NexaiAuthService.logout(userId);
      }
      res.json({ success: true, message: "已登出" });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        error: clientErrorMessage(error, "登出失败", "logout"),
      });
    }
  }

  /**
   * PUT /api/nexai/auth/profile
   * 更新个人资料
   */
  static async updateProfile(req: Request, res: Response) {
    try {
      const userId = req.nexaiUser?.id;
      if (!userId) {
        return res.status(401).json({ success: false, error: "未授权" });
      }

      const { displayName, username, avatarUrl } = req.body;
      const updatedUser = await NexaiAuthService.updateProfile(userId, {
        displayName,
        username,
        avatarUrl,
      });

      if (!updatedUser) {
        return res.status(404).json({ success: false, error: "用户不存在" });
      }

      res.json({
        success: true,
        message: "个人资料已更新",
        data: { user: sanitizeUser(updatedUser) },
      });
    } catch (error: any) {
      res.status(error.statusCode || 500).json({
        success: false,
        error: clientErrorMessage(error, "更新失败", "updateProfile"),
      });
    }
  }

  /**
   * POST /api/nexai/auth/link-google
   * 关联 Google 账号
   * Body: { idToken: string }
   */
  static async linkGoogle(req: Request, res: Response) {
    try {
      const userId = req.nexaiUser?.id;
      if (!userId) {
        return res.status(401).json({ success: false, error: "未授权" });
      }

      const { idToken } = req.body;
      if (!idToken) {
        return res.status(400).json({ success: false, error: "缺少 Google idToken" });
      }

      const user = await NexaiAuthService.linkGoogle(userId, idToken);

      res.json({
        success: true,
        message: "Google 账号已关联",
        data: { user: sanitizeUser(user) },
      });
    } catch (error: any) {
      res.status(error.statusCode || 500).json({
        success: false,
        error: clientErrorMessage(error, "关联失败", "账号关联"),
      });
    }
  }

  /**
   * POST /api/nexai/auth/unlink-google
   * 取消关联 Google 账号
   */
  static async unlinkGoogle(req: Request, res: Response) {
    try {
      const userId = req.nexaiUser?.id;
      if (!userId) {
        return res.status(401).json({ success: false, error: "未授权" });
      }

      const user = await NexaiAuthService.unlinkGoogle(userId);

      res.json({
        success: true,
        message: "Google 账号已取消关联",
        data: { user: sanitizeUser(user) },
      });
    } catch (error: any) {
      res.status(error.statusCode || 500).json({
        success: false,
        error: clientErrorMessage(error, "取消关联失败", "账号取消关联"),
      });
    }
  }

  /**
   * POST /api/nexai/auth/link-github
   * 关联 GitHub 账号
   * Body: { code: string }
   */
  static async linkGithub(req: Request, res: Response) {
    try {
      const userId = req.nexaiUser?.id;
      if (!userId) {
        return res.status(401).json({ success: false, error: "未授权" });
      }

      const { code } = req.body;
      if (!code) {
        return res.status(400).json({ success: false, error: "缺少 GitHub 授权码" });
      }

      const user = await NexaiAuthService.linkGithub(userId, code);

      res.json({
        success: true,
        message: "GitHub 账号已关联",
        data: { user: sanitizeUser(user) },
      });
    } catch (error: any) {
      res.status(error.statusCode || 500).json({
        success: false,
        error: clientErrorMessage(error, "关联失败", "账号关联"),
      });
    }
  }

  /**
   * POST /api/nexai/auth/unlink-github
   * 取消关联 GitHub 账号
   */
  static async unlinkGithub(req: Request, res: Response) {
    try {
      const userId = req.nexaiUser?.id;
      if (!userId) {
        return res.status(401).json({ success: false, error: "未授权" });
      }

      const user = await NexaiAuthService.unlinkGithub(userId);

      res.json({
        success: true,
        message: "GitHub 账号已取消关联",
        data: { user: sanitizeUser(user) },
      });
    } catch (error: any) {
      res.status(error.statusCode || 500).json({
        success: false,
        error: clientErrorMessage(error, "取消关联失败", "账号取消关联"),
      });
    }
  }

  /**
   * POST /api/nexai/auth/forgot-password
   * 忘记密码
   * Body: { email: string }
   */
  static async forgotPassword(req: Request, res: Response) {
    try {
      const { email } = req.body;
      if (!email) {
        return res.status(400).json({ success: false, error: "请提供邮箱地址" });
      }

      const result = await NexaiAuthService.forgotPassword(email);

      res.json({
        success: true,
        message: result.message,
        // 开发环境返回 resetToken 便于调试
        ...(process.env.NODE_ENV === "development" && result.resetToken ? { resetToken: result.resetToken } : {}),
      });
    } catch (error: any) {
      res.status(error.statusCode || 500).json({
        success: false,
        error: clientErrorMessage(error, "操作失败", "forgotPassword"),
      });
    }
  }

  /**
   * POST /api/nexai/auth/reset-password
   * 重置密码
   * Body: { token: string, newPassword: string }
   */
  static async resetPassword(req: Request, res: Response) {
    try {
      const { token, newPassword } = req.body;
      if (!token || !newPassword) {
        return res.status(400).json({
          success: false,
          error: "缺少重置令牌或新密码",
        });
      }

      await NexaiAuthService.resetPassword({ token, newPassword });

      res.json({
        success: true,
        message: "密码重置成功，请使用新密码登录",
      });
    } catch (error: any) {
      res.status(error.statusCode || 500).json({
        success: false,
        error: clientErrorMessage(error, "密码重置失败", "resetPassword"),
      });
    }
  }

  /**
   * GET /api/nexai/auth/oauth-config
   * 获取 OAuth 配置信息（公开端点，前端用于初始化 OAuth 流程）
   */
  static async getOAuthConfig(_req: Request, res: Response) {
    res.json({
      success: true,
      data: {
        google: {
          enabled: !!config.nexai.google.clientId,
          clientId: config.nexai.google.clientId,
        },
        github: {
          enabled: !!(config.nexai.github.clientId && config.nexai.github.clientSecret),
          clientId: config.nexai.github.clientId,
        },
      },
    });
  }

  // ========== WebAuthn (Passkeys) ==========

  /**
   * GET /api/nexai/auth/passkey/register/options
   * 获取注册 Passkey 的选项（需先登录）
   */
  static async generatePasskeyRegistrationOptions(req: Request, res: Response) {
    try {
      const userId = req.nexaiUser?.id;
      if (!userId) {
        return res.status(401).json({ success: false, error: "未授权" });
      }

      const options = await NexaiAuthService.generatePasskeyRegistrationOptions(userId);

      res.json({
        success: true,
        data: options,
      });
    } catch (error: any) {
      res.status(error.statusCode || 500).json({
        success: false,
        error: clientErrorMessage(error, "获取注册选项失败", "generatePasskeyRegistrationOptions"),
      });
    }
  }

  /**
   * POST /api/nexai/auth/passkey/register/verify
   * 验证注册 Passkey（需先登录）
   */
  static async verifyPasskeyRegistration(req: Request, res: Response) {
    try {
      const userId = req.nexaiUser?.id;
      if (!userId) {
        return res.status(401).json({ success: false, error: "未授权" });
      }

      const responseInfo = req.body;
      await NexaiAuthService.verifyPasskeyRegistration(userId, responseInfo);

      res.json({
        success: true,
        message: "Passkey 绑定成功",
      });
    } catch (error: any) {
      res.status(error.statusCode || 500).json({
        success: false,
        error: clientErrorMessage(error, "验证失败", "verifyPasskeyRegistration"),
      });
    }
  }

  /**
   * POST /api/nexai/auth/passkey/login/options
   * 获取登录 Passkey 的选项
   * Body: { identifier: string }
   */
  static async generatePasskeyAuthenticationOptions(req: Request, res: Response) {
    try {
      const { identifier } = req.body;
      if (!identifier) {
        return res.status(400).json({ success: false, error: "缺少 identifier" });
      }

      const result = await NexaiAuthService.generatePasskeyAuthenticationOptions(identifier);

      res.json({
        success: true,
        data: result.options,
      });
    } catch (error: any) {
      // 为安全起见，用户不存在等也返回相同状态，但此处按需
      res.status(error.statusCode || 500).json({
        success: false,
        error: clientErrorMessage(error, "获取登录选项失败", "generatePasskeyAuthenticationOptions"),
      });
    }
  }

  /**
   * POST /api/nexai/auth/passkey/login/verify
   * 验证登录 Passkey
   * Body: { identifier: string, response: any }
   */
  static async verifyPasskeyAuthentication(req: Request, res: Response) {
    try {
      const { identifier, response } = req.body;
      if (!identifier || !response) {
        return res.status(400).json({ success: false, error: "参数不完整" });
      }

      const ip = getClientIP(req);

      // 由于 options 阶段我们已把 challenge 保存到特定的用户上，
      // 此时应该使用 identifier 获取 userID（避免安全风险，建议传 userID 此处简化）
      let userId: string;
      // Lookup by email (lowercased) or username (case-sensitive original sanitized only).
      const raw = String(identifier).trim();
      const emailCandidate = raw.toLowerCase();
      const usernameCandidate = raw.replace(/[^a-zA-Z0-9_-]/g, "");
      const user = await NexaiUserModel.findOne({
        $or: [{ email: emailCandidate }, { username: usernameCandidate }],
      }).lean();

      if (!user) throw Object.assign(new Error("Passkey 登录失败"), { statusCode: 401 });
      userId = user.id;

      const result = await NexaiAuthService.verifyPasskeyAuthentication(userId, response, ip);

      res.json({
        success: true,
        message: "Passkey 登录成功",
        data: {
          user: sanitizeUser(result.user),
          accessToken: result.accessToken,
          refreshToken: result.refreshToken,
        },
      });
    } catch (error: any) {
      const status = errorStatus(error);
      logger.warn("[NexAI] Passkey login verification failed", { error });
      // 保留服务层给的状态码与稳定 code（未知凭据 = 400 + unknown_credential），
      // 否则前端拿不到「去注册通行密钥」的分支依据；仅有「用户不存在」这类 401 不带 code。
      const code = typeof error?.code === "string" && error.code ? error.code : undefined;
      if ([400, 401, 404].includes(status)) {
        return res.status(status).json({ success: false, error: "Passkey 登录失败", ...(code ? { code } : {}) });
      }
      return res.status(status).json({
        success: false,
        error: status < 500 ? clientErrorMessage(error, "登录验证失败", "passkey 登录验证") : "登录验证失败",
      });
    }
  }

  /**
   * POST /api/nexai/auth/passkey/login/discoverable/options
   * 获取 Discoverable（无用户名）Passkey 登录选项
   */
  static async generateDiscoverablePasskeyAuthenticationOptions(req: Request, res: Response) {
    try {
      void req;
      const options = await NexaiAuthService.generateDiscoverablePasskeyAuthenticationOptions();
      res.json({
        success: true,
        data: options,
      });
    } catch (error: any) {
      res.status(error.statusCode || 500).json({
        success: false,
        error: clientErrorMessage(error, "获取 Discoverable 登录选项失败", "generateDiscoverablePasskeyAuthenticationOptions"),
      });
    }
  }

  /**
   * POST /api/nexai/auth/passkey/login/discoverable/verify
   * 验证 Discoverable Passkey 登录
   * Body: { response: any, challenge: string }
   */
  static async verifyDiscoverablePasskeyAuthentication(req: Request, res: Response) {
    try {
      const { response, challenge } = req.body || {};
      if (!response || !challenge) {
        return res.status(400).json({ success: false, error: "参数不完整" });
      }

      const ip = getClientIP(req);
      const result = await NexaiAuthService.verifyDiscoverablePasskeyAuthentication(response, challenge, ip);

      res.json({
        success: true,
        message: "Passkey 登录成功",
        data: {
          user: sanitizeUser(result.user),
          accessToken: result.accessToken,
          refreshToken: result.refreshToken,
        },
      });
    } catch (error: any) {
      const body: any = {
        success: false,
        error: clientErrorMessage(error, "登录验证失败", "passkey 登录验证"),
      };
      if (error.code) {
        body.code = error.code;
      }
      res.status(error.statusCode || 500).json(body);
    }
  }

  /**
   * GET /api/nexai/auth/passkey/signal/options
   * 获取 Credential Manager Signal API 所需的 RP 侧权威状态（需先登录）
   */
  static async getPasskeySignalOptions(req: Request, res: Response) {
    try {
      const userId = req.nexaiUser?.id;
      if (!userId) {
        return res.status(401).json({ success: false, error: "未授权" });
      }

      const signalOptions = await NexaiAuthService.getPasskeySignalOptions(userId);

      res.json({
        success: true,
        data: signalOptions,
      });
    } catch (error: any) {
      res.status(error.statusCode || 500).json({
        success: false,
        error: clientErrorMessage(error, "获取 Passkey Signal 选项失败", "getPasskeySignalOptions"),
      });
    }
  }
}

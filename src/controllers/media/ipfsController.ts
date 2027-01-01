import axios from "axios";
import type { Request, Response } from "express";
import { isAdminRole } from "../../middleware/auth";
import { IPFSService } from "../../services/ipfs/ipfsService";
import { TransactionService } from "../../services/store/transactionService";
import { getClientIP } from "../../utils/ipUtils";
import logger from "../../utils/logger";
import { errorStatus, safeFailureDetails } from "../errorResponse";

const UPLOAD_INPUT_ERRORS = new Set([
  "只支持图片文件格式：JPEG, PNG, GIF, WebP, BMP, SVG",
  "出于安全考虑，已禁止上传 SVG 文件",
  "默认只支持 PNG/JPEG/GIF/WebP/BMP/AVIF/TIFF 图片文件",
  "启用密码保护时必须提供 image_password",
  "问答式密码必须提供 password_question",
]);
const CAPTCHA_ERRORS = new Set(["IPFS上传需要先启用人机验证", "请先完成人机验证", "人机验证失败，请重新验证"]);

function uploadErrorStatus(error: unknown, message: string) {
  if (CAPTCHA_ERRORS.has(message)) return 403;
  if (UPLOAD_INPUT_ERRORS.has(message) || /^文件大小不能超过 \d+(?:\.\d+)?MB$/.test(message)) return 400;
  return errorStatus(error);
}

function isConfigValidationError(message: string): boolean {
  return /^(?:IPFS_UPLOAD_URL|IPFS上传URL|IPFS User-Agent|UA绕过关键字|IMAGE_BED_API_URL|IMAGE_BED_CDN_DOMAIN|IMAGE_BED_STORAGE_DESTINATION|IMAGE_BED_OUTPUT_FORMAT)(?:不能为空|格式无效| 不能为空| 格式无效| 长度不能超过256字符|长度不能超过100字符| 仅允许 local \/ telegram \/ r2| 取值无效| 不是合法 URL| 必须使用 https 协议| 不允许指向内网\/本机地址)$/.test(message);
}

export class IPFSController {
  /**
   * 上传图片到IPFS
   */
  public static async uploadImage(req: Request, res: Response) {
    try {
      const ip = IPFSController.getClientIp(req);

      logger.info("收到IPFS上传请求", {
        ip,
        userAgent: req.headers["user-agent"],
        timestamp: new Date().toISOString(),
      });

      // 检查是否有文件上传
      if (!req.file) {
        return res.status(400).json({
          error: "请选择要上传的图片文件",
        });
      }

      const { buffer, originalname, mimetype } = req.file;

      // 使用事务包装整个上传过程，确保数据一致性
      const result = await TransactionService.executeTransaction(async (_session) => {
        const shortLinkFlag = req.body && req.body.source === "imgupload";
        const userId = (req as any).user?.id || "anonymous";
        const username = (req as any).user?.username || "anonymous";
        const isAdmin = isAdminRole((req as any).user?.role);
        const authenticatedByApiKey = Boolean((req as any).apiKey);
        const authenticatedByOAuth = Boolean((req as any).oauthToken);
        const authenticatedByApiCredential = authenticatedByApiKey || authenticatedByOAuth;

        // 管理员身份直接跳过人机验证（与头像上传 / FBI 上传 / 抽奖 / CDK 同一豁免口径）；
        // API Key / OAuth 是机器凭据，同样不要求人机验证。
        const isDev = process.env.NODE_ENV !== "production";
        const shouldSkipTurnstile = authenticatedByApiCredential || isAdmin;

        if (shouldSkipTurnstile) {
          logger.info("认证上传请求，将跳过Turnstile验证", {
            ip,
            actor: IPFSController.maskLogValue(userId),
            role: isAdmin ? "admin" : "user",
            isAdmin,
            authMode: authenticatedByApiKey ? "api-key" : authenticatedByOAuth ? "oauth" : "session",
            isDev,
            environment: process.env.NODE_ENV || "development",
          });
        }

        // 从请求中提取挑战令牌与人机验证供应商（三家共用一套下发链路）
        const cfToken = req.body.cfToken;
        const captchaProvider = req.body.captchaProvider ?? req.body.captchaType;

        // ImageBed (scdn.io v1.php) 透传参数
        const passwordEnabled =
          req.body.password_enabled === "true" || req.body.password_enabled === true;
        const useLegacyIpfs =
          req.body.useLegacyIpfs === "true" || req.body.useLegacyIpfs === true;

        // 使用IPFS服务上传文件（传递上下文用于管理员豁免Turnstile验证）
        const uploadResult = await IPFSService.uploadFile(
          buffer,
          originalname,
          mimetype,
          {
            shortLink: !!shortLinkFlag,
            userId,
            username,
            outputFormat: typeof req.body.outputFormat === "string" ? req.body.outputFormat : undefined,
            cdnDomain:
              typeof req.body.cdn_domain === "string" && req.body.cdn_domain !== "default"
                ? req.body.cdn_domain
                : undefined,
            storageDestination:
              typeof req.body.storage_destination === "string"
                ? req.body.storage_destination
                : undefined,
            passwordEnabled,
            imagePassword: typeof req.body.image_password === "string" ? req.body.image_password : undefined,
            passwordType: typeof req.body.password_type === "string" ? req.body.password_type : undefined,
            passwordQuestion:
              typeof req.body.password_question === "string" ? req.body.password_question : undefined,
          },
          cfToken,
          {
            clientIp: ip,
            isAdmin,
            isDev,
            shouldSkipTurnstile,
            userAgent: req.headers["user-agent"] || "",
            useLegacyIpfs,
            captchaProvider,
          },
        );

        logger.info("图片上传成功", {
          ip,
          filename: originalname,
          fileSize: buffer.length,
          remoteFilename: uploadResult.filename,
          cid: uploadResult.cid,
          url: uploadResult.url,
          web2url: uploadResult.web2url,
          storageBackend: uploadResult.storageBackend,
        });

        return uploadResult;
      });

      // 返回成功响应
      res.json({
        success: true,
        message: result.message || "图片上传成功",
        data: {
          cid: result.cid,
          url: result.url,
          web2url: result.web2url,
          fileSize: result.fileSize,
          filename: result.filename || originalname,
          shortUrl: result.shortUrl,
          storageBackend: result.storageBackend,
          passwordProtected: result.passwordProtected,
          originalSize: result.originalSize,
          compressedSize: result.compressedSize,
          compressionRatio: result.compressionRatio,
        },
      });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "上传失败";
      const ip = IPFSController.getClientIp(req);

      // 简单记录控制器层错误，详细错误处理已在service层完成
      logger.error("IPFS上传失败", {
        ip,
        error: errorMessage,
        timestamp: new Date().toISOString(),
      });

      // 出网不可达（图床域名多 A 记录 + 本机无 IPv6 路由，见 services/ipfsService.ts 的重试注释）
      // 应归为 503 而不是 500：500 会被当成代码 bug，而这是上游/网络问题，运维该看出网与代理。
      const statusCode = uploadErrorStatus(error, errorMessage);

      res.status(statusCode).json({
        success: false,
        error: statusCode < 500 ? errorMessage : "上传服务暂时不可用，请稍后重试",
        ...(statusCode >= 500 ? { details: safeFailureDetails(error) } : {}),
      });
    }
  }

  /**
   * 获取IPFS配置
   */
  public static async getConfig(req: Request, res: Response) {
    try {
      const ip = IPFSController.getClientIp(req);
      const userId = (req as any).user?.id || "unknown";

      logger.info("获取IPFS配置请求", {
        ip,
        userId,
        timestamp: new Date().toISOString(),
      });

      const ipfsUploadUrl = await IPFSService.getCurrentIPFSUploadURL().catch(() => "");
      const ipfsUa = await IPFSService.getCurrentIPFSUserAgent();
      const bypassUAKeyword = await IPFSService.getCurrentBypassUAKeyword();
      const allowAllFileTypes = await IPFSService.getCurrentAllowAllFileTypes();
      const imageBedApiUrl = await IPFSService.getCurrentImageBedApiUrl();
      const imageBedCdnDomain = await IPFSService.getCurrentImageBedDefaultCdn();
      const imageBedStorageDestination = await IPFSService.getCurrentImageBedDefaultStorage();
      const imageBedOutputFormat = await IPFSService.getCurrentImageBedDefaultOutputFormat();

      res.json({
        success: true,
        data: {
          ipfsUploadUrl,
          ipfsUa,
          bypassUAKeyword,
          allowAllFileTypes,
          imageBedApiUrl,
          imageBedCdnDomain,
          imageBedStorageDestination,
          imageBedOutputFormat,
        },
      });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "获取配置失败";

      logger.error("获取IPFS配置失败", {
        ip: IPFSController.getClientIp(req),
        error: errorMessage,
        timestamp: new Date().toISOString(),
      });

      res.status(500).json({
        success: false,
        error: "获取上传配置失败",
      });
    }
  }

  /**
   * 设置IPFS配置
   */
  public static async setConfig(req: Request, res: Response) {
    try {
      const ip = IPFSController.getClientIp(req);
      const userId = (req as any).user?.id || "unknown";
      const {
        ipfsUploadUrl,
        ipfsUa,
        bypassUAKeyword,
        allowAllFileTypes,
        imageBedApiUrl,
        imageBedCdnDomain,
        imageBedStorageDestination,
        imageBedOutputFormat,
      } = req.body;

      logger.info("设置IPFS配置请求", {
        ip,
        userId,
        ipfsUploadUrl,
        ipfsUa,
        bypassUAKeyword,
        allowAllFileTypes,
        imageBedApiUrl,
        imageBedCdnDomain,
        imageBedStorageDestination,
        imageBedOutputFormat,
        timestamp: new Date().toISOString(),
      });

      // 至少需要提供一个可更新的字段
      const hasNonString = (v: any) => typeof v === "string" && v.trim().length > 0;
      if (
        !hasNonString(ipfsUploadUrl) &&
        !hasNonString(ipfsUa) &&
        !hasNonString(bypassUAKeyword) &&
        typeof allowAllFileTypes !== "boolean" &&
        !hasNonString(imageBedApiUrl) &&
        !hasNonString(imageBedCdnDomain) &&
        !hasNonString(imageBedStorageDestination) &&
        !hasNonString(imageBedOutputFormat)
      ) {
        return res.status(400).json({ success: false, error: "请提供至少一个配置项进行更新" });
      }

      // 更新各项配置
      if (hasNonString(ipfsUploadUrl)) {
        await IPFSService.setIPFSUploadURL(ipfsUploadUrl);
      }
      if (hasNonString(ipfsUa)) {
        await IPFSService.setIPFSUserAgent(ipfsUa);
      }
      if (hasNonString(bypassUAKeyword)) {
        await IPFSService.setBypassUAKeyword(bypassUAKeyword);
      }
      if (typeof allowAllFileTypes === "boolean") {
        await IPFSService.setAllowAllFileTypes(allowAllFileTypes);
      }
      if (hasNonString(imageBedApiUrl)) {
        await IPFSService.setImageBedApiUrl(imageBedApiUrl);
      }
      if (hasNonString(imageBedCdnDomain)) {
        await IPFSService.setImageBedDefaultCdn(imageBedCdnDomain);
      }
      if (hasNonString(imageBedStorageDestination)) {
        await IPFSService.setImageBedDefaultStorage(imageBedStorageDestination);
      }
      if (hasNonString(imageBedOutputFormat)) {
        await IPFSService.setImageBedDefaultOutputFormat(imageBedOutputFormat);
      }

      res.json({
        success: true,
        message: "IPFS配置设置成功",
      });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "设置配置失败";

      logger.error("设置IPFS配置失败", {
        ip: IPFSController.getClientIp(req),
        error: errorMessage,
        timestamp: new Date().toISOString(),
      });

      res.status(isConfigValidationError(errorMessage) ? 400 : 500).json({
        success: false,
        error: isConfigValidationError(errorMessage) ? errorMessage : "设置上传配置失败",
      });
    }
  }

  /**
   * 测试ImageBed/IPFS配置
   */
  public static async testConfig(req: Request, res: Response) {
    try {
      const ip = IPFSController.getClientIp(req);
      const userId = (req as any).user?.id || "unknown";
      const target = (req.query.target as string) || (req.body && req.body.target) || "imagebed";

      logger.info("测试上传配置请求", {
        ip,
        userId,
        target,
        timestamp: new Date().toISOString(),
      });

      if (target === "ipfs") {
        const ipfsUploadUrl = await IPFSService.getCurrentIPFSUploadURL();
        const ipfsUa = await IPFSService.getCurrentIPFSUserAgent();
        const testBuffer = Buffer.from("IPFS配置测试文件", "utf-8");
        const testFilename = "test-ipfs-config.txt";
        const formData = new (require("form-data"))();
        formData.append("file", testBuffer, { filename: testFilename, contentType: "text/plain" });

        const response = await axios.post(
          `${ipfsUploadUrl}?stream-channels=true&pin=false&wrap-with-directory=false&progress=false`,
          formData,
          {
            headers: { ...formData.getHeaders(), "User-Agent": ipfsUa },
            timeout: 10000,
          },
        );

        if (response.data?.Hash) {
          return res.json({
            success: true,
            message: `IPFS配置测试成功，CID: ${response.data.Hash}`,
          });
        }
        throw new Error("IPFS服务返回格式异常");
      }

      // 默认测试 ImageBed（scdn.io v1.php）
      const apiUrl = await IPFSService.getCurrentImageBedApiUrl();
      // 1x1 透明 PNG
      const pngBase64 =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
      const testBuffer = Buffer.from(pngBase64, "base64");
      const formData = new (require("form-data"))();
      formData.append("image", testBuffer, { filename: "test-imagebed.png", contentType: "image/png" });

      const response = await axios.post(apiUrl, formData, {
        headers: { ...formData.getHeaders() },
        timeout: 15000,
        validateStatus: (s: number) => s >= 200 && s < 500,
      });

      const body: any = response.data || {};
      if (body && body.success === true) {
        const url = body.url || body.data?.url || "";
        return res.json({
          success: true,
          message: `ImageBed 配置测试成功，URL: ${url}`,
          data: body.data || null,
        });
      }

      const errMsg = body?.error || body?.message || `HTTP ${response.status}`;
      throw new Error(`ImageBed 返回失败: ${errMsg}`);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "测试配置失败";

      logger.error("测试上传配置失败", {
        ip: IPFSController.getClientIp(req),
        error: errorMessage,
        timestamp: new Date().toISOString(),
      });

      res.status(500).json({
        success: false,
        error: "配置测试失败，请检查配置后重试",
        details: safeFailureDetails(error),
      });
    }
  }

  /**
   * 获取客户端IP地址（使用 ipUtils 统一实现）
   */
  private static getClientIp(req: Request): string {
    return getClientIP(req);
  }

  private static maskLogValue(value: string): string {
    if (!value) return "unknown";
    if (value.length <= 6) return "***";
    return `${value.slice(0, 2)}***${value.slice(-2)}`;
  }
}

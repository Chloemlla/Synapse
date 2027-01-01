import type { Request } from "express";
import https from "node:https";
import http from "node:http";
import logger from "../../utils/logger";
import { shortUrlMigrationService } from "../shortUrlStorage/shortUrlMigrationService";
import { ShortUrlService } from "../shortUrlStorage/shortUrlService";
import { TurnstileService } from "../turnstile/turnstileService";
import { readCaptchaChallenge } from "../turnstile/challenge";
import FormData from "form-data";
import axios from "axios";
import type { ImageBedUploadOptions, IPFSUploadResponse } from "./types";
import {
  normalizeFilename as normalizeFilenameHelper,
  optimizeSVGContent as optimizeSVGContentHelper,
  validateSVGContent as validateSVGContentHelper,
} from "./svgSanitizer";
import {
  getAllowAllFileTypes,
  getBypassUAKeyword,
  getDevSkipTurnstile,
  getImageBedApiUrl,
  getImageBedDefaultCdn,
  getImageBedDefaultOutputFormat,
  getImageBedDefaultStorage,
  getIPFSUploadURL,
  getIPFSUserAgent,
  setAllowAllFileTypes as setAllowAllFileTypesHelper,
  setBypassUAKeyword as setBypassUAKeywordHelper,
  setDevSkipTurnstile as setDevSkipTurnstileHelper,
  setImageBedApiUrl as setImageBedApiUrlHelper,
  setImageBedDefaultCdn as setImageBedDefaultCdnHelper,
  setImageBedDefaultOutputFormat as setImageBedDefaultOutputFormatHelper,
  setImageBedDefaultStorage as setImageBedDefaultStorageHelper,
  setIPFSUploadURL as setIPFSUploadURLHelper,
  setIPFSUserAgent as setIPFSUserAgentHelper,
} from "./settings";

export type { ImageBedUploadOptions, IPFSUploadResponse } from "./types";

export class IPFSService {
  private static readonly IPFS_BACKUP_URL = "https://ipfs.infura.io:5001/api/v0/add"; // 备用IPFS网关
  private static readonly MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB

  private static detectImageMime(fileBuffer: Buffer): string | null {
    if (
      fileBuffer.length >= 8 &&
      fileBuffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    ) {
      return "image/png";
    }
    if (fileBuffer.length >= 3 && fileBuffer[0] === 0xff && fileBuffer[1] === 0xd8 && fileBuffer[2] === 0xff) {
      return "image/jpeg";
    }
    if (
      fileBuffer.length >= 6 &&
      (fileBuffer.subarray(0, 6).equals(Buffer.from("GIF87a", "ascii")) ||
        fileBuffer.subarray(0, 6).equals(Buffer.from("GIF89a", "ascii")))
    ) {
      return "image/gif";
    }
    if (
      fileBuffer.length >= 12 &&
      fileBuffer.subarray(0, 4).equals(Buffer.from("RIFF", "ascii")) &&
      fileBuffer.subarray(8, 12).equals(Buffer.from("WEBP", "ascii"))
    ) {
      return "image/webp";
    }
    if (fileBuffer.length >= 2 && fileBuffer[0] === 0x42 && fileBuffer[1] === 0x4d) {
      return "image/bmp";
    }
    if (
      fileBuffer.length >= 12 &&
      fileBuffer.subarray(4, 8).equals(Buffer.from("ftyp", "ascii")) &&
      ["avif", "avis"].includes(fileBuffer.subarray(8, 12).toString("ascii"))
    ) {
      return "image/avif";
    }
    if (
      fileBuffer.length >= 4 &&
      (fileBuffer.subarray(0, 4).equals(Buffer.from([0x49, 0x49, 0x2a, 0x00])) ||
        fileBuffer.subarray(0, 4).equals(Buffer.from([0x4d, 0x4d, 0x00, 0x2a])))
    ) {
      return "image/tiff";
    }
    return null;
  }

  /**
   * 上传文件到IPFS
   * @param fileBuffer 文件缓冲区
   * @param filename 文件名
   * @param mimetype 文件类型
   * @param options 上传选项
   * @param cfToken Turnstile验证token（可选）
   * @returns IPFS上传响应
   */
  public static async uploadFile(
    fileBuffer: Buffer,
    filename: string,
    mimetype: string,
    options?: { shortLink?: boolean; userId?: string; username?: string } & ImageBedUploadOptions,
    cfToken?: string,
    context?: {
      clientIp?: string;
      isAdmin?: boolean;
      isDev?: boolean;
      shouldSkipTurnstile?: boolean;
      userAgent?: string;
      skipFileTypeCheck?: boolean;
      /** 客户端声明的人机验证供应商（turnstile / hcaptcha / trycap；缺失回落 turnstile）。 */
      captchaProvider?: unknown;
      /** 强制走旧的 IPFS 上传路径（默认 false） */
      useLegacyIpfs?: boolean;
    },
  ): Promise<IPFSUploadResponse> {
    const isProduction = process.env.NODE_ENV === "production";

    if (process.env.NODE_ENV === "test") {
      if (fileBuffer.length > IPFSService.MAX_FILE_SIZE) {
        throw new Error(`文件大小不能超过 ${IPFSService.MAX_FILE_SIZE / 1024 / 1024}MB`);
      }

      const allowedTestImageTypes = new Set([
        "image/jpeg",
        "image/png",
        "image/gif",
        "image/webp",
        "image/bmp",
        "image/svg+xml",
      ]);

      if (!allowedTestImageTypes.has((mimetype || "").toLowerCase())) {
        throw new Error("只支持图片文件格式：JPEG, PNG, GIF, WebP, BMP, SVG");
      }

      return {
        status: "success",
        cid: "test-cid",
        url: "ipfs://test-cid",
        web2url: "https://example.com/ipfs/test-cid",
        fileSize: String(fileBuffer.length),
        gnfd_id: null,
        gnfd_txn: null,
      };
    }

    // 检查UA是否包含绕过关键字
    const bypassUAKeyword = await getBypassUAKeyword();
    const shouldBypassByUA = !isProduction && bypassUAKeyword && context?.userAgent?.includes(bypassUAKeyword);

    // 检查开发环境是否跳过 Turnstile 验证
    const devSkipTurnstile = await getDevSkipTurnstile();

    // 管理员身份直接跳过人机验证（与头像上传 / FBI 上传 / 抽奖 / CDK 同一豁免口径）；
    // 另保留本地开发环境与 UA 绕过两条历史通道。
    const isLocalIp = context?.clientIp ? ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(context.clientIp) : false;
    const shouldSkipTurnstile =
      context?.shouldSkipTurnstile ||
      Boolean(context?.isAdmin) ||
      shouldBypassByUA ||
      (!isProduction && devSkipTurnstile);

    if (shouldBypassByUA) {
      logger.info("[IPFS] 检测到UA包含绕过关键字，跳过Turnstile验证", {
        userAgent: context?.userAgent,
        bypassKeyword: bypassUAKeyword,
      });
    } else if (!isProduction && devSkipTurnstile) {
      logger.info("[IPFS] 开发环境配置跳过Turnstile验证", {
        environment: process.env.NODE_ENV || "development",
        devSkipTurnstile,
      });
    } else if (shouldSkipTurnstile) {
      logger.info("[IPFS] 管理员/已认证请求跳过人机验证", {
        clientIp: context?.clientIp,
        isAdmin: context?.isAdmin,
        isDev: context?.isDev,
        isLocalIp,
        environment: process.env.NODE_ENV || "development",
      });
    } else {
      // 三家供应商共用同一套下发链路：要不要验、验哪家由管理端配置与 captchaProvider 共同决定。
      const captchaPolicy = await TurnstileService.getCaptchaRequestPolicy();
      if (!captchaPolicy.required) {
        logger.warn("[IPFS] 人机验证服务未启用，拒绝公开上传", {
          clientIp: context?.clientIp,
          environment: process.env.NODE_ENV || "development",
        });
        throw new Error("IPFS上传需要先启用人机验证");
      }

      const challenge = readCaptchaChallenge({ captchaToken: cfToken, captchaProvider: context?.captchaProvider });
      if (!challenge.token) {
        throw new Error("请先完成人机验证");
      }

      try {
        const isValid = await TurnstileService.verifyCaptchaChallenge({
          token: challenge.token,
          provider: challenge.provider,
          remoteIp: context?.clientIp,
          userAgent: context?.userAgent,
        });
        if (!isValid) {
          throw new Error("人机验证失败，请重新验证");
        }
        logger.info("[IPFS] 人机验证通过", { provider: challenge.provider });
      } catch (error) {
        logger.error("[IPFS] 人机验证失败:", error instanceof Error ? error.message : String(error));
        throw new Error("人机验证失败，请重新验证");
      }
    }

    // 检查文件大小
    if (fileBuffer.length > IPFSService.MAX_FILE_SIZE) {
      throw new Error(`文件大小不能超过 ${IPFSService.MAX_FILE_SIZE / 1024 / 1024}MB`);
    }

    // 检查文件类型限制（归档上传可跳过检查）
    if (context?.skipFileTypeCheck) {
      logger.info("[IPFS] 跳过文件类型检查（归档上传）", { mimetype, filename });
    } else {
      // 安全策略：禁止 SVG（可能包含可执行内容）
      const lower = (mimetype || "").toLowerCase();
      const isSvgMime = lower === "image/svg+xml" || lower === "image/svg";
      const isSvgExt = (filename || "").toLowerCase().endsWith(".svg");
      if (isSvgMime || isSvgExt) {
        throw new Error("出于安全考虑，已禁止上传 SVG 文件");
      }

      const allowAllFileTypes = await getAllowAllFileTypes();
      if (!allowAllFileTypes) {
        // 默认只允许可通过文件签名识别的图片文件，不能只信客户端 MIME/扩展名。
        const detectedMime = IPFSService.detectImageMime(fileBuffer);
        if (!detectedMime) {
          throw new Error("默认只支持 PNG/JPEG/GIF/WebP/BMP/AVIF/TIFF 图片文件");
        }
        if (lower && lower.startsWith("image/") && lower !== detectedMime) {
          logger.warn("[IPFS] 客户端MIME与文件内容不一致，已使用文件签名结果", {
            declaredMime: mimetype,
            detectedMime,
            filename,
          });
        }
        mimetype = detectedMime;
        logger.info("[IPFS] 允许上传图片文件", { mimetype, filename });
      } else {
        logger.info("[IPFS] 允许上传任意文件类型", { mimetype, filename });
      }
    }

    // 规范化文件名，特别是SVG文件
    const normalizedFilename = normalizeFilenameHelper(filename, mimetype);
    logger.info(`[IPFS] 原始文件名: ${filename}, 规范化后: ${normalizedFilename}`);

    // 如果规范化后的文件名有问题，使用原始文件名
    const finalFilename = normalizedFilename && normalizedFilename !== ".svg" ? normalizedFilename : filename;

    // 图片走 ImageBed（scdn.io v1.php）；SVG / 归档 / 显式强制时仍走旧 IPFS
    const lowerMime = (mimetype || "").toLowerCase();
    const isSvg = lowerMime === "image/svg+xml" || finalFilename.toLowerCase().endsWith(".svg");
    const isImageBedSupported = lowerMime.startsWith("image/") && !isSvg;
    const shouldUseImageBed = isImageBedSupported && !context?.useLegacyIpfs && !context?.skipFileTypeCheck;

    if (shouldUseImageBed) {
      return await IPFSService.uploadToImageBed(fileBuffer, finalFilename, mimetype, options);
    }

    // 如果是SVG文件，验证和优化文件内容
    if (mimetype.toLowerCase() === "image/svg+xml" || filename.toLowerCase().endsWith(".svg")) {
      logger.info(`[IPFS] 检测到SVG文件，进行安全验证和优化: ${filename}`);
      await validateSVGContentHelper(fileBuffer);
      // 优化SVG内容
      fileBuffer = Buffer.from(await optimizeSVGContentHelper(fileBuffer.toString("utf-8")));
    }
    return await IPFSService.uploadFileInternal(fileBuffer, finalFilename, mimetype, options, cfToken);
  }

  /**
   * 通过 ImageBed (scdn.io v1.php) 上传图片
   */
  private static async uploadToImageBed(
    fileBuffer: Buffer,
    filename: string,
    mimetype: string,
    options?: { shortLink?: boolean; userId?: string; username?: string } & ImageBedUploadOptions,
  ): Promise<IPFSUploadResponse> {
    const apiUrl = await getImageBedApiUrl();
    const cdnDomain = options?.cdnDomain || (await getImageBedDefaultCdn()) || undefined;
    const storageDestination = options?.storageDestination || (await getImageBedDefaultStorage()) || undefined;
    const outputFormat = options?.outputFormat || (await getImageBedDefaultOutputFormat()) || undefined;

    const formData = new FormData();
    // 注意：ImageBed API 字段名为 image
    formData.append("image", fileBuffer, { filename, contentType: mimetype });
    if (outputFormat) formData.append("outputFormat", outputFormat);
    if (cdnDomain) formData.append("cdn_domain", cdnDomain);
    if (storageDestination) formData.append("storage_destination", storageDestination);
    if (options?.passwordEnabled) {
      if (!options.imagePassword) {
        throw new Error("启用密码保护时必须提供 image_password");
      }
      formData.append("password_enabled", "true");
      formData.append("image_password", options.imagePassword);
      if (options.passwordType) {
        formData.append("password_type", options.passwordType);
        if (options.passwordType === "qa") {
          if (!options.passwordQuestion) {
            throw new Error("问答式密码必须提供 password_question");
          }
          formData.append("password_question", options.passwordQuestion);
        }
      }
    }

    logger.info("[ImageBed] 上传图片", {
      apiUrl,
      filename,
      mimetype,
      size: fileBuffer.length,
      cdnDomain,
      storageDestination,
      outputFormat,
      passwordProtected: !!options?.passwordEnabled,
    });

    let response: any;
    // 出网抖动兜底（2026-10-02 生产实测）：图床域名的 DNS 同时返回多个 A 记录 + 一个 AAAA，
    // 而容器里只有 `lo` 的 IPv6 路由，一次尝试命中坏 IP 就整次上传失败，且错误直接冒成 500。
    // 这里做两件事：
    //   1. 强制 IPv4（family: 4）—— 宿主机无 IPv6 出网时不必先撞 IPv6 再猜；
    //   2. 网络层失败重试一次（重新解析 DNS，缓存不好的那条 A 记录就跳过了）；
    //      只重试「没拿到 HTTP 响应」的错，收到 4xx/5xx 属于业务返回，交给下面的 success 判定。
    const uploadAttempt = async (): Promise<any> =>
      axios.post(apiUrl, formData, {
        headers: { ...formData.getHeaders() },
        timeout: 60000,
        // G7-17: bounded response/request bodies instead of Infinity.
        maxContentLength: 2 * 1024 * 1024,
        maxBodyLength: 8 * 1024 * 1024,
        validateStatus: (s: number) => s >= 200 && s < 500, // 让上层根据 success 字段判断
        httpsAgent: new https.Agent({ family: 4, keepAlive: false }),
        httpAgent: new http.Agent({ family: 4, keepAlive: false }),
      });

    const isNetworkError = (err: unknown): boolean => {
      const code = (err as { code?: string } | undefined)?.code || "";
      return [
        "ETIMEDOUT",
        "ECONNRESET",
        "ECONNREFUSED",
        "ENETUNREACH",
        "EHOSTUNREACH",
        "EAI_AGAIN",
        "ENOTFOUND",
        "EPIPE",
      ].includes(code);
    };

    try {
      try {
        response = await uploadAttempt();
      } catch (firstError) {
        if (!isNetworkError(firstError)) throw firstError;
        logger.warn("[ImageBed] 首次上传失败，重试一次", {
          code: (firstError as { code?: string })?.code,
          msg: firstError instanceof Error ? firstError.message : String(firstError),
        });
        await new Promise((resolve) => setTimeout(resolve, 800));
        response = await uploadAttempt();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error("[ImageBed] 请求失败", { msg, code: (err as { code?: string })?.code });
      // 出网不可达与服务端拒绝分开措辞：前者要运维看出网/代理，后者要看图床自己的报错。
      const detail = isNetworkError(err)
        ? `图床服务不可达（出网失败 ${(err as { code?: string })?.code || ""}）：${msg}`
        : msg;
      const uploadError = new Error(`ImageBed 上传失败: ${detail}`);
      (uploadError as Error & { statusCode?: number }).statusCode = isNetworkError(err) ? 503 : 502;
      throw uploadError;
    }

    const body: any = response?.data || {};
    if (!body || body.success !== true) {
      const errMsg = body?.error || body?.message || `HTTP ${response?.status}`;
      logger.error("[ImageBed] 上传返回失败", { status: response?.status, body });
      throw new Error(`ImageBed 上传失败: ${errMsg}`);
    }

    const data = body.data || {};
    const finalUrl: string = body.url || data.url || "";
    const remoteFilename: string = data.filename || filename;
    const storageBackend: string | undefined = data.storage_backend;
    const originalSize: number | undefined =
      typeof data.original_size === "number" ? data.original_size : undefined;
    const compressedSize: number | undefined =
      typeof data.compressed_size === "number" ? data.compressed_size : undefined;
    const compressionRatio: number | undefined =
      typeof data.compression_ratio === "number" ? data.compression_ratio : undefined;
    const isProtected = /\/p\//.test(finalUrl);
    const message: string | undefined = data.message || body.message;

    // 用文件名（不含扩展名）作为 cid，兼容旧字段
    const cidLike = remoteFilename ? remoteFilename.replace(/\.[^/.]+$/, "") : "";

    let shortUrl = "";
    if (options?.shortLink && finalUrl) {
      try {
        const fixedTarget = shortUrlMigrationService.fixTargetUrlBeforeSave(finalUrl);
        shortUrl = await ShortUrlService.createShortUrl(
          fixedTarget,
          options.userId || "admin",
          options.username || "admin",
        );
        logger.info("[ImageBed][ShortLink] 短链创建成功", { target: fixedTarget });
      } catch (err) {
        logger.error("[ImageBed][ShortLink] 短链创建失败", {
          target: finalUrl,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    logger.info("[ImageBed] 上传成功", {
      url: finalUrl,
      remoteFilename,
      storageBackend,
      originalSize,
      compressedSize,
      compressionRatio,
      isProtected,
      message,
    });

    return {
      status: "success",
      cid: cidLike,
      url: finalUrl,
      web2url: finalUrl,
      fileSize: (compressedSize ?? originalSize ?? fileBuffer.length).toString(),
      gnfd_id: null,
      gnfd_txn: null,
      shortUrl,
      filename: remoteFilename,
      storageBackend,
      passwordProtected: isProtected,
      originalSize,
      compressedSize,
      compressionRatio,
      message,
    };
  }

  /**
   * 备用IPFS上传方案
   */
  private static async uploadToBackup(
    fileBuffer: Buffer,
    filename: string,
    mimetype: string,
    _options?: { shortLink?: boolean; userId?: string; username?: string },
    _cfToken?: string,
  ): Promise<IPFSUploadResponse> {
    // 规范化文件名
    const normalizedFilename = normalizeFilenameHelper(filename, mimetype);
    logger.info(`[IPFS] 使用备用方案上传: ${normalizedFilename}`);

    try {
      const formData = new FormData();
      formData.append("file", fileBuffer, {
        filename: normalizedFilename,
        contentType: mimetype,
      });

      const response = await require("axios").post(IPFSService.IPFS_BACKUP_URL, formData, {
        headers: {
          ...formData.getHeaders(),
        },
        timeout: 45000, // 备用服务可能需要更长时间
        // G7-17: bounded response/request bodies.
        maxContentLength: 8 * 1024 * 1024,
        maxBodyLength: 8 * 1024 * 1024,
      });

      // 备用服务返回格式可能不同，需要适配
      const cid = response.data.Hash;
      const web2url = `https://ipfs.io/ipfs/${cid}`;

      logger.info(`[IPFS] 备用方案上传成功: ${normalizedFilename}, CID: ${cid}`);

      return {
        status: "success",
        cid,
        url: `ipfs://${cid}`,
        web2url,
        fileSize: fileBuffer.length.toString(),
        gnfd_id: null,
        gnfd_txn: null,
      };
    } catch (error: unknown) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error(`[IPFS] 备用方案失败: ${errorMessage}`);
      throw new Error(`备用IPFS服务也失败: ${errorMessage}`);
    }
  }

  /**
   * 内部上传方法，包含重试逻辑
   */
  private static async uploadFileInternal(
    fileBuffer: Buffer,
    filename: string,
    mimetype: string,
    options?: { shortLink?: boolean; userId?: string; username?: string },
    cfToken?: string,
  ): Promise<IPFSUploadResponse> {
    const MAX_RETRIES = 2;
    let lastError: any = null;

    // 预先获取IPFS配置，避免在循环中重复获取
    let ipfsUploadUrl: string;
    let ipfsUserAgent: string;
    try {
      ipfsUploadUrl = await getIPFSUploadURL();
      ipfsUserAgent = await getIPFSUserAgent();
    } catch (configError) {
      logger.error(
        "[IPFS] 获取IPFS配置失败:",
        configError instanceof Error ? configError.message : String(configError),
      );
      throw new Error("IPFS服务配置未设置，请联系管理员配置IPFS_UPLOAD_URL");
    }

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      try {
        logger.info(`[IPFS] 尝试上传文件 (第${attempt + 1}次): ${filename}`);

        // 从ipfsUploadUrl提取origin和检测是否为特殊域名
        const ipfsUrlObj = new URL(ipfsUploadUrl);
        const origin = `${ipfsUrlObj.protocol}//${ipfsUrlObj.host}`;
        // 安全的域名检查：精确匹配或有效子域名
        const isCrossbellRelay =
          ipfsUrlObj.hostname === "ipfs-relay.crossbell.io" || ipfsUrlObj.hostname.endsWith(".ipfs-relay.crossbell.io");

        // 创建FormData
        const formData = new FormData();

        // 对 ipfs-relay.crossbell.io 使用特殊的格式
        if (isCrossbellRelay) {
          logger.info(`[IPFS] 检测到 Crossbell Relay 域名，使用专用上传格式`);
          // Crossbell Relay 需要明确指定 filename 和 Content-Type header
          formData.append("file", fileBuffer, {
            filename: filename,
            contentType: mimetype,
            knownLength: fileBuffer.length,
          });
        } else {
          // 标准格式
          formData.append("file", fileBuffer, {
            filename,
            contentType: mimetype,
          });
        }

        // 构建请求配置
        let requestUrl = ipfsUploadUrl;
        const requestConfig: any = {
          headers: {
            ...formData.getHeaders(),
            "User-Agent": ipfsUserAgent,
          },
          timeout: 30000, // 30秒超时
        };

        // 根据域名调整请求配置
        if (isCrossbellRelay) {
          logger.info(`[IPFS] Crossbell Relay 请求配置:`, {
            url: requestUrl,
            filename: filename,
            mimetype: mimetype,
            size: fileBuffer.length,
          });
        } else {
          // 其他 IPFS 网关使用标准参数
          requestUrl = `${ipfsUploadUrl}?stream-channels=true&pin=false&wrap-with-directory=false&progress=false`;
          requestConfig.headers.Origin = origin;
        }

        // 发送请求到IPFS
        const response = await require("axios").post(requestUrl, formData, {
          ...requestConfig,
          // G7-17: bounded response/request bodies.
          maxContentLength: 8 * 1024 * 1024,
          maxBodyLength: 8 * 1024 * 1024,
        });

        // 根据域名适配不同的响应格式
        let cid: string;
        let web2url: string;
        let fileSize: string;

        if (isCrossbellRelay) {
          cid = response.data.cid || "";
          web2url = response.data.web2url || `https://ipfs.crossbell.io/ipfs/${cid}`;
          fileSize = response.data.fileSize || fileBuffer.length.toString();
          logger.info(`[IPFS] Crossbell Relay 上传成功: ${filename}, CID: ${cid}, 文件大小: ${fileSize} bytes`);
        } else {
          cid = response.data.Hash || "";
          web2url = `https://ipfs.chloemlla.com/ipfs/${cid}`;
          fileSize = response.data.Size || fileBuffer.length.toString();
          logger.info(`[IPFS] 标准 IPFS 上传成功: ${filename}, CID: ${cid}, 文件大小: ${fileSize} bytes`);
        }

        logger.info(`[IPFS] API响应:`, response.data);

        // 构建标准化的响应格式
        const uploadResponse = {
          status: "success",
          cid,
          url: `ipfs://${cid}`,
          web2url,
          fileSize,
          gnfd_id: null,
          gnfd_txn: null,
        };

        // 上传成功后生成短链（仅当 options.shortLink 为 true 时）
        let shortUrl = "";
        if (options?.shortLink && web2url) {
          try {
            const fixedTarget = shortUrlMigrationService.fixTargetUrlBeforeSave(web2url);
            shortUrl = await ShortUrlService.createShortUrl(
              fixedTarget,
              options.userId || "admin",
              options.username || "admin",
            );

            logger.info("[ShortLink] 短链创建成功", {
              target: fixedTarget,
              userId: options.userId,
              username: options.username,
            });
          } catch (err) {
            logger.error("[ShortLink] 短链创建失败", {
              target: web2url,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }
        return { ...uploadResponse, shortUrl };
      } catch (error: unknown) {
        lastError = error;
        const errorMessage = error instanceof Error ? error.message : String(error);
        const statusCode = (error as any)?.response?.status;

        if (statusCode === 403) {
          try {
            const fullUrl = `${ipfsUploadUrl}?stream-channels=true&pin=false&wrap-with-directory=false&progress=false`;
            const curlCommand = IPFSService.generateCurlCommand(fullUrl, ipfsUserAgent, filename, mimetype);

            logger.error(`[IPFS] 403错误 - 详细调试信息 (第${attempt + 1}次): ${filename}`, {
              error: errorMessage,
              statusCode,
              attempt: attempt + 1,
              maxRetries: MAX_RETRIES,
              requestDetails: {
                ipfsUploadUrl,
                ipfsUserAgent,
                filename,
                mimetype,
                fileSize: fileBuffer.length,
                fullUrl,
                queryParams: {
                  "stream-channels": "true",
                  pin: "false",
                  "wrap-with-directory": "false",
                  progress: "false",
                },
              },
              curlCommand,
              timestamp: new Date().toISOString(),
            });
          } catch (debugError) {
            logger.error(`[IPFS] 403错误 - 无法生成调试信息 (第${attempt + 1}次): ${filename}`, {
              error: errorMessage,
              statusCode,
              attempt: attempt + 1,
              maxRetries: MAX_RETRIES,
              debugError: debugError instanceof Error ? debugError.message : String(debugError),
              timestamp: new Date().toISOString(),
            });
          }
        } else {
          logger.error(`[IPFS] 上传失败 (第${attempt + 1}次): ${filename}`, {
            error: errorMessage,
            statusCode,
            attempt: attempt + 1,
            maxRetries: MAX_RETRIES,
          });
        }

        if (statusCode === 503 || statusCode === 500) {
          logger.warn(`[IPFS] 主服务不可用 (${statusCode})，尝试备用方案`);
          try {
            return await IPFSService.uploadToBackup(fileBuffer, filename, mimetype, options, cfToken);
          } catch (backupError) {
            logger.error(
              `[IPFS] 备用方案也失败: ${backupError instanceof Error ? backupError.message : String(backupError)}`,
            );
            lastError = new Error(`IPFS服务暂时不可用，请稍后重试。错误详情: ${errorMessage}`);
          }
        }

        if (attempt < MAX_RETRIES) {
          const delay = (attempt + 1) * 2000;
          logger.info(`[IPFS] ${delay}ms后重试上传`);
          await new Promise((res) => setTimeout(res, delay));
        }
      }
    }

    const finalError = lastError instanceof Error ? lastError.message : String(lastError);
    logger.error(`[IPFS] 所有上传尝试都失败: ${filename}`, { finalError });
    throw new Error(`IPFS上传失败: ${finalError}`);
  }

  public static async setIPFSUploadURL(url: string): Promise<boolean> {
    return await setIPFSUploadURLHelper(url);
  }

  public static async setIPFSUserAgent(userAgent: string): Promise<boolean> {
    return await setIPFSUserAgentHelper(userAgent);
  }

  public static async getCurrentIPFSUploadURL(): Promise<string> {
    try {
      return await getIPFSUploadURL();
    } catch (error) {
      logger.error("[IPFS] 获取当前IPFS配置失败:", error instanceof Error ? error.message : String(error));
      throw new Error("IPFS_UPLOAD_URL配置未设置，请先使用setIPFSUploadURL方法设置配置");
    }
  }

  public static async getCurrentIPFSUserAgent(): Promise<string> {
    return await getIPFSUserAgent();
  }

  public static async setBypassUAKeyword(keyword: string): Promise<boolean> {
    return await setBypassUAKeywordHelper(keyword);
  }

  public static async setAllowAllFileTypes(allowAll: boolean): Promise<boolean> {
    return await setAllowAllFileTypesHelper(allowAll);
  }

  public static async getCurrentBypassUAKeyword(): Promise<string | null> {
    return await getBypassUAKeyword();
  }

  public static async getCurrentAllowAllFileTypes(): Promise<boolean> {
    return await getAllowAllFileTypes();
  }

  public static async setDevSkipTurnstile(skipTurnstile: boolean): Promise<boolean> {
    return await setDevSkipTurnstileHelper(skipTurnstile);
  }

  public static async getCurrentDevSkipTurnstile(): Promise<boolean> {
    return await getDevSkipTurnstile();
  }

  public static async getCurrentImageBedApiUrl(): Promise<string> {
    return await getImageBedApiUrl();
  }

  public static async getCurrentImageBedDefaultCdn(): Promise<string | null> {
    return await getImageBedDefaultCdn();
  }

  public static async getCurrentImageBedDefaultStorage(): Promise<string | null> {
    return await getImageBedDefaultStorage();
  }

  public static async getCurrentImageBedDefaultOutputFormat(): Promise<string | null> {
    return await getImageBedDefaultOutputFormat();
  }

  public static async setImageBedApiUrl(url: string): Promise<boolean> {
    return await setImageBedApiUrlHelper(url);
  }

  public static async setImageBedDefaultCdn(domain: string): Promise<boolean> {
    return await setImageBedDefaultCdnHelper(domain);
  }

  public static async setImageBedDefaultStorage(dest: string): Promise<boolean> {
    return await setImageBedDefaultStorageHelper(dest);
  }

  public static async setImageBedDefaultOutputFormat(fmt: string): Promise<boolean> {
    return await setImageBedDefaultOutputFormatHelper(fmt);
  }

  /**
   * 生成curl命令用于调试IPFS上传请求
   */
  private static generateCurlCommand(url: string, userAgent: string, filename: string, mimetype: string): string {
    const urlObj = new URL(url);
    const origin = `${urlObj.protocol}//${urlObj.host}`;

    return [
      "curl -X POST",
      `'${url}'`,
      `-H 'User-Agent: ${userAgent}'`,
      `-H 'accept-language: zh-CN,zh;q=0.9,en;q=0.8'`,
      `-H 'origin: ${origin}'`,
      `-H 'priority: u=1, i'`,
      `-H 'referer: ${origin}/'`,
      `-H 'sec-ch-ua: "Not;A=Brand";v="99", "Google Chrome";v="139", "Chromium";v="139"'`,
      `-H 'sec-ch-ua-mobile: ?0'`,
      `-H 'sec-ch-ua-platform: "Windows"'`,
      `-H 'sec-fetch-dest: empty'`,
      `-H 'sec-fetch-mode: cors'`,
      `-H 'sec-fetch-site: same-origin'`,
      `-F 'file=@"${filename}";filename="${filename}";headers="Content-Type: ${mimetype}"'`,
    ].join(" ");
  }

  /**
   * 从Express请求中提取文件信息
   * @param req Express请求对象
   * @returns 文件信息
   */
  public static extractFileFromRequest(req: Request): {
    buffer: Buffer;
    filename: string;
    mimetype: string;
  } {
    const file = (req as any).file;

    if (!file) {
      throw new Error("未找到上传的文件");
    }

    return {
      buffer: file.buffer,
      filename: file.originalname,
      mimetype: file.mimetype,
    };
  }
}

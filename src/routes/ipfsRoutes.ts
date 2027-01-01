import express from "express";
import { requireAdminScope } from "../middleware/adminScope";
import mongoose from "mongoose";
import multer from "multer";
import { IPFSController } from "../controllers/media/ipfsController";
import { apiKeyAuth } from "../middleware/apiKeyAuth";
import { auditLog } from "../middleware/auditLog";
import { authenticateAdmin, authenticateSuperAdmin } from "../middleware/auth";
import { optionalAuthenticateToken } from "../middleware/optionalAuthenticateToken";
import { requireFeatureConsentForAuthenticatedUser } from "../middleware/featureConsent";
import { waitForConnection } from "../services/infra/mongoService";
import logger from "../utils/logger";
import { createLimiter } from "../middleware/routeLimiters";
import { getClientIP } from "../utils/ipUtils";

const router = express.Router();
const ipfsApiKeyAuth = apiKeyAuth("ipfs", { required: false });

// 配置multer中间件用于文件上传
const upload = multer({
  storage: multer.memoryStorage(), // 将文件存储在内存中
  limits: {
    fileSize: 5 * 1024 * 1024, // 限制文件大小为5MB
    files: 1, // 只允许上传一个文件
  },
  fileFilter: (_req, file, cb) => {
    // 安全策略：直接拒绝 SVG 文件（mime 或扩展名）
    const mime = (file.mimetype || "").toLowerCase();
    const name = (file.originalname || "").toLowerCase();
    if (mime === "image/svg+xml" || mime === "image/svg" || name.endsWith(".svg")) {
      return cb(new Error("出于安全考虑，已禁止上传 SVG 文件"));
    }
    // 其他文件类型限制由 IPFS_ALLOW_ALL_FILE_TYPES 在服务层动态处理
    cb(null, true);
  },
});

// 图片上传限速：每IP每分钟最多10次
const uploadLimiter = createLimiter({
  name: "ipfsUpload",
  profile: "sensitive",
  category: "public-api",
  max: 30,
  message: "上传过于频繁，请稍后再试",
});

// 短链跳转限速：每IP每分钟最多60次
const shortlinkLimiter = createLimiter({
  name: "ipfsShortlink",
  profile: "relaxed",
  category: "public-api",
  message: "访问过于频繁，请稍后再试",
});

// IPFS 配置读写限速（管理员）
const settingsLimiter = createLimiter({
  name: "ipfsSettings",
  profile: "admin",
  category: "admin",
  message: "IPFS 配置操作过于频繁，请稍后再试",
});

/**
 * @openapi
 * /api/ipfs/upload:
 *   post:
 *     summary: 上传图片到IPFS
 *     description: 将图片文件上传到IPFS网络，返回可访问的URL
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               file:
 *                 type: string
 *                 format: binary
 *                 description: 要上传的图片文件
 *     responses:
 *       200:
 *         description: 上传成功
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   description: 是否成功
 *                 message:
 *                   type: string
 *                   description: 成功消息
 *                 data:
 *                   type: object
 *                   properties:
 *                     cid:
 *                       type: string
 *                       description: IPFS内容标识符
 *                     url:
 *                       type: string
 *                       description: IPFS协议URL
 *                     web2url:
 *                       type: string
 *                       description: 可直接访问的HTTP URL
 *                     fileSize:
 *                       type: string
 *                       description: 文件大小
 *                     filename:
 *                       type: string
 *                       description: 原始文件名
 *       400:
 *         description: 请求错误
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 error:
 *                   type: string
 *                   description: 错误信息
 *       500:
 *         description: 服务器错误
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   description: 是否成功
 *                 error:
 *                   type: string
 *                   description: 错误信息
 */
// 公开上传路径上先做一次「可选会话解析」：已登录用户（尤其是管理员）能被识别出身份，
// 管理员随后在控制器里直接豁免人机验证；匿名/API Key 通道行为不变。
router.post(
  "/upload",
  optionalAuthenticateToken,
  ipfsApiKeyAuth,
  // 匿名上传（Turnstile 通道）保持原行为；已认证用户必须满足自己账号下的同意状态。
  requireFeatureConsentForAuthenticatedUser("ipfs-upload"),
  uploadLimiter,
  upload.single("file"),
  IPFSController.uploadImage,
);

/**
 * @openapi
 * /api/ipfs/settings:
 *   get:
 *     summary: 获取IPFS配置
 *     description: 获取当前IPFS上传URL与User-Agent配置
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: 获取配置成功
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   description: 是否成功
 *                 data:
 *                   type: object
 *                   properties:
 *                     ipfsUploadUrl:
 *                       type: string
 *                       description: IPFS上传URL
 *                     ipfsUa:
 *                       type: string
 *                       description: IPFS上传User-Agent
 *                     bypassUAKeyword:
 *                       type: string
 *                       description: UA绕过Turnstile验证的关键字
 *                       nullable: true
 *                     allowAllFileTypes:
 *                       type: boolean
 *                       description: 是否允许上传所有文件类型
 *       401:
 *         description: 未授权
 *       500:
 *         description: 服务器错误
 */
router.get("/settings", settingsLimiter, authenticateAdmin, requireAdminScope, IPFSController.getConfig);

/**
 * @openapi
 * /api/ipfs/settings:
 *   post:
 *     summary: 设置IPFS配置
 *     description: 设置IPFS上传URL与User-Agent配置（至少提供其一）
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               ipfsUploadUrl:
 *                 type: string
 *                 description: IPFS上传URL
 *                 example: "https://ipfs-webui.chloemlla.com/api/v0/add"
 *               ipfsUa:
 *                 type: string
 *                 description: IPFS上传User-Agent
 *                 example: "Synapse-IPFS-Uploader/1.0 (+https://example.com)"
 *               bypassUAKeyword:
 *                 type: string
 *                 description: UA绕过Turnstile验证的关键字
 *                 example: "BYPASS_TURNSTILE"
 *               allowAllFileTypes:
 *                 type: boolean
 *                 description: 是否允许上传所有文件类型（true=允许任意文件，false=仅允许图片）
 *                 example: false
 *     responses:
 *       200:
 *         description: 设置配置成功
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   description: 是否成功
 *                 message:
 *                   type: string
 *                   description: 成功消息
 *       400:
 *         description: 请求错误
 *       401:
 *         description: 未授权
 *       500:
 *         description: 服务器错误
 */
router.post(
  "/settings",
  settingsLimiter,
  authenticateSuperAdmin,
  auditLog({ module: "ipfs", action: "ipfs.settings.set" }),
  IPFSController.setConfig,
);

/**
 * @openapi
 * /api/ipfs/settings/test:
 *   post:
 *     summary: 测试IPFS配置
 *     description: 测试当前IPFS配置是否有效
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: 测试结果
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   description: 是否成功
 *                 message:
 *                   type: string
 *                   description: 测试结果消息
 *       401:
 *         description: 未授权
 *       500:
 *         description: 服务器错误
 */
router.post(
  "/settings/test",
  settingsLimiter,
  authenticateSuperAdmin,
  auditLog({ module: "ipfs", action: "ipfs.settings.test" }),
  IPFSController.testConfig,
);

// 短链跳转路由 - 必须放在最后，避免与其他路由冲突
router.get("/:code", shortlinkLimiter, async (req, res) => {
  const code = req.params.code;
  const ip = getClientIP(req);
  if (!code) {
    logger.warn("[ShortLink] 缺少短链码", { ip, code });
    return res.status(400).send("缺少短链码");
  }
  try {
    // 请求只等候驱动恢复连接，避免并发请求各自重建连接池。
    if (mongoose.connection.readyState !== 1) {
      if (!(await waitForConnection(5000))) {
        return res.status(503).send("短链服务暂不可用，请稍后重试");
      }
    }
    const ShortUrlModel = mongoose.models.ShortUrl || mongoose.model("ShortUrl");
    logger.info("[ShortLink] 查询短链", { code, model: ShortUrlModel.modelName });
    const record = await ShortUrlModel.findOne({ code });
    logger.debug("[ShortLink] 查询结果", { code, found: Boolean(record) });
    if (!record) {
      logger.warn("[ShortLink] 短链不存在", { ip, code });
      return res.status(404).send("短链不存在");
    }
    logger.debug("[ShortLink] 短链跳转", { ip, code });
    res.redirect(301, record.target); // 永久重定向
  } catch (err) {
    logger.error("[ShortLink] 短链跳转异常", { ip, code, error: err });
    res.status(500).send("短链跳转异常");
  }
});

export default router;

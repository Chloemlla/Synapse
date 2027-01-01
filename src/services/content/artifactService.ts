/**
 * Artifact 服务层
 * 处理 artifacts 分享功能的业务逻辑
 */

import crypto from "node:crypto";
import bcrypt from "bcrypt";
import { ArtifactModel, ArtifactVersionModel, ArtifactViewModel, type IArtifact } from "../../models/artifactModel";
import logger from "../../utils/logger";

// ========== 工具函数 ==========

type ArtifactVisibility = "public" | "private" | "password";

const SUPPORTED_CONTENT_TYPES = new Set(["html", "code", "markdown", "mermaid", "text", "json", "svg", "latex", "csv", "xml"]);
const DEFAULT_MAX_ARTIFACT_CONTENT_BYTES = 5 * 1024 * 1024;
// 列表分页上限（对齐仓库通用 100 档：coinFlipService/auditLogService/crashReportQuery）。
const MAX_LIST_LIMIT = 100;

function getMaxArtifactContentBytes(): number {
  const parsed = Number(process.env.NEXAI_ARTIFACT_MAX_CONTENT_BYTES);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_ARTIFACT_CONTENT_BYTES;
}

function generateShortId(length = 12): string {
  const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const charsLength = chars.length;
  const maxByteValue = 256 - (256 % charsLength);
  let result = "";

  while (result.length < length) {
    const bytes = crypto.randomBytes(length - result.length + 5);
    for (let i = 0; i < bytes.length && result.length < length; i++) {
      if (bytes[i] < maxByteValue) {
        result += chars[bytes[i] % charsLength];
      }
    }
  }

  return result;
}

/** 计算内容哈希 */
function calculateContentHash(content: string): string {
  return crypto.createHash("sha256").update(content).digest("hex");
}

/** 解码 base64 内容 */
function decodeContent(content: string): string {
  const compactContent = content.replace(/\s+/g, "");
  if (!compactContent || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(compactContent)) {
    return content;
  }

  let normalized = compactContent.replace(/-/g, "+").replace(/_/g, "/");
  const padding = normalized.length % 4;
  if (padding === 1) {
    return content;
  }
  if (padding > 0) {
    normalized += "=".repeat(4 - padding);
  }

  try {
    const decoded = Buffer.from(normalized, "base64").toString("utf-8");
    const reencoded = Buffer.from(decoded, "utf-8").toString("base64").replace(/=+$/, "");
    const normalizedWithoutPadding = normalized.replace(/=+$/, "");

    return reencoded === normalizedWithoutPadding ? decoded : content;
  } catch {
    return content; // 如果不是 base64,直接返回
  }
}

function normalizeContentType(contentType: string): string {
  const normalized = String(contentType || "").trim().toLowerCase();
  if (!SUPPORTED_CONTENT_TYPES.has(normalized)) {
    throw new Error("不支持的 Artifact 内容类型");
  }

  return normalized;
}

function normalizeVisibility(visibility?: string): ArtifactVisibility {
  if (!visibility) return "public";

  const normalized = String(visibility).trim().toLowerCase();
  if (normalized === "public" || normalized === "private" || normalized === "password") {
    return normalized;
  }

  throw new Error("不支持的 Artifact 可见性");
}

function normalizeTags(tags?: string[] | string): string[] {
  const values = Array.isArray(tags) ? tags : typeof tags === "string" ? tags.split(",") : [];

  return values
    .map((tag) => String(tag).trim())
    .filter(Boolean)
    .slice(0, 20);
}

// ========== 服务类 ==========

export class ArtifactService {
  /**
   * 创建 Artifact
   */
  static async createArtifact(params: {
    userId: string;
    title: string;
    contentType: string;
    content: string; // base64 编码
    language?: string;
    visibility?: ArtifactVisibility;
    password?: string;
    description?: string;
    tags?: string[] | string;
    expiresInDays?: number;
  }): Promise<{
    id: string;
    shortId: string;
    shareUrl: string;
    embedUrl: string;
    createdAt: Date;
    expiresAt?: Date;
  }> {
    try {
      const {
        userId,
        title,
        contentType,
        content: encodedContent,
        language,
        visibility = "public",
        password,
        description,
        tags = [],
        expiresInDays,
      } = params;

      const normalizedContentType = normalizeContentType(contentType);
      const normalizedVisibility = normalizeVisibility(visibility);
      const normalizedTags = normalizeTags(tags);

      if (normalizedVisibility === "password" && !password) {
        throw new Error("密码保护的 Artifact 需要提供密码");
      }

      // 解码内容
      const content = decodeContent(encodedContent);
      if (Buffer.byteLength(content, "utf8") > getMaxArtifactContentBytes()) {
        throw new Error("Artifact 内容过大");
      }

      // 计算内容哈希
      const contentHash = calculateContentHash(content);

      // 生成唯一短链接 ID
      let shortId = generateShortId();
      let attempts = 0;
      while (await ArtifactModel.findOne({ shortId })) {
        shortId = generateShortId();
        attempts++;
        if (attempts > 10) {
          throw new Error("无法生成唯一短链接 ID");
        }
      }

      // 处理密码
      let passwordHash: string | undefined;
      if (normalizedVisibility === "password" && password) {
        passwordHash = await bcrypt.hash(password, 10);
      }

      // 计算过期时间
      let expiresAt: Date | undefined;
      if (expiresInDays && expiresInDays > 0) {
        expiresAt = new Date();
        expiresAt.setDate(expiresAt.getDate() + expiresInDays);
      }

      // 创建 artifact
      const artifact = await ArtifactModel.create({
        shortId,
        userId,
        title: title.trim(),
        contentType: normalizedContentType,
        language,
        content,
        contentHash,
        visibility: normalizedVisibility,
        passwordHash,
        description,
        tags: normalizedTags,
        expiresAt,
        viewCount: 0,
      });

      // 创建第一个版本
      await ArtifactVersionModel.create({
        artifactId: artifact._id.toString(),
        versionNumber: 1,
        content,
        contentHash,
      });

      logger.info(`[Artifact] Created artifact ${shortId} for user ${userId}`);

      const baseUrl = process.env.BASE_URL || "https://chloemlla.com";
      return {
        id: artifact._id.toString(),
        shortId: artifact.shortId,
        shareUrl: `${baseUrl}/artifacts/${shortId}`,
        embedUrl: `${baseUrl}/artifacts/embed/${shortId}`,
        createdAt: artifact.createdAt,
        expiresAt: artifact.expiresAt,
      };
    } catch (error) {
      logger.error("[Artifact] createArtifact error:", error);
      throw error;
    }
  }

  /**
   * 获取 Artifact
   */
  static async getArtifact(shortId: string, password?: string, viewerUserId?: string): Promise<IArtifact | null> {
    try {
      const artifact = await ArtifactModel.findOne({ shortId }).lean();

      if (!artifact) {
        return null;
      }

      // 检查是否过期
      if (artifact.expiresAt && new Date() > artifact.expiresAt) {
        return null;
      }

      if (artifact.visibility === "private" && artifact.userId !== viewerUserId) {
        const error: any = new Error("私密 Artifact 仅创建者可访问");
        error.code = "ARTIFACT_PRIVATE";
        throw error;
      }

      // 检查密码保护
      if (artifact.visibility === "password") {
        if (!password) {
          const error: any = new Error("需要密码");
          error.code = "PASSWORD_REQUIRED";
          throw error;
        }
        if (artifact.passwordHash) {
          const isValid = await bcrypt.compare(password, artifact.passwordHash);
          if (!isValid) {
            const error: any = new Error("密码错误");
            error.code = "INVALID_PASSWORD";
            throw error;
          }
        }
      }

      return artifact as IArtifact;
    } catch (error) {
      logger.error("[Artifact] getArtifact error:", error);
      throw error;
    }
  }

  /**
   * 更新 Artifact
   */
  static async updateArtifact(
    shortId: string,
    userId: string,
    updates: {
      title?: string;
      visibility?: ArtifactVisibility;
      password?: string;
      description?: string;
      tags?: string[] | string;
      expiresInDays?: number;
    },
  ): Promise<IArtifact | null> {
    try {
      const artifact = await ArtifactModel.findOne({ shortId, userId });

      if (!artifact) {
        return null;
      }

      const normalizedVisibility = updates.visibility ? normalizeVisibility(updates.visibility) : undefined;

      // 更新字段
      if (updates.title) artifact.title = updates.title.trim();
      if (normalizedVisibility) artifact.visibility = normalizedVisibility;
      if (updates.description !== undefined) artifact.description = updates.description;
      if (updates.tags) artifact.tags = normalizeTags(updates.tags);

      // 处理密码
      if (normalizedVisibility === "password") {
        if (updates.password) {
          artifact.passwordHash = await bcrypt.hash(updates.password, 10);
        } else if (!artifact.passwordHash) {
          throw new Error("密码保护的 Artifact 需要提供密码");
        }
      } else if (normalizedVisibility) {
        artifact.passwordHash = undefined;
      }

      // 更新过期时间
      if (updates.expiresInDays !== undefined) {
        if (updates.expiresInDays > 0) {
          const expiresAt = new Date();
          expiresAt.setDate(expiresAt.getDate() + updates.expiresInDays);
          artifact.expiresAt = expiresAt;
        } else {
          artifact.expiresAt = undefined;
        }
      }

      await artifact.save();

      logger.info(`[Artifact] Updated artifact ${shortId}`);
      return artifact;
    } catch (error) {
      logger.error("[Artifact] updateArtifact error:", error);
      throw error;
    }
  }

  /**
   * 删除 Artifact
   */
  static async deleteArtifact(shortId: string, userId: string): Promise<boolean> {
    try {
      const artifact = await ArtifactModel.findOne({ shortId, userId });

      if (!artifact) {
        return false;
      }

      const artifactId = artifact._id.toString();

      // 删除版本和访问日志
      await Promise.all([
        ArtifactVersionModel.deleteMany({ artifactId }),
        ArtifactViewModel.deleteMany({ artifactId }),
        artifact.deleteOne(),
      ]);

      logger.info(`[Artifact] Deleted artifact ${shortId}`);
      return true;
    } catch (error) {
      logger.error("[Artifact] deleteArtifact error:", error);
      throw error;
    }
  }

  /**
   * 获取用户的 Artifacts 列表
   */
  static async listArtifacts(
    userId: string,
    options: {
      page?: number;
      limit?: number;
      sort?: string;
      order?: "asc" | "desc";
    } = {},
  ): Promise<{
    artifacts: any[];
    pagination: {
      page: number;
      limit: number;
      total: number;
      totalPages: number;
    };
  }> {
    try {
      const page = options.page || 1;
      const limit = Math.min(Math.max(options.limit || 20, 1), MAX_LIST_LIMIT);
      const sort = options.sort || "createdAt";
      const order = options.order || "desc";

      const skip = (page - 1) * limit;
      const sortObj: any = { [sort]: order === "desc" ? -1 : 1 };

      const [artifacts, total] = await Promise.all([
        ArtifactModel.find({ userId })
          .select("shortId title contentType visibility viewCount createdAt expiresAt")
          .sort(sortObj)
          .skip(skip)
          .limit(limit)
          .lean(),
        ArtifactModel.countDocuments({ userId }),
      ]);

      return {
        artifacts,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      };
    } catch (error) {
      logger.error("[Artifact] listArtifacts error:", error);
      throw error;
    }
  }

  /**
   * 记录访问
   */
  static async recordView(
    shortId: string,
    metadata: {
      ipAddress?: string;
      userAgent?: string;
      referer?: string;
    },
  ): Promise<void> {
    try {
      // 原子自增，避免 findOne → save 的读-改-写竞态丢计数
      const updated = await ArtifactModel.findOneAndUpdate(
        { shortId },
        { $inc: { viewCount: 1 }, $set: { lastViewedAt: new Date() } },
        { new: true },
      );

      if (!updated) {
        return;
      }

      // 记录访问日志
      await ArtifactViewModel.create({
        artifactId: updated._id.toString(),
        ipAddress: metadata.ipAddress,
        userAgent: metadata.userAgent,
        referer: metadata.referer,
      });

      logger.info(`[Artifact] Recorded view for ${shortId}`);
    } catch (error) {
      logger.error("[Artifact] recordView error:", error);
      // 不抛出错误,避免影响主流程
    }
  }
}

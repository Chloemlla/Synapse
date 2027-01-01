import type { Request, Response } from "express";
import logger from "../../utils/logger";
import { firstString, firstStringOr } from "../../utils/httpParam";
import { getClientIP } from "../../utils/ipUtils";

// AuthRequest接口直接定义在这里
interface AuthRequest extends Request {
  user?: any;
}

import { basename, join } from "node:path";
import { CDKService } from "../../services/store/cdkService";

const cdkService = CDKService.getInstance();

// CDK兑换
export const redeemCDK = async (req: AuthRequest, res: Response) => {
  try {
    const { code, cfToken } = req.body;
    // 三家供应商共用同一套下发链路：客户端带什么供应商就验哪家。
    const captchaProvider = req.body.captchaProvider ?? req.body.captchaType;

    // 身份与角色全部来自已鉴权会话，禁止从 body 读取 userId/username/userRole/forceRedeem
    const userId = req.user?.id || req.user?._id;
    const username = req.user?.username || req.user?.name;
    if (!userId || !username) {
      return res.status(401).json({ message: "请先登录" });
    }
    const userInfo = { userId: String(userId), username: String(username) };
    const userRole = req.user?.role || "user";
    // forceRedeem 仅 superadmin 生效；普通用户即使传了也强制视为 false
    const forceRedeem = req.user?.role === "superadmin" ? Boolean(req.body?.forceRedeem) : false;

    const result = await cdkService.redeemCDK(
      code,
      userInfo,
      forceRedeem,
      cfToken,
      userRole,
      getClientIP(req),
      captchaProvider,
    );

    logger.info("CDK兑换成功", {
      code,
      userInfo,
      resourceId: result.resource.id,
      forceRedeem,
    });

    res.json(result);
  } catch (error: any) {
    logger.error("CDK兑换失败:", error);

    // 处理重复资源的特殊情况
    if (error.message === "DUPLICATE_RESOURCE") {
      return res.status(409).json({
        message: "DUPLICATE_RESOURCE",
        resourceTitle: error.resourceTitle,
        resourceId: error.resourceId,
      });
    }

    // 处理 Turnstile 验证错误
    if (error instanceof Error) {
      if (error.message.includes("人机验证") || error.message.includes("Turnstile")) {
        return res.status(400).json({ message: error.message });
      }
    }

    res.status(400).json({ message: "兑换失败：无效或已使用的CDK" });
  }
};

// 获取CDK列表
export const getCDKs = async (req: AuthRequest, res: Response) => {
  try {
    const page = Number(firstStringOr(req.query.page, "1"));
    const resourceId = firstString(req.query.resourceId);
    const cdks = await cdkService.getCDKs(page, resourceId);
    res.json(cdks);
  } catch (error) {
    logger.error("获取CDK列表失败:", error);
    res.status(500).json({ message: "获取CDK列表失败" });
  }
};

// 获取CDK统计信息
export const getCDKStats = async (_req: AuthRequest, res: Response) => {
  try {
    const stats = await cdkService.getCDKStats();
    res.json(stats);
  } catch (error) {
    logger.error("获取CDK统计信息失败:", error);
    res.status(500).json({ message: "获取CDK统计信息失败" });
  }
};

// 生成CDK
export const generateCDKs = async (req: AuthRequest, res: Response) => {
  try {
    const { resourceId, count, expiresAt } = req.body;
    const cdks = await cdkService.generateCDKs(resourceId, count, expiresAt);
    res.status(201).json(cdks);
  } catch (error) {
    logger.error("生成CDK失败:", error);
    res.status(500).json({ message: "生成CDK失败" });
  }
};

// 编辑CDK
export const updateCDK = async (req: AuthRequest, res: Response) => {
  try {
    const id = firstString(req.params.id);
    const { code, resourceId, expiresAt } = req.body;

    if (!id) {
      return res.status(400).json({ message: "无效的CDK ID" });
    }

    const updateData: { code?: string; resourceId?: string; expiresAt?: Date | null } = {};

    if (code !== undefined) updateData.code = code;
    if (resourceId !== undefined) updateData.resourceId = resourceId;
    if (expiresAt === null) {
      updateData.expiresAt = null;
    } else if (expiresAt !== undefined) {
      if (typeof expiresAt !== "string" || !expiresAt.trim() || Number.isNaN(Date.parse(expiresAt))) {
        return res.status(400).json({ message: "过期时间格式无效" });
      }
      updateData.expiresAt = new Date(expiresAt);
    }

    const updatedCDK = await cdkService.updateCDK(id, updateData);

    logger.info("编辑CDK成功", {
      id,
      userId: req.user?.id,
      username: req.user?.username,
      updateData,
    });

    res.json(updatedCDK);
  } catch (error) {
    logger.error("编辑CDK失败:", error);
    res.status(400).json({
      message: error instanceof Error ? error.message : "编辑CDK失败",
    });
  }
};

// 删除CDK
export const deleteCDK = async (req: AuthRequest, res: Response) => {
  try {
    const id = firstString(req.params.id);
    if (!id) {
      return res.status(400).json({ message: "无效的CDK ID" });
    }
    await cdkService.deleteCDK(id);
    res.status(204).send();
  } catch (error) {
    logger.error("删除CDK失败:", error);
    res.status(500).json({ message: "删除CDK失败" });
  }
};

// 批量删除CDK
export const batchDeleteCDKs = async (req: AuthRequest, res: Response) => {
  try {
    const { ids } = req.body;

    // 验证请求体
    if (!ids || !Array.isArray(ids)) {
      return res.status(400).json({ message: "请提供有效的CDK ID列表" });
    }

    const result = await cdkService.batchDeleteCDKs(ids);

    logger.info("批量删除CDK成功", {
      userId: req.user?.id,
      username: req.user?.username,
      result,
    });

    res.json({
      message: "批量删除成功",
      ...result,
    });
  } catch (error) {
    logger.error("批量删除CDK失败:", error);
    res.status(500).json({
      message: error instanceof Error ? error.message : "批量删除CDK失败",
    });
  }
};

// 获取CDK总数量
export const getTotalCDKCount = async (req: AuthRequest, res: Response) => {
  try {
    const result = await cdkService.getTotalCDKCount();

    logger.info("获取CDK总数量成功", {
      userId: req.user?.id,
      username: req.user?.username,
      totalCount: result.totalCount,
    });

    res.json(result);
  } catch (error) {
    logger.error("获取CDK总数量失败:", error);
    res.status(500).json({
      message: error instanceof Error ? error.message : "获取CDK总数量失败",
    });
  }
};

// 删除所有CDK
export const deleteAllCDKs = async (req: AuthRequest, res: Response) => {
  try {
    const result = await cdkService.deleteAllCDKs();

    logger.info("删除所有CDK成功", {
      userId: req.user?.id,
      username: req.user?.username,
      deletedCount: result.deletedCount,
    });

    res.json({
      message: "成功删除所有CDK",
      deletedCount: result.deletedCount,
    });
  } catch (error) {
    logger.error("删除所有CDK失败:", error);
    res.status(500).json({
      message: error instanceof Error ? error.message : "删除所有CDK失败",
    });
  }
};

// 删除所有未使用的CDK
export const deleteUnusedCDKs = async (req: AuthRequest, res: Response) => {
  try {
    const result = await cdkService.deleteUnusedCDKs();

    logger.info("删除所有未使用CDK成功", {
      userId: req.user?.id,
      username: req.user?.username,
      deletedCount: result.deletedCount,
    });

    res.json({
      message: "成功删除所有未使用的CDK",
      deletedCount: result.deletedCount,
    });
  } catch (error) {
    logger.error("删除所有未使用CDK失败:", error);
    res.status(500).json({
      message: error instanceof Error ? error.message : "删除所有未使用CDK失败",
    });
  }
};

// 导入CDK数据（管理员）
export const importCDKs = async (req: AuthRequest, res: Response) => {
  try {
    const { content } = req.body || {};
    if (!content || typeof content !== "string") {
      return res.status(400).json({ message: "请提供要导入的文本内容" });
    }

    const results = await cdkService.importCDKs(content);

    logger.info("导入CDK数据成功", {
      userId: req.user?.id,
      username: req.user?.username,
      ...results,
    });

    res.json({
      message: `成功导入 ${results.importedCount} 个，跳过重复 ${results.skippedCount} 个，错误 ${results.errorCount} 个`,
      ...results,
    });
  } catch (error) {
    logger.error("导入CDK数据失败:", error);
    res.status(500).json({
      message: error instanceof Error ? error.message : "导入CDK数据失败",
    });
  }
};

// 获取用户已兑换的资源（需登录，按 req.user.id 归属）
export const getUserRedeemedResources = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id || req.user?._id;
    if (!userId) {
      return res.status(401).json({ message: "请先登录" });
    }
    const result = await cdkService.getUserRedeemedResources(String(userId));
    res.json(result);
  } catch (error) {
    logger.error("获取用户已兑换资源失败:", error);
    res.status(500).json({ message: "获取已兑换资源失败" });
  }
};

// 导出CDK数据（管理员）
export const exportCDKs = async (req: AuthRequest, res: Response) => {
  try {
    const resourceId = firstString(req.query.resourceId);
    const filterType = firstString(req.query.filterType);
    const validFilterType = ["all", "unused", "used"].includes(filterType || "")
      ? (filterType as "all" | "unused" | "used")
      : "all";
    const result = await cdkService.exportCDKs(resourceId, validFilterType);

    logger.info("导出CDK数据成功", {
      userId: req.user?.id,
      username: req.user?.username,
      mode: result.mode,
      count: result.count,
      resourceId,
      filterType: validFilterType,
    });

    // 编码文件名以支持中文字符
    const encodedFilename = encodeURIComponent(result.filename);
    const contentDisposition = `attachment; filename="${result.filename.replace(/[^\x00-\x7F]/g, "_")}"; filename*=UTF-8''${encodedFilename}`;

    if (result.mode === "file") {
      // 返回文件下载
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Content-Disposition", contentDisposition);
      // 使用固定根目录与安全的文件名，防止路径穿越
      const EXPORT_ROOT = join(process.cwd(), "data", "exports");
      const safeName = basename(result.filePath);
      res.sendFile(safeName, { root: EXPORT_ROOT });
    } else {
      // 返回内联内容
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Content-Disposition", contentDisposition);
      res.send(result.content);
    }
  } catch (error) {
    logger.error("导出CDK数据失败:", error);
    res.status(500).json({
      message: error instanceof Error ? error.message : "导出CDK数据失败",
    });
  }
};

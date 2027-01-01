import { mongoose } from "../infra/mongoService";
import logger from "../../utils/logger";
import { ChatHistoryModel } from "./models";
import {
  internalServiceLabel,
  listLegacyInternalOwnerKeys,
  lookupLegacyInternalConversation,
} from "./conversations";
import { isConversationOwnerKey, normalizeChatHistory } from "./history";
import { sanitizeAssistantText } from "./sanitize";
import type { ChatHistory, ChatMessage } from "./types";
import {
  escapeRegex,
  normalizeOwnerReference,
  readInternalConversationMeta,
} from "./typesAndHelpers";

export interface AdminOpsContext {
  chatHistory: ChatMessage[];
  saveChatHistory: () => Promise<void>;
  getOwnerMessages: (ownerKey: string) => Promise<ChatMessage[]>;
}

// 仅管理员使用：列出所有用户最新概览（分页）
export async function adminListUsersOp(
  keyword = "",
  page = 1,
  limit = 20,
  includeDeleted = false,
  scope: "all" | "user" | "system" = "all",
): Promise<{ users: any[]; total: number }> {
  if (mongoose.connection.readyState !== 1) return { users: [], total: 0 };

  // G3-16: 服务层不信任调用方，limit 收敛到 100
  const safePage = Math.max(1, Math.floor(Number(page) || 1));
  const safeLimit = Math.min(100, Math.max(1, Math.floor(Number(limit) || 20)));

  // 安全处理搜索关键词，防止 NoSQL 注入
  const sanitizedKeyword = keyword.trim().slice(0, 128);
  const q: any = {};
  const clauses: any[] = [];

  if (sanitizedKeyword) {
    // 使用安全的字符串匹配而不是正则表达式，防止 ReDoS 攻击
    const prefix = { $regex: `^${escapeRegex(sanitizedKeyword)}`, $options: "i" };
    // 内部服务会话名以组件名开头，所以按组件名搜也能命中（如 “moderation”）。
    clauses.push({ $or: [{ ownerKey: prefix }, { userId: prefix }, { internalName: prefix }] });
  }

  // 系统内部服务会话与用户会话分开看待：内部会话名可读且以组件名开头。
  // `$in: [null, ""]` 同时命中缺失字段，才能把本次改造前写入的用户会话算作 user。
  const legacyInternalOwnerKeys = listLegacyInternalOwnerKeys();
  if (scope === "system") {
    clauses.push({
      $or: [
        { internalName: { $exists: true, $nin: [null, ""] } },
        { ownerKey: { $in: legacyInternalOwnerKeys } },
      ],
    });
  } else if (scope === "user") {
    clauses.push({ internalName: { $in: [null, ""] } });
    clauses.push({ ownerKey: { $nin: legacyInternalOwnerKeys } });
  }

  if (clauses.length === 1) Object.assign(q, clauses[0]);
  else if (clauses.length > 1) q.$and = clauses;

  if (!includeDeleted) q.deleted = { $ne: true };
  const total = await (mongoose.models.LibreChatHistory as any).countDocuments(q);
  // 聚合在数据库侧计算消息数与首末时间戳，避免把整个 messages 数组拉进内存
  const docs = await (mongoose.models.LibreChatHistory as any)
    .aggregate([
      { $match: q },
      { $sort: { updatedAt: -1 } },
      { $skip: (safePage - 1) * safeLimit },
      { $limit: safeLimit },
      {
        $addFields: {
          ts: {
            $cond: {
              if: { $isArray: "$messages" },
              then: {
                $filter: {
                  input: {
                    $map: {
                      input: { $ifNull: ["$messages", []] },
                      as: "m",
                      in: { $ifNull: ["$$m.timestamp", null] },
                    },
                  },
                  as: "t",
                  cond: { $ne: ["$$t", null] },
                },
              },
              else: [],
            },
          },
        },
      },
      {
        $project: {
          ownerKey: 1,
          userId: 1,
          internalComponent: 1,
          internalName: 1,
          updatedAt: 1,
          deleted: 1,
          deletedAt: 1,
          total: { $size: { $cond: [{ $isArray: "$messages" }, { $ifNull: ["$messages", []] }, []] } },
          firstTs: { $min: "$ts" },
          lastTs: { $max: "$ts" },
        },
      },
    ])
    .exec();
  const users = (docs || []).map((d: any) => {
    const ownerKey = d.ownerKey || d.userId;
    // 新写入的内部会话名直接落在历史文档上；改造前的遗留会话只能按写死的身份反推。
    const internal = readInternalConversationMeta(d) ?? lookupLegacyInternalConversation(ownerKey);
    return {
      userId: ownerKey,
      kind: internal ? "system" : "user",
      name: internal?.name ?? null,
      component: internal?.component ?? null,
      componentLabel: internal ? internalServiceLabel(internal.component) : null,
      total: d.total || 0,
      updatedAt: d.updatedAt,
      firstTs: d.firstTs || null,
      lastTs: d.lastTs || null,
    };
  });
  return { users, total };
}

// 仅管理员使用：获取指定用户的历史（分页）
export async function adminGetUserHistoryOp(userId: string, page = 1, limit = 20): Promise<ChatHistory> {
  if (mongoose.connection.readyState !== 1) return { messages: [], total: 0 };
  const safeUserId = normalizeOwnerReference(userId);
  if (!safeUserId) return { messages: [], total: 0 };
  // G3-16: limit 收敛到 100
  const safePage = Math.max(1, Math.floor(Number(page) || 1));
  const safeLimit = Math.min(100, Math.max(1, Math.floor(Number(limit) || 20)));
  const ownerFilter = isConversationOwnerKey(safeUserId) ? { ownerKey: safeUserId } : { userId: safeUserId };
  const doc = await (mongoose.models.LibreChatHistory as any)
    .findOne({ ...ownerFilter, deleted: { $ne: true } })
    .lean();
  const all = normalizeChatHistory(Array.isArray(doc?.messages) ? doc.messages : []).map((message) => {
    const view = { ...message };
    delete view.ownerKey;
    delete view.token;
    delete view.userId;
    return view;
  });
  const total = all.length;
  const start = (safePage - 1) * safeLimit;
  const end = start + safeLimit;
  return { messages: all.slice(start, end), total };
}

// 仅管理员使用：删除指定用户全部历史（Mongo 不可用时回退到内存存储）
export async function adminDeleteUserOp(ctx: AdminOpsContext, userId: string): Promise<{ deleted: number }> {
  const safeUserId = normalizeOwnerReference(userId);
  if (!safeUserId) return { deleted: 0 };
  const ownerFilter = isConversationOwnerKey(safeUserId) ? { ownerKey: safeUserId } : { userId: safeUserId };
  let deleted = 0;

  // 优先尝试 MongoDB
  try {
    if (mongoose.connection.readyState === 1) {
      await ChatHistoryModel.findOneAndUpdate(
        ownerFilter,
        { $set: { messages: [], deleted: true, deletedAt: new Date(), updatedAt: new Date() } },
        { upsert: true, setDefaultsOnInsert: true },
      );
      deleted = 1;
    }
  } catch (e) {
    console.warn("[LibreChat] adminDeleteUser mongo delete failed, fallback to memory", e);
  }

  // 同步内存/文件（按 canonical owner 清理）
  const before = ctx.chatHistory.length;
  ctx.chatHistory = ctx.chatHistory.filter((message) => message.ownerKey !== safeUserId);
  if (ctx.chatHistory.length !== before) {
    if (mongoose.connection.readyState !== 1 || deleted === 0) await ctx.saveChatHistory();
    // 如果 Mongo 未删到文档，则至少按内存处理记作 1
    if (deleted === 0) deleted = 1;
  }

  return { deleted };
}

// 仅管理员使用：一键清空全部 guest 遗留历史（登录化后的孤儿，不属于任何登录账号）。
// 语义与 adminDeleteUser 一致（软删：messages 清空 + deleted 标记），内存副本同步清除。
export async function adminDeleteGuestHistoriesOp(ctx: AdminOpsContext): Promise<{ deleted: number }> {
  const mongoConnected = mongoose.connection.readyState === 1;
  let deleted = 0;

  if (mongoConnected) {
    try {
      // 前缀为固定字面量 "guest:"，不存在注入面。
      const result = await (mongoose.models.LibreChatHistory as any).updateMany(
        { ownerKey: { $regex: "^guest:" }, deleted: { $ne: true } },
        { $set: { messages: [], deleted: true, deletedAt: new Date(), updatedAt: new Date() } },
      );
      deleted = Number(result?.modifiedCount || 0);
    } catch (e) {
      console.warn("[LibreChat] adminDeleteGuestHistories mongo delete failed, fallback to memory", e);
    }
  }

  const guestInMemory = ctx.chatHistory.filter((m) => !!m.ownerKey && m.ownerKey.startsWith("guest:"));
  if (guestInMemory.length > 0) {
    const removedOwners = new Set(guestInMemory.map((m) => m.ownerKey as string)).size;
    ctx.chatHistory = ctx.chatHistory.filter((m) => !m.ownerKey || !m.ownerKey.startsWith("guest:"));
    if (!mongoConnected || deleted === 0) await ctx.saveChatHistory();
    if (deleted === 0) deleted = removedOwners;
  }

  return { deleted };
}

// 仅管理员使用：批量删除多个用户全部历史
export async function adminBatchDeleteUsersOp(
  ctx: AdminOpsContext,
  userIds: string[],
): Promise<{ deleted: number; details: { userId: string; deleted: number }[] }> {
  const safeUserIds = [...new Set(userIds.map((id) => normalizeOwnerReference(id)).filter(Boolean))];
  const details: { userId: string; deleted: number }[] = [];
  let totalDeleted = 0;

  for (const ownerKey of safeUserIds) {
    try {
      const result = await adminDeleteUserOp(ctx, ownerKey);
      details.push({ userId: ownerKey, deleted: result.deleted });
      totalDeleted += result.deleted;
    } catch (error) {
      logger.error("批量删除 LibreChat owner 失败", { ownerKey, error });
      details.push({ userId: ownerKey, deleted: 0 });
    }
  }

  return { deleted: totalDeleted, details };
}

// 仅管理员使用：删除所有用户历史（危险操作，优先 drop 集合，失败则 deleteMany）
export async function adminDeleteAllUsersOp(ctx: AdminOpsContext): Promise<{ deletedCount: number }> {
  try {
    const startedAt = Date.now();
    const mongoConnected = mongoose.connection.readyState === 1;
    logger.info("开始删除所有用户聊天历史", { mongoConnected });

    let deletedCount = 0;
    let dbTotalBefore: number | null = null;
    let dbRemaining: number | null = null;
    let databaseDeleteSucceeded = false;

    if (mongoConnected) {
      try {
        dbTotalBefore = await (mongoose.models.LibreChatHistory as any).countDocuments({ deleted: { $ne: true } });
        logger.info("数据库记录总数（删除前）", { total: dbTotalBefore });

        const result = await (mongoose.models.LibreChatHistory as any).updateMany(
          {},
          { $set: { deleted: true, deletedAt: new Date() } },
        );
        deletedCount = typeof result?.modifiedCount === "number" ? result.modifiedCount : 0;
        databaseDeleteSucceeded = true;

        dbRemaining = await (mongoose.models.LibreChatHistory as any).countDocuments({ deleted: { $ne: true } });
        logger.info("数据库删除结果", { deletedCount, remaining: dbRemaining });
      } catch (dbErr) {
        logger.error("数据库删除过程中发生错误", dbErr);
      }
    } else {
      logger.warn("MongoDB 未连接，跳过数据库删除");
    }

    const memoryBefore = ctx.chatHistory.length;
    logger.info("内存记录数（删除前）", { memoryBefore });
    if (memoryBefore > 0) {
      ctx.chatHistory = [];
      if (!databaseDeleteSucceeded) await ctx.saveChatHistory();
      const memoryAfter = ctx.chatHistory.length;
      logger.info("内存与本地缓存已清空", { memoryAfter });
    } else {
      logger.info("内存无记录，无需清空");
    }

    const durationMs = Date.now() - startedAt;
    logger.info("删除所有用户聊天历史完成", {
      durationMs,
      deletedCount,
      mongoConnected,
      dbTotalBefore,
      dbRemaining,
    });

    return { deletedCount };
  } catch (error) {
    logger.error("删除所有聊天历史失败:", error);
    throw error;
  }
}

export async function adminDeleteAllUsersActionOp(
  ctx: AdminOpsContext,
  payload: { confirm?: boolean },
): Promise<{ statusCode: number; body: any }> {
  if (!payload?.confirm) {
    logger.warn("拒绝执行删除所有用户历史：缺少确认标志");
    return { statusCode: 400, body: { error: "请确认删除所有用户历史" } };
  }
  const { deletedCount } = await adminDeleteAllUsersOp(ctx);
  const body = {
    message: `已删除所有用户历史，共 ${deletedCount} 个用户`,
    deletedCount,
  };
  return { statusCode: 200, body };
}

/**
 * 导出指定 canonical owner 的全部历史为纯文本
 */
export async function exportHistoryTextOp(
  ctx: AdminOpsContext,
  ownerKey: string,
): Promise<{ content: string; count: number }> {
  const ownerMessages = await ctx.getOwnerMessages(ownerKey);
  const count = ownerMessages.length;
  const now = new Date();
  const header = `LibreChat 历史导出\n导出时间：${now.toLocaleString()}\n总条数：${count}\n\n`;
  const lines = ownerMessages.map((m, idx) => {
    // 历史中未保存角色信息，保留通用格式
    const ts = m.timestamp ? ` @ ${m.timestamp}` : "";
    const content = sanitizeAssistantText(m.message || "");
    return `#${idx + 1}${ts}\n${content}\n`;
  });
  return { content: header + lines.join("\n"), count };
}

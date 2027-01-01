import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { mongoose } from "../infra/mongoService";
import logger from "../../utils/logger";
import { ChatHistoryModel } from "./models";
import type { SerialAtomicJsonWriter } from "./atomicJsonWriter";
import {
  assertConversationOwnerKey,
  messageBelongsToOwner,
  normalizeChatHistory,
} from "./history";
import { migrateLegacyMongoHistory } from "./legacyMongoHistory";
import type { ChatMessage } from "./types";
import type { InternalConversationMeta } from "./typesAndHelpers";

export interface HistoryStoreContext {
  chatHistory: ChatMessage[];
  readonly historyWriter: SerialAtomicJsonWriter;
  readonly ownerLocks: Map<string, Promise<void>>;
  readonly ownersUsingFileFallback: Set<string>;
  readonly ownersWithPendingFallbackWrites: Set<string>;
  readonly fallbackBaselines: Map<string, ChatMessage[]>;
  readonly initializationPromise: Promise<void>;
  fileHistoryLoaded: boolean;
  fileHistoryLoadPromise: Promise<void> | null;
  restoreFileHistoryOnFallback: boolean;
  readonly CHAT_HISTORY_FILE: string;
  readonly MAX_MEMORY_MESSAGES: number;
  readonly MAX_USER_MESSAGES: number;
}

export async function saveChatHistoryToFile(ctx: HistoryStoreContext): Promise<void> {
  try {
    // 内存清理：如果消息总数超过限制，保留最新的消息
    if (ctx.chatHistory.length > ctx.MAX_MEMORY_MESSAGES) {
      const oldLength = ctx.chatHistory.length;
      ctx.chatHistory = ctx.chatHistory.slice(-ctx.MAX_MEMORY_MESSAGES);
      logger.info(`内存清理：从 ${oldLength} 条消息清理到 ${ctx.chatHistory.length} 条消息`);
    }

    const snapshot = ctx.chatHistory.map((message) => ({ ...message }));
    await ctx.historyWriter.write(ctx.CHAT_HISTORY_FILE, snapshot);
    logger.info(`已保存聊天历史到本地文件: ${ctx.chatHistory.length} 条消息`);
  } catch (error) {
    logger.error("保存聊天历史时出错:", error);
  }
}

export async function withOwnerLock<T>(
  ctx: HistoryStoreContext,
  ownerKey: string,
  action: () => Promise<T>,
): Promise<T> {
  assertConversationOwnerKey(ownerKey);
  const previous = ctx.ownerLocks.get(ownerKey) || Promise.resolve();
  const run = previous.catch(() => undefined).then(action);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  ctx.ownerLocks.set(ownerKey, tail);

  try {
    return await run;
  } finally {
    if (ctx.ownerLocks.get(ownerKey) === tail) ctx.ownerLocks.delete(ownerKey);
  }
}

export async function ensureFileHistoryLoaded(ctx: HistoryStoreContext): Promise<void> {
  if (ctx.fileHistoryLoaded) return;
  if (!ctx.fileHistoryLoadPromise) {
    ctx.fileHistoryLoadPromise = (async () => {
      let fileMessages: ChatMessage[] = [];
      if (ctx.restoreFileHistoryOnFallback && existsSync(ctx.CHAT_HISTORY_FILE)) {
        try {
          const data = await readFile(ctx.CHAT_HISTORY_FILE, "utf8");
          const parsed = JSON.parse(data);
          fileMessages = normalizeChatHistory(Array.isArray(parsed) ? parsed : []);
        } catch (error) {
          logger.error("加载 LibreChat 文件回退历史失败", error);
        }
      }

      const merged = new Map<string, ChatMessage>();
      for (const message of [...fileMessages, ...ctx.chatHistory]) {
        if (!message.ownerKey) continue;
        merged.set(`${message.ownerKey}:${message.id}`, message);
      }
      ctx.chatHistory = [...merged.values()];
      ctx.fileHistoryLoaded = true;
    })().finally(() => {
      ctx.fileHistoryLoadPromise = null;
    });
  }
  await ctx.fileHistoryLoadPromise;
}

export function getMemoryMessages(ctx: HistoryStoreContext, ownerKey: string): ChatMessage[] {
  return ctx.chatHistory.filter((message) => messageBelongsToOwner(message, ownerKey));
}

export function countMemoryMessages(ctx: HistoryStoreContext, ownerKey: string): number {
  let count = 0;
  for (const message of ctx.chatHistory) {
    if (messageBelongsToOwner(message, ownerKey)) count += 1;
  }
  return count;
}

export function mergeOwnerMessages(ownerKey: string, ...sources: ChatMessage[][]): ChatMessage[] {
  const merged = new Map<string, ChatMessage>();
  for (const message of normalizeChatHistory(sources.flat())) {
    if (!messageBelongsToOwner(message, ownerKey)) continue;
    merged.set(message.id, message);
  }
  return [...merged.values()];
}

export function replaceMemoryOwnerMessages(
  ctx: HistoryStoreContext,
  ownerKey: string,
  messages: ChatMessage[],
): void {
  const canonicalMessages = mergeOwnerMessages(ownerKey, messages);
  ctx.chatHistory = [
    ...ctx.chatHistory.filter((message) => !messageBelongsToOwner(message, ownerKey)),
    ...canonicalMessages,
  ];
}

export function markFallbackWritePending(
  ctx: HistoryStoreContext,
  ownerKey: string,
  baseline?: ChatMessage[],
): void {
  ctx.ownersUsingFileFallback.add(ownerKey);
  if (!ctx.ownersWithPendingFallbackWrites.has(ownerKey) && baseline) {
    ctx.fallbackBaselines.set(
      ownerKey,
      baseline.map((message) => ({ ...message })),
    );
  }
  ctx.ownersWithPendingFallbackWrites.add(ownerKey);
}

export function markMongoOwnerHealthy(
  ctx: HistoryStoreContext,
  ownerKey: string,
  canonicalMessages?: ChatMessage[],
): void {
  // A successful Mongo operation is authoritative. Do not keep merging a
  // stale file-fallback snapshot after another process has changed or
  // deleted the canonical owner document.
  ctx.ownersUsingFileFallback.delete(ownerKey);
  ctx.ownersWithPendingFallbackWrites.delete(ownerKey);
  ctx.fallbackBaselines.delete(ownerKey);
  if (canonicalMessages) replaceMemoryOwnerMessages(ctx, ownerKey, canonicalMessages);
}

export async function reconcileOwnerAfterMongoWrite(
  ctx: HistoryStoreContext,
  ownerKey: string,
): Promise<void> {
  if (!ctx.ownersUsingFileFallback.has(ownerKey)) {
    markMongoOwnerHealthy(ctx, ownerKey);
    return;
  }

  try {
    const pendingFallback = ctx.ownersWithPendingFallbackWrites.has(ownerKey);
    if (pendingFallback) {
      const baseline = ctx.fallbackBaselines.get(ownerKey) || [];
      const current = getMemoryMessages(ctx, ownerKey);
      const beforeById = new Map(baseline.map((message) => [message.id, message]));
      const afterById = new Map(current.map((message) => [message.id, message]));

      for (const [id, message] of afterById) {
        const previous = beforeById.get(id);
        if (!previous) {
          await ChatHistoryModel.updateOne(
            { ownerKey, "messages.id": { $ne: id } },
            {
              $push: { messages: { $each: [message], $slice: -ctx.MAX_USER_MESSAGES } },
              $set: { updatedAt: new Date(), deleted: false, deletedAt: null },
            },
          );
        } else if (JSON.stringify(previous) !== JSON.stringify(message)) {
          await ChatHistoryModel.updateOne(
            { ownerKey, "messages.id": id, deleted: { $ne: true } },
            {
              $set: {
                "messages.$": message,
                updatedAt: new Date(),
                deleted: false,
                deletedAt: null,
              },
            },
          );
        }
      }

      const removedIds = [...beforeById.keys()].filter((id) => !afterById.has(id));
      if (removedIds.length > 0) {
        await ChatHistoryModel.updateOne(
          { ownerKey, deleted: { $ne: true } },
          { $pull: { messages: { id: { $in: removedIds } } }, $set: { updatedAt: new Date() } },
        );
      }
    }

    const refreshed = await ChatHistoryModel.findOne({ ownerKey, deleted: { $ne: true } }).lean();
    const refreshedMessages = (refreshed as { messages?: unknown } | null)?.messages;
    markMongoOwnerHealthy(
      ctx,
      ownerKey,
      Array.isArray(refreshedMessages) ? (refreshedMessages as ChatMessage[]) : [],
    );
  } catch (error) {
    // Keep the fallback marker until a successful read replaces the stale
    // snapshot; otherwise a later Mongo outage could re-introduce it.
    logger.warn("Mongo 写入成功但无法刷新 LibreChat owner 回退快照", {
      ownerKey,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function prepareOwnerHistory(
  ctx: HistoryStoreContext,
  ownerKey: string,
  legacyOwnerId?: string,
): Promise<void> {
  assertConversationOwnerKey(ownerKey);
  await ctx.initializationPromise;
  if (!legacyOwnerId || mongoose.connection.readyState !== 1) return;
  try {
    const migratedMessages = await withOwnerLock(ctx, ownerKey, () =>
      migrateLegacyMongoHistory({
        ownerKey,
        rawLegacyOwnerId: legacyOwnerId,
        maxMessages: ctx.MAX_USER_MESSAGES,
      }),
    );
    if (migratedMessages !== null) {
      logger.info("已迁移 LibreChat 旧版 MongoDB 历史", { ownerKey, migratedMessages });
    }
  } catch (error) {
    logger.error("迁移 LibreChat 旧版 MongoDB 历史失败，继续使用当前 owner", {
      ownerKey,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function getOwnerMessagesFromStore(
  ctx: HistoryStoreContext,
  ownerKey: string,
): Promise<ChatMessage[]> {
  assertConversationOwnerKey(ownerKey);
  await ctx.initializationPromise;

  if (mongoose.connection.readyState === 1) {
    try {
      const doc = await ChatHistoryModel.findOne({ ownerKey, deleted: { $ne: true } }).lean();
      const storedMessages = (doc as { messages?: unknown } | null)?.messages;
      const hasPendingFallbackWrites = ctx.ownersWithPendingFallbackWrites.has(ownerKey);
      if (Array.isArray(storedMessages)) {
        const canonicalMessages = mergeOwnerMessages(ownerKey, storedMessages as ChatMessage[]);
        if (hasPendingFallbackWrites) {
          return mergeOwnerMessages(ownerKey, canonicalMessages, getMemoryMessages(ctx, ownerKey));
        }
        markMongoOwnerHealthy(ctx, ownerKey, canonicalMessages);
        return canonicalMessages;
      }
      if (hasPendingFallbackWrites) return getMemoryMessages(ctx, ownerKey);
      markMongoOwnerHealthy(ctx, ownerKey, []);
      return [];
    } catch (error) {
      logger.error("按 owner 读取 MongoDB 聊天历史失败，回退到文件缓存", error);
    }
  }

  await ensureFileHistoryLoaded(ctx);
  return getMemoryMessages(ctx, ownerKey);
}

export async function appendHistoryMessageToStore(
  ctx: HistoryStoreContext,
  ownerKey: string,
  message: ChatMessage,
  internal?: InternalConversationMeta,
): Promise<number> {
  await ctx.initializationPromise;
  if (mongoose.connection.readyState !== 1) await ensureFileHistoryLoaded(ctx);
  return withOwnerLock(ctx, ownerKey, async () => {
    const safeMessage: ChatMessage = { ...message, ownerKey };
    const currentOwnerMessages = getMemoryMessages(ctx, ownerKey);
    const overflow = Math.max(0, currentOwnerMessages.length - ctx.MAX_USER_MESSAGES + 1);
    if (overflow > 0) {
      const oldestIds = new Set(currentOwnerMessages.slice(0, overflow).map((item) => item.id));
      ctx.chatHistory = ctx.chatHistory.filter(
        (item) => !(messageBelongsToOwner(item, ownerKey) && oldestIds.has(item.id)),
      );
      logger.info("LibreChat owner 消息数量超限，已清理旧消息", { ownerKey, removed: overflow });
    }

    ctx.chatHistory.push(safeMessage);
    if (mongoose.connection.readyState === 1) {
      const atomicAppend = {
        $push: { messages: { $each: [safeMessage], $slice: -ctx.MAX_USER_MESSAGES } },
        $set: {
          updatedAt: new Date(),
          deleted: false,
          deletedAt: null,
          // 内部服务会话的可读名只在首次写入时登记，后续追加保持一致。
          ...(internal ? { internalComponent: internal.component, internalName: internal.name } : {}),
        },
      };
      try {
        await ChatHistoryModel.findOneAndUpdate(
          { ownerKey },
          atomicAppend,
          { upsert: true, setDefaultsOnInsert: true, maxTimeMS: 10_000 },
        );
        await reconcileOwnerAfterMongoWrite(ctx, ownerKey);
      } catch (error) {
        const duplicateKey = (error as { code?: number })?.code === 11000;
        if (duplicateKey) {
          try {
            await ChatHistoryModel.updateOne({ ownerKey }, atomicAppend);
            await reconcileOwnerAfterMongoWrite(ctx, ownerKey);
          } catch (retryError) {
            logger.error("并发创建 owner 后重试追加 MongoDB 聊天消息失败", retryError);
            markFallbackWritePending(ctx, ownerKey, currentOwnerMessages);
            ctx.restoreFileHistoryOnFallback = true;
            await ensureFileHistoryLoaded(ctx);
            await saveChatHistoryToFile(ctx);
          }
        } else {
          logger.error("原子追加 MongoDB 聊天消息失败，已保留文件缓存", error);
          markFallbackWritePending(ctx, ownerKey, currentOwnerMessages);
          ctx.restoreFileHistoryOnFallback = true;
          await ensureFileHistoryLoaded(ctx);
          await saveChatHistoryToFile(ctx);
        }
      }
    } else {
      markFallbackWritePending(ctx, ownerKey, currentOwnerMessages);
      await saveChatHistoryToFile(ctx);
    }

    return countMemoryMessages(ctx, ownerKey);
  });
}

export async function updateHistoryMessageContentInStore(
  ctx: HistoryStoreContext,
  ownerKey: string,
  id: string,
  content: string,
): Promise<number> {
  await ctx.initializationPromise;
  if (mongoose.connection.readyState !== 1) await ensureFileHistoryLoaded(ctx);
  return withOwnerLock(ctx, ownerKey, async () => {
    const ownerMessagesBefore = getMemoryMessages(ctx, ownerKey);
    let updated = 0;
    ctx.chatHistory = ctx.chatHistory.map((message) => {
      if (messageBelongsToOwner(message, ownerKey) && message.id === id) {
        updated = 1;
        return { ...message, message: content };
      }
      return message;
    });
    if (mongoose.connection.readyState === 1) {
      try {
        const result = await ChatHistoryModel.updateOne(
          { ownerKey, "messages.id": id, deleted: { $ne: true } },
          {
            $set: {
              "messages.$.message": content,
              updatedAt: new Date(),
              deleted: false,
              deletedAt: null,
            },
          },
        );
        await reconcileOwnerAfterMongoWrite(ctx, ownerKey);
        if ((result as { matchedCount?: number } | null)?.matchedCount) updated = 1;
      } catch (error) {
        logger.error("原子更新 MongoDB 聊天消息失败", error);
        if (updated) {
          markFallbackWritePending(ctx, ownerKey, ownerMessagesBefore);
          ctx.restoreFileHistoryOnFallback = true;
          await ensureFileHistoryLoaded(ctx);
          await saveChatHistoryToFile(ctx);
        }
      }
    } else if (updated) {
      markFallbackWritePending(ctx, ownerKey, ownerMessagesBefore);
      await saveChatHistoryToFile(ctx);
    }
    return updated;
  });
}

export async function replaceHistoryMessageInStore(
  ctx: HistoryStoreContext,
  ownerKey: string,
  replacement: ChatMessage,
): Promise<number> {
  await ctx.initializationPromise;
  if (mongoose.connection.readyState !== 1) await ensureFileHistoryLoaded(ctx);
  return withOwnerLock(ctx, ownerKey, async () => {
    const safeReplacement: ChatMessage = { ...replacement, ownerKey };
    const ownerMessagesBefore = getMemoryMessages(ctx, ownerKey);
    let updated = 0;
    ctx.chatHistory = ctx.chatHistory.map((message) => {
      if (messageBelongsToOwner(message, ownerKey) && message.id === replacement.id) {
        updated = 1;
        return safeReplacement;
      }
      return message;
    });
    if (mongoose.connection.readyState === 1) {
      try {
        const result = await ChatHistoryModel.updateOne(
          { ownerKey, "messages.id": replacement.id, deleted: { $ne: true } },
          {
            $set: {
              "messages.$": safeReplacement,
              updatedAt: new Date(),
              deleted: false,
              deletedAt: null,
            },
          },
        );
        await reconcileOwnerAfterMongoWrite(ctx, ownerKey);
        if ((result as { matchedCount?: number } | null)?.matchedCount) updated = 1;
      } catch (error) {
        logger.error("原子替换 MongoDB 聊天消息失败", error);
        if (updated) {
          markFallbackWritePending(ctx, ownerKey, ownerMessagesBefore);
          ctx.restoreFileHistoryOnFallback = true;
          await ensureFileHistoryLoaded(ctx);
          await saveChatHistoryToFile(ctx);
        }
      }
    } else if (updated) {
      markFallbackWritePending(ctx, ownerKey, ownerMessagesBefore);
      await saveChatHistoryToFile(ctx);
    }
    return updated;
  });
}

export async function removeHistoryMessagesFromStore(
  ctx: HistoryStoreContext,
  ownerKey: string,
  ids: string[],
): Promise<void> {
  await ctx.initializationPromise;
  if (mongoose.connection.readyState !== 1) await ensureFileHistoryLoaded(ctx);
  await withOwnerLock(ctx, ownerKey, async () => {
    const idSet = new Set(ids);
    const ownerMessagesBefore = getMemoryMessages(ctx, ownerKey);
    const before = ctx.chatHistory.length;
    ctx.chatHistory = ctx.chatHistory.filter(
      (message) => !(messageBelongsToOwner(message, ownerKey) && idSet.has(message.id)),
    );
    if (mongoose.connection.readyState === 1) {
      try {
        await ChatHistoryModel.updateOne(
          { ownerKey, deleted: { $ne: true } },
          { $pull: { messages: { id: { $in: ids } } }, $set: { updatedAt: new Date() } },
        );
        await reconcileOwnerAfterMongoWrite(ctx, ownerKey);
      } catch (error) {
        logger.error("原子删除 MongoDB 聊天消息失败", error);
        if (ctx.chatHistory.length !== before) {
          markFallbackWritePending(ctx, ownerKey, ownerMessagesBefore);
          ctx.restoreFileHistoryOnFallback = true;
          await ensureFileHistoryLoaded(ctx);
          await saveChatHistoryToFile(ctx);
        }
      }
    } else if (ctx.chatHistory.length !== before) {
      markFallbackWritePending(ctx, ownerKey, ownerMessagesBefore);
      await saveChatHistoryToFile(ctx);
    }
  });
}

export async function clearOwnerMessagesInStore(
  ctx: HistoryStoreContext,
  ownerKey: string,
): Promise<void> {
  await ctx.initializationPromise;
  if (mongoose.connection.readyState !== 1) await ensureFileHistoryLoaded(ctx);
  await withOwnerLock(ctx, ownerKey, async () => {
    const ownerMessagesBefore = getMemoryMessages(ctx, ownerKey);
    const before = ctx.chatHistory.length;
    ctx.chatHistory = ctx.chatHistory.filter((message) => !messageBelongsToOwner(message, ownerKey));
    if (mongoose.connection.readyState === 1) {
      try {
        await ChatHistoryModel.findOneAndUpdate(
          { ownerKey },
          { $set: { messages: [], deleted: true, deletedAt: new Date(), updatedAt: new Date() } },
          { upsert: true, setDefaultsOnInsert: true },
        );
        await reconcileOwnerAfterMongoWrite(ctx, ownerKey);
      } catch (error) {
        logger.error("原子清空 MongoDB 聊天历史失败", error);
        if (ctx.chatHistory.length !== before) {
          markFallbackWritePending(ctx, ownerKey, ownerMessagesBefore);
          ctx.restoreFileHistoryOnFallback = true;
          await ensureFileHistoryLoaded(ctx);
          await saveChatHistoryToFile(ctx);
        }
      }
    } else if (ctx.chatHistory.length !== before) {
      markFallbackWritePending(ctx, ownerKey, ownerMessagesBefore);
      await saveChatHistoryToFile(ctx);
    }
  });
}

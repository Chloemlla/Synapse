import { randomUUID } from "node:crypto";
import logger from "../../utils/logger";
import { assertConversationOwnerKey } from "./history";
import type { SSEClient } from "./types";

export interface SSEHubState {
  sseClients: Map<string, SSEClient>;
  readonly sseClientsByOwner: Map<string, Set<SSEClient>>;
  sseCleanupInterval: NodeJS.Timeout | null;
  readonly MAX_SSE_CLIENTS: number;
  readonly MAX_SSE_CLIENTS_PER_OWNER: number;
}

export function indexSSEClient(state: SSEHubState, client: SSEClient): void {
  const owned = state.sseClientsByOwner.get(client.ownerKey);
  if (owned) owned.add(client);
  else state.sseClientsByOwner.set(client.ownerKey, new Set([client]));
}

export function unindexSSEClient(state: SSEHubState, client: SSEClient): void {
  const owned = state.sseClientsByOwner.get(client.ownerKey);
  if (!owned) return;
  owned.delete(client);
  if (owned.size === 0) state.sseClientsByOwner.delete(client.ownerKey);
}

/**
 * 移除SSE客户端连接
 */
export function removeSSEClient(state: SSEHubState, clientId: string): void {
  const client = state.sseClients.get(clientId);
  if (client) {
    try {
      client.res.end();
    } catch (error) {
      logger.warn(`关闭SSE连接时出错: ${clientId}`, error);
    }
    state.sseClients.delete(clientId);
    unindexSSEClient(state, client);
    logger.info(`移除SSE客户端: ${clientId}`);
  }
}

export function startSSECleanup(state: SSEHubState): void {
  // 每30秒清理断开的SSE连接
  state.sseCleanupInterval = setInterval(() => {
    const now = Date.now();
    const timeout = 5 * 60 * 1000; // 5分钟超时

    // 检查连接数量限制
    if (state.sseClients.size > state.MAX_SSE_CLIENTS) {
      // 按最后活跃时间排序，删除最旧的连接
      const sortedClients = Array.from(state.sseClients.entries()).sort(([, a], [, b]) => a.lastPing - b.lastPing);

      const toRemove = sortedClients.slice(0, state.sseClients.size - state.MAX_SSE_CLIENTS);
      for (const [clientId] of toRemove) {
        removeSSEClient(state, clientId);
        logger.info(`因连接数超限清理SSE连接: ${clientId}`);
      }
    }

    // 清理超时连接
    for (const [clientId, client] of state.sseClients.entries()) {
      if (now - client.lastPing > timeout) {
        removeSSEClient(state, clientId);
        logger.info(`清理超时的SSE连接: ${clientId}`);
      }
    }

    logger.info(`SSE连接清理完成，当前连接数: ${state.sseClients.size}`);
  }, 30000);
  state.sseCleanupInterval.unref?.();
}

/**
 * 注册SSE客户端连接
 */
export function registerSSEClient(state: SSEHubState, ownerKey: string, res: any): string {
  assertConversationOwnerKey(ownerKey);
  // 检查连接数限制
  if (state.sseClients.size >= state.MAX_SSE_CLIENTS) {
    logger.warn(`SSE连接数已达上限 ${state.MAX_SSE_CLIENTS}，拒绝新连接`);
    res.writeHead(503, { "Content-Type": "text/plain" });
    res.end("Service Unavailable: Too many connections");
    return "";
  }

  // G3-20: 同一 ownerKey 的连接数上限，防止单账号无限开 SSE 连接
  const owned = state.sseClientsByOwner.get(ownerKey);
  if (owned && owned.size >= state.MAX_SSE_CLIENTS_PER_OWNER) {
    logger.warn(`SSE per-owner 连接数已达上限 ${state.MAX_SSE_CLIENTS_PER_OWNER}，拒绝新连接`, { ownerKey });
    res.writeHead(429, { "Content-Type": "text/plain" });
    res.end("Too Many Connections");
    return "";
  }

  const clientId = randomUUID();

  // 发送初始连接消息
  res.write(`data: ${JSON.stringify({ type: "connected", clientId, timestamp: Date.now() })}\n\n`);

  // 存储客户端信息
  const client: SSEClient = {
    id: clientId,
    ownerKey,
    res,
    lastPing: Date.now(),
  };
  state.sseClients.set(clientId, client);
  indexSSEClient(state, client);

  logger.info("注册SSE客户端", { clientId, ownerKey });
  return clientId;
}

/**
 * 向指定用户发送SSE通知
 */
export function sendSSENotification(
  state: SSEHubState,
  ownerKey: string,
  eventType: string,
  data: any,
): void {
  const targetClients = [...(state.sseClientsByOwner.get(ownerKey) ?? [])];

  if (targetClients.length === 0) {
    logger.debug("未找到匹配的SSE客户端", { ownerKey });
    return;
  }

  const message = JSON.stringify({
    type: eventType,
    data,
    timestamp: Date.now(),
  });

  targetClients.forEach((client) => {
    try {
      client.res.write(`data: ${message}\n\n`);
      client.lastPing = Date.now();
    } catch (error) {
      logger.warn(`发送SSE消息失败: ${client.id}`, error);
      state.sseClients.delete(client.id);
      unindexSSEClient(state, client);
    }
  });

  logger.info(`向 ${targetClients.length} 个客户端发送SSE通知: ${eventType}`);
}

export function cleanupSSEClients(state: SSEHubState): void {
  if (state.sseCleanupInterval) {
    clearInterval(state.sseCleanupInterval);
    state.sseCleanupInterval = null;
  }
  // 清理所有SSE连接
  for (const [clientId, client] of state.sseClients.entries()) {
    try {
      client.res.end();
    } catch (error) {
      logger.warn(`清理SSE连接时出错: ${clientId}`, error);
    }
  }
  state.sseClients.clear();
  state.sseClientsByOwner.clear();
}

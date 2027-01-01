import axios from "axios";
import logger from "../../utils/logger";
import type { User } from "../../utils/userStorageTypes";
import { sharedStateStore } from "../infra/sharedStateStore";
import { extractUserCapFactors, resolveCapAccountRuntimeConfig } from "./capAccountClient";

const CAP_SYNC_BATCH_SIZE = 1000;
const CAP_SYNC_TIMEOUT_MS = 15_000;
const CAP_LAST_ACTIVE_SYNC_TTL_MS = 24 * 60 * 60 * 1000;
const LAST_ACTIVE_SYNC_PREFIX = "cap:sync:active:";

export interface CapSyncAccountRecord {
  id: string;
  emails: string[];
  usernames: string[];
  phones: string[];
  label: string;
  name?: string;
  avatar?: string;
  lastActive?: string;
  createdAt?: string;
  factors: string[];
  traits: Record<string, string | number | boolean>;
}

function resolvePublicHttpsAvatar(url: unknown): string | undefined {
  if (typeof url !== "string") return undefined;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 512) return undefined;
  if (!trimmed.startsWith("https://")) return undefined;
  return trimmed;
}

/**
 * 构建 Cap `/accounts/sync` 单条记录。
 * - 始终同时发送 `emails`、`usernames`、`phones`，避免遗漏的别名被解绑；
 * - 绝不包含密码/哈希/令牌；
 * - `avatar` 仅在为 `https://` 且 ≤512 字符时发送。
 */
export function buildCapSyncAccountRecord(user: User): CapSyncAccountRecord {
  const email = typeof user.email === "string" ? user.email.trim() : "";
  const username = typeof user.username === "string" ? user.username.trim() : "";
  const avatar = resolvePublicHttpsAvatar(user.avatarUrl);
  const name = username ? username.slice(0, 120) : undefined;
  const label = (email || username || user.id).slice(0, 120);

  const record: CapSyncAccountRecord = {
    id: user.id,
    emails: email ? [email] : [],
    usernames: username ? [username] : [],
    phones: [],
    label,
    factors: extractUserCapFactors(user),
    traits: {
      role: user.role,
      status: user.accountStatus || "active",
      riskTier: user.riskTier || "normal",
      provider: user.authProvider || "local",
    },
  };

  if (name) record.name = name;
  if (avatar) record.avatar = avatar;
  if (user.lastLoginAt) record.lastActive = user.lastLoginAt;
  if (user.createdAt) record.createdAt = user.createdAt;

  return record;
}

export async function syncCapAccountsBatch(
  accounts: Array<CapSyncAccountRecord | { id: string; deleted: true }>,
): Promise<{ ok: boolean; skipped?: boolean; synced: number; failed: Array<{ index?: number; error?: string }> }> {
  if (!accounts.length) {
    return { ok: true, synced: 0, failed: [] };
  }

  const cfg = await resolveCapAccountRuntimeConfig();
  if (!cfg.enabled || !cfg.siteKey || !cfg.secretKey) {
    return { ok: false, skipped: true, synced: 0, failed: [] };
  }

  let synced = 0;
  const failed: Array<{ index?: number; error?: string }> = [];

  for (let i = 0; i < accounts.length; i += CAP_SYNC_BATCH_SIZE) {
    const chunk = accounts.slice(i, i + CAP_SYNC_BATCH_SIZE);
    try {
      const res = await axios.post<{ failed?: Array<{ index?: number; error?: string }> }>(
        `${cfg.apiEndpoint}/${encodeURIComponent(cfg.siteKey)}/accounts/sync`,
        { secret: cfg.secretKey, accounts: chunk },
        { headers: { "Content-Type": "application/json" }, timeout: CAP_SYNC_TIMEOUT_MS },
      );
      const chunkFailed = Array.isArray(res.data?.failed) ? res.data.failed : [];
      synced += Math.max(0, chunk.length - chunkFailed.length);
      if (chunkFailed.length > 0) {
        for (const item of chunkFailed) {
          failed.push({
            index: typeof item.index === "number" ? i + item.index : undefined,
            error: item.error,
          });
        }
        logger.warn("[CapSync] 部分账号同步被拒绝", { count: chunkFailed.length, sample: chunkFailed.slice(0, 3) });
      }
    } catch (error) {
      logger.warn("[CapSync] 批次同步失败", {
        batchStart: i,
        batchSize: chunk.length,
        error: error instanceof Error ? error.message : String(error),
      });
      return { ok: false, synced, failed };
    }
  }

  return { ok: failed.length === 0, synced, failed };
}

export async function syncCapAccountUser(user: User | null | undefined): Promise<void> {
  if (!user?.id || user.deletedAt) return;
  try {
    await syncCapAccountsBatch([buildCapSyncAccountRecord(user)]);
  } catch (error) {
    logger.warn("[CapSync] 单用户同步失败", {
      userId: user.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function syncCapAccountDeleted(userId: string): Promise<void> {
  if (!userId) return;
  try {
    await syncCapAccountsBatch([{ id: userId, deleted: true }]);
  } catch (error) {
    logger.warn("[CapSync] 删除同步失败", {
      userId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/** 每个用户最多每天同步一次 `lastActive`，避免登录热路径产生过多出站请求。 */
export async function syncCapAccountLastActiveThrottled(user: User | null | undefined): Promise<void> {
  if (!user?.id || user.deletedAt) return;
  try {
    const claimed = await sharedStateStore.claim(`${LAST_ACTIVE_SYNC_PREFIX}${user.id}`, CAP_LAST_ACTIVE_SYNC_TTL_MS);
    if (!claimed) return;
    await syncCapAccountUser(user);
  } catch (error) {
    logger.warn("[CapSync] 节流 lastActive 同步失败", {
      userId: user.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

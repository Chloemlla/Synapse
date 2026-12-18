/**
 * 新手引导的本地进度记录。
 *
 * 按「身份」分开存：登录用户用账号 id，未登录游客用 guest——
 * 同一个浏览器换一个新账号登录时，这个账号的首次引导仍会自动出现。
 * 只记录「是否已经自动展示过 / 上次停在第几步 / 是否走完」，
 * 不含任何个人身份信息，也不上报服务器。
 */
const STORAGE_PREFIX = 'tianshi.tour.v1';

export interface TianshiTourRecord {
  autoSeen: boolean;
  lastStep: number;
  completed: boolean;
  updatedAt: number;
}

// localStorage 不可用（隐私模式、存储配额异常）时的本会话兜底：
// 至少保证同一次页面会话里不会反复自动弹出。
const memoryFallback = new Map<string, TianshiTourRecord>();

function canUseWindow(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

/** 账号 id 只做不可逆的短摘要再入键名——本地键里不出现原始账号标识。 */
function opaqueAccountId(raw: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < raw.length; index += 1) {
    hash ^= raw.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function tourIdentityKey(userId?: string | null): string {
  const id = typeof userId === 'string' ? userId.trim() : '';
  return id ? `user:${opaqueAccountId(id)}` : 'guest';
}

export function tourStorageKey(identity: string): string {
  return `${STORAGE_PREFIX}:${identity}`;
}

export function readTourRecord(identity: string): TianshiTourRecord | null {
  const key = tourStorageKey(identity);
  if (!canUseWindow()) return memoryFallback.get(key) ?? null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return memoryFallback.get(key) ?? null;
    const parsed = JSON.parse(raw) as Partial<TianshiTourRecord> | null;
    if (!parsed || typeof parsed !== 'object') return memoryFallback.get(key) ?? null;
    const lastStep = Number(parsed.lastStep);
    const updatedAt = Number(parsed.updatedAt);
    return {
      autoSeen: parsed.autoSeen === true,
      lastStep: Number.isFinite(lastStep) ? Math.max(0, Math.trunc(lastStep)) : 0,
      completed: parsed.completed === true,
      updatedAt: Number.isFinite(updatedAt) ? updatedAt : Date.now(),
    };
  } catch {
    return memoryFallback.get(key) ?? null;
  }
}

export function writeTourRecord(
  identity: string,
  patch: Partial<TianshiTourRecord>,
): TianshiTourRecord {
  const key = tourStorageKey(identity);
  const previous = readTourRecord(identity);
  const next: TianshiTourRecord = {
    autoSeen: patch.autoSeen ?? previous?.autoSeen ?? false,
    lastStep: patch.lastStep ?? previous?.lastStep ?? 0,
    completed: patch.completed ?? previous?.completed ?? false,
    updatedAt: patch.updatedAt ?? Date.now(),
  };
  memoryFallback.set(key, next);
  if (canUseWindow()) {
    try {
      window.localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // 存不下就只留本会话兜底，不打扰用户。
    }
  }
  return next;
}

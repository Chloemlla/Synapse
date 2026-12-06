import { useCallback, useEffect, useState } from 'react';
import { getMyPageAccess, type PageAccessMe } from '../api/pageAccess';
import { useAuth } from './useAuth';
import { getAuthRequestGeneration } from '../utils/authRequestGeneration';
import { useAuthStore } from '../stores/authStore';

/**
 * 读一次「我能看哪些页面」（`GET /api/page-access/me`），整个 SPA 会话内复用。
 *
 * 失败策略：拿不到时返回 `null`，调用方按「不过滤」处理——导航不该因为配置服务抖动而变空；
 * 真正的拦截仍在后端（接口侧 403）与路由守卫的默认放行之间保持同一口径：
 * 只有**明确知道**页面对该角色不可见时才隐藏。
 */
type Cached = { key: string; value: PageAccessMe | null };

let cached: Cached | null = null;
let inflight: { key: string; promise: Promise<PageAccessMe | null> } | null = null;
let revision = 0;
const listeners = new Set<() => void>();

const scopeKey = (userId?: string): string => `${userId ?? ''}:${getAuthRequestGeneration()}`;

export function invalidatePageAccessCache(): void {
  cached = null;
  inflight = null;
  revision += 1;
  listeners.forEach((listener) => listener());
}

function load(key: string): Promise<PageAccessMe | null> {
  if (cached?.key === key) return Promise.resolve(cached.value);
  if (inflight?.key !== key) {
    const startedRevision = revision;
    const request = getMyPageAccess()
      .then((data) => {
        if (startedRevision === revision && key === scopeKey(useAuthStore.getState().user?.id)) {
          cached = { key, value: data };
        }
        return data;
      })
      .catch(() => null)
      .finally(() => {
        if (inflight?.promise === request) inflight = null;
      });
    inflight = { key, promise: request };
  }
  return inflight.promise;
}

export interface UsePageAccessResult {
  loading: boolean;
  /** 可见页面路径；`undefined` = 尚未拿到（调用方不过滤）。 */
  visiblePaths: readonly string[] | undefined;
  /** 登记表里全部受管路径；`undefined` = 尚未拿到。 */
  registryPaths: readonly string[] | undefined;
  /** 已下线的页面 key（超管为空）。 */
  disabled: readonly string[];
  /** 已下线的页面路径（与 `disabled` 对应）。 */
  disabledPaths: readonly string[];
  isSuperAdmin: boolean;
  /** 重新拉取（改完配置后让导航立刻跟上）。 */
  refresh: () => Promise<void>;
}

export function usePageAccess(): UsePageAccessResult {
  const { user } = useAuth();
  const key = scopeKey(user?.id);
  const [cacheRevision, setCacheRevision] = useState(revision);
  const [data, setData] = useState<Cached | null>(cached?.key === key ? cached : null);
  const [loading, setLoading] = useState<boolean>(Boolean(user) && cached?.key !== key);

  useEffect(() => {
    const update = () => setCacheRevision(revision);
    listeners.add(update);
    return () => {
      listeners.delete(update);
    };
  }, []);

  useEffect(() => {
    if (!user) {
      setData(null);
      setLoading(false);
      return undefined;
    }
    let cancelled = false;
    const startedRevision = revision;
    if (cached?.key !== key) setLoading(true);
    void load(key).then((value) => {
      if (cancelled || startedRevision !== revision || key !== scopeKey(useAuthStore.getState().user?.id)) return;
      setData({ key, value });
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [user, key, cacheRevision]);

  const refresh = useCallback(async () => {
    invalidatePageAccessCache();
    if (!user) return;
    const startedRevision = revision;
    setLoading(true);
    const value = await load(key);
    if (startedRevision !== revision) return;
    setData({ key, value });
    setLoading(false);
  }, [user, key]);

  const visible = data?.key === key ? data.value : null;

  return {
    loading,
    visiblePaths: visible?.paths,
    registryPaths: visible?.registryPaths,
    disabled: visible?.disabled ?? [],
    disabledPaths: visible?.disabledPaths ?? [],
    isSuperAdmin: visible?.isSuperAdmin ?? user?.role === 'superadmin',
    refresh,
  };
}

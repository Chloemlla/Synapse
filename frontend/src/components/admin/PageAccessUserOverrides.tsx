import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FaInfoCircle, FaSearch, FaTimes, FaUserShield, FaUsers } from 'react-icons/fa';
import { api } from '@/api/api';
import { getBackendErrorMessage } from '@/utils/backendError';
import { InfoBadge, studioFieldClassName, studioGhostButtonClassName, studioSecondaryButtonClassName } from '@/components/studioTheme';
import { cn } from '@/lib/utils';
import type { PageAccessSitePage } from '@/api/pageAccess';

/**
 * 单用户调整：在角色集合之上，对某个账号**额外授予**或**额外收回**页面。
 *
 * 三种状态而不是两个勾选框：只给「授予」时无法表达「这个账号要收回默认能看到的一页」，
 * 而两个独立勾选框又允许「同时授予和收回」这种没有意义的组合。
 *
 * 语义（后端 `resolveSitePagesForAccount` 的同一口径）：
 *   最终可见 = 角色集合 + 额外授予 − 额外收回 − 已下线
 */
export type PageOverrideState = 'inherit' | 'grant' | 'revoke';

export interface UserPageOverride {
  grant: string[];
  revoke: string[];
}

export interface PageAccessUserOverridesProps {
  sitePages: PageAccessSitePage[];
  overrides: Record<string, UserPageOverride>;
  onChange: (next: Record<string, UserPageOverride>) => void;
}

interface PickedUser {
  id: string;
  username: string;
  email?: string;
  role?: string;
}

const SEARCH_PAGE_SIZE = 6;
const MAX_PICKED = 6;

function stateOf(override: UserPageOverride | undefined, key: string): PageOverrideState {
  if (override?.grant.includes(key)) return 'grant';
  if (override?.revoke.includes(key)) return 'revoke';
  return 'inherit';
}

function withState(override: UserPageOverride, key: string, state: PageOverrideState): UserPageOverride {
  const grant = override.grant.filter((item) => item !== key);
  const revoke = override.revoke.filter((item) => item !== key);
  if (state === 'grant') grant.push(key);
  if (state === 'revoke') revoke.push(key);
  return { grant, revoke };
}

function isEmptyOverride(override: UserPageOverride | undefined): boolean {
  return !override || (override.grant.length === 0 && override.revoke.length === 0);
}

export const PageAccessUserOverrides: React.FC<PageAccessUserOverridesProps> = ({ sitePages, overrides, onChange }) => {
  const [keyword, setKeyword] = useState('');
  const [results, setResults] = useState<PickedUser[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [picked, setPicked] = useState<PickedUser[]>([]);
  const [activeUserId, setActiveUserId] = useState<string>('');
  const searchSeq = useRef(0);

  /** 已有单独调整的账号：没有用户资料时直接用 id 占位，至少能让超管看出「谁被调整过」。 */
  const overrideIds = useMemo(() => Object.keys(overrides).filter((id) => !isEmptyOverride(overrides[id])), [overrides]);

  const mergedPicked = useMemo(() => {
    const byId = new Map<string, PickedUser>();
    for (const user of [...picked, ...results]) byId.set(user.id, user);
    return [...byId.values()];
  }, [picked, results]);

  useEffect(() => {
    const trimmed = keyword.trim();
    if (!trimmed) {
      setResults([]);
      setSearchError(null);
      return undefined;
    }
    const seq = searchSeq.current + 1;
    searchSeq.current = seq;
    const timer = window.setTimeout(() => {
      setSearching(true);
      setSearchError(null);
      void api
        .get('/api/admin/users', {
          params: { envelope: 1, pageSize: SEARCH_PAGE_SIZE, keyword: trimmed },
        })
        .then((response) => {
          if (searchSeq.current !== seq) return;
          const users = (response.data?.users ?? []) as Array<Record<string, unknown>>;
          setResults(
            users.map((user) => ({
              id: String(user.id ?? ''),
              username: String(user.username ?? user.email ?? user.id ?? ''),
              email: typeof user.email === 'string' ? user.email : undefined,
              role: typeof user.role === 'string' ? user.role : undefined,
            })).filter((user) => user.id),
          );
        })
        .catch((error) => {
          if (searchSeq.current !== seq) return;
          setSearchError(getBackendErrorMessage(error, '搜索用户失败'));
          setResults([]);
        })
        .finally(() => {
          if (searchSeq.current === seq) setSearching(false);
        });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [keyword]);

  const pick = useCallback((user: PickedUser) => {
    setPicked((previous) => (previous.some((item) => item.id === user.id) ? previous : [...previous, user].slice(0, MAX_PICKED)));
    setActiveUserId(user.id);
  }, []);

  const dismiss = useCallback((userId: string) => {
    setPicked((previous) => previous.filter((item) => item.id !== userId));
    setActiveUserId((current) => (current === userId ? '' : current));
  }, []);

  const activeOverride = overrides[activeUserId] ?? { grant: [], revoke: [] };

  const setPageState = (key: string, state: PageOverrideState) => {
    if (!activeUserId) return;
    const next = { ...overrides };
    const updated = withState(activeOverride, key, state);
    if (isEmptyOverride(updated)) delete next[activeUserId];
    else next[activeUserId] = updated;
    onChange(next);
  };

  const clearOverride = (userId: string) => {
    const next = { ...overrides };
    delete next[userId];
    onChange(next);
  };

  const overrideList = useMemo(
    () =>
      overrideIds.map((id) => {
        const user = mergedPicked.find((item) => item.id === id);
        return {
          id,
          label: user ? user.username : `ID ${id}`,
          email: user?.email,
          role: user?.role,
          grant: overrides[id]?.grant ?? [],
          revoke: overrides[id]?.revoke ?? [],
        };
      }),
    [mergedPicked, overrideIds, overrides],
  );

  const labelOf = useCallback(
    (key: string) => sitePages.find((page) => page.key === key)?.label ?? key,
    [sitePages],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start gap-2 text-xs leading-5 text-slate-600">
        <FaInfoCircle className="mt-1 h-3 w-3 shrink-0 text-slate-400" aria-hidden />
        <p className="min-w-0">
          角色集合决定「默认能看什么」；这里对个别账号做微调：<strong>额外授予</strong>在角色集合上做并集，
          <strong>额外收回</strong>做差集（收回优先）。已下线的页面对任何人都不可见，单用户授予也盖不过下线。
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex min-w-0 flex-1 items-center sm:max-w-sm">
          <FaSearch className="pointer-events-none absolute left-3 h-3 w-3 text-slate-400" aria-hidden />
          <input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="按用户名或邮箱搜索"
            aria-label="搜索用户"
            className={cn(studioFieldClassName, 'py-2 pl-8')}
          />
        </label>
        <span className="text-[11px] text-slate-400">{searching ? '搜索中…' : keyword.trim() ? `命中 ${results.length} 个` : '输入关键字开始搜索'}</span>
      </div>

      {searchError && <p role="alert" className="text-xs text-rose-600">{searchError}</p>}

      {keyword.trim() && results.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {results.map((user) => (
            <button
              key={user.id}
              type="button"
              onClick={() => pick(user)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium transition',
                activeUserId === user.id
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-white text-slate-600 hover:border-slate-400',
              )}
            >
              {user.role === 'admin' || user.role === 'superadmin' ? (
                <FaUserShield className="h-2.5 w-2.5" />
              ) : (
                <FaUsers className="h-2.5 w-2.5" />
              )}
              {user.username}
              <span className="text-slate-400">{user.role ?? 'user'}</span>
            </button>
          ))}
        </div>
      )}

      {mergedPicked.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {mergedPicked.map((user) => (
            <button
              key={user.id}
              type="button"
              onClick={() => setActiveUserId(user.id)}
              aria-pressed={activeUserId === user.id}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium transition',
                activeUserId === user.id
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-white text-slate-600 hover:border-slate-400',
              )}
            >
              {user.username}
              {overrides[user.id] && (
                <span className={activeUserId === user.id ? 'text-slate-300' : 'text-amber-600'}>已调整</span>
              )}
              <span
                role="button"
                tabIndex={0}
                aria-label={`移除 ${user.username}`}
                onClick={(event) => {
                  event.stopPropagation();
                  dismiss(user.id);
                }}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return;
                  event.preventDefault();
                  event.stopPropagation();
                  dismiss(user.id);
                }}
                className="ml-0.5 inline-flex h-3.5 w-3.5 items-center justify-center rounded-full opacity-70 hover:opacity-100"
              >
                <FaTimes className="h-2.5 w-2.5" />
              </span>
            </button>
          ))}
        </div>
      )}

      {activeUserId ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-slate-500">
              正在调整：
              <span className="font-semibold text-slate-800">
                {mergedPicked.find((user) => user.id === activeUserId)?.username ?? activeUserId}
              </span>
            </p>
            <button
              type="button"
              className={studioGhostButtonClassName}
              onClick={() => clearOverride(activeUserId)}
              disabled={!overrides[activeUserId]}
            >
              恢复为该角色的默认可见
            </button>
          </div>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {sitePages.map((page) => {
              const state = stateOf(overrides[activeUserId], page.key);
              return (
                <div
                  key={page.key}
                  className={cn(
                    'flex min-w-0 items-center gap-2 rounded-2xl border px-2.5 py-1.5',
                    state === 'grant'
                      ? 'border-emerald-200 bg-emerald-50/60'
                      : state === 'revoke'
                        ? 'border-rose-200 bg-rose-50/60'
                        : 'border-slate-200 bg-white',
                  )}
                >
                  <span className="min-w-0 flex-1 truncate text-xs text-slate-700">{page.label}</span>
                  <div className="flex shrink-0 gap-1">
                    {(
                      [
                        ['inherit', '跟随'],
                        ['grant', '授予'],
                        ['revoke', '收回'],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={state === value}
                        onClick={() => setPageState(page.key, value)}
                        className={cn(
                          'rounded-full border px-2 py-0.5 text-[10px] font-semibold transition',
                          state === value
                            ? 'border-slate-900 bg-slate-900 text-white'
                            : 'border-slate-200 bg-white text-slate-500 hover:border-slate-400',
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <p className="text-[11px] text-slate-400">搜索并选中一个账号后，可以逐页设置「跟随角色 / 额外授予 / 额外收回」。</p>
      )}

      {overrideList.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3">
          <p className="text-[10px] font-semibold tracking-[0.2em] text-slate-400">已单独调整的账号（{overrideList.length}）</p>
          <ul className="mt-2 space-y-1.5">
            {overrideList.map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                <button
                  type="button"
                  onClick={() => setActiveUserId(entry.id)}
                  className="min-w-0 break-all font-medium text-slate-800 hover:underline"
                >
                  {entry.label}
                </button>
                {entry.role && <span className="text-slate-400">{entry.role}</span>}
                {entry.grant.length > 0 && (
                  <InfoBadge tone="emerald">
                    额外授予 {entry.grant.map(labelOf).slice(0, 3).join('、')}
                    {entry.grant.length > 3 ? ` 等 ${entry.grant.length} 页` : ''}
                  </InfoBadge>
                )}
                {entry.revoke.length > 0 && (
                  <InfoBadge tone="rose">
                    收回 {entry.revoke.map(labelOf).slice(0, 3).join('、')}
                    {entry.revoke.length > 3 ? ` 等 ${entry.revoke.length} 页` : ''}
                  </InfoBadge>
                )}
                <button
                  type="button"
                  className={cn(studioSecondaryButtonClassName, 'ml-auto px-2 py-1 text-[10px]')}
                  onClick={() => clearOverride(entry.id)}
                >
                  清除该账号调整
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

export default PageAccessUserOverrides;

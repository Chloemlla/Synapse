import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  FaCheck,
  FaEyeSlash,
  FaInfoCircle,
  FaPowerOff,
  FaSave,
  FaSyncAlt,
  FaUndoAlt,
  FaUserShield,
  FaUsers,
} from 'react-icons/fa';
import {
  getPageAccessSetting,
  resetPageAccessSetting,
  updatePageAccessSetting,
  type PageAccessSetting,
  type PageAccessSitePage,
} from '@/api/pageAccess';
import { invalidatePageAccessCache } from '@/hooks/usePageAccess';
import { useNotification } from '@/components/shared/Notification';
import { getBackendErrorMessage } from '@/utils/backendError';
import {
  InfoBadge,
  InfoPanel,
  InfoQueryHero,
  InfoQueryShell,
  InfoSectionTitle,
  studioFieldClassName,
  studioGhostButtonClassName,
  studioPrimaryButtonClassName,
  studioSecondaryButtonClassName,
} from '@/components/studioTheme';
import { StudioErrorState, StudioLoadingState } from '@/components/studioFeedback';
import { SecurityGate } from './SecurityGate';
import { PageAccessUserOverrides, type UserPageOverride } from './PageAccessUserOverrides';
import { useSecuritySession } from '@/hooks/useSecuritySession';
import { cn } from '@/lib/utils';

/**
 * 超管：站点页面的「给谁看」与「是否下线」。
 *
 * 语义（三条都直接对应后端 `services/pageAccessConfigService.ts`）：
 *  1. 每个页面有默认角色（登记表里写死）；这里勾选的是**最终集合**，不是增量；
 *  2. `下线` 与授权是两件事：下线优先，对除超管外的所有账号生效，超管仍能进来把它重新打开；
 *  3. 保存是覆盖式的，未传的角色集合保持原值 —— 界面上因此两份角色集合并排展示，避免「只改一边」的误解。
 *
 * 与「页面授权」（/admin/admin-scope）的分工：那边管**普通管理员**能进哪些管理页、对应哪些管理接口；
 * 这里管全站页面对普通用户与普通管理员的可见性，以及一键下线。管理页的 key 也可以在下线清单里。
 */
type RoleTab = 'user' | 'admin';

const GROUP_ORDER: Array<PageAccessSitePage['group']> = ['核心', '工具', '娱乐', '信息'];

export const PageAccessManager: React.FC = () => {
  const { setNotification } = useNotification();
  const { isActive: securitySessionActive } = useSecuritySession();
  const [setting, setSetting] = useState<PageAccessSetting | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [roleTab, setRoleTab] = useState<RoleTab>('user');
  const [keyword, setKeyword] = useState('');

  // 本地草稿：勾选与下线都先在本地改，点保存才写库（避免每点一下就冲一次接口）。
  const [userPages, setUserPages] = useState<string[]>([]);
  const [adminPages, setAdminPages] = useState<string[]>([]);
  const [disabled, setDisabled] = useState<string[]>([]);
  /** 单用户调整：在角色集合之上额外授予 / 额外收回。 */
  const [perUser, setPerUser] = useState<Record<string, UserPageOverride>>({});
  const [dirty, setDirty] = useState(false);

  /** 把后端的 perUser / perUserRevoked 两张表合并成「账号 → {授予, 收回}」的草稿结构。 */
  const composeOverrides = useCallback((value: PageAccessSetting): Record<string, UserPageOverride> => {
    const ids = new Set([...Object.keys(value.perUser ?? {}), ...Object.keys(value.perUserRevoked ?? {})]);
    const result: Record<string, UserPageOverride> = {};
    for (const id of ids) {
      const grant = value.perUser?.[id] ?? [];
      const revoke = value.perUserRevoked?.[id] ?? [];
      if (grant.length === 0 && revoke.length === 0) continue;
      result[id] = { grant: [...grant], revoke: [...revoke] };
    }
    return result;
  }, []);

  const applySetting = useCallback((value: PageAccessSetting) => {
    setSetting(value);
    setUserPages([...value.rolePages.user]);
    setAdminPages([...value.rolePages.admin]);
    setDisabled([...value.disabled]);
    setPerUser(composeOverrides(value));
    setDirty(false);
  }, [composeOverrides]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      applySetting(await getPageAccessSetting());
    } catch (err) {
      setError(getBackendErrorMessage(err, '读取页面配置失败'));
    } finally {
      setLoading(false);
    }
  }, [applySetting]);

  useEffect(() => {
    if (!securitySessionActive) return;
    void load();
  }, [load, securitySessionActive]);

  const rolePages = roleTab === 'admin' ? adminPages : userPages;
  const setRolePages = roleTab === 'admin' ? setAdminPages : setUserPages;

  const togglePage = (key: string) => {
    setRolePages((previous) => (previous.includes(key) ? previous.filter((item) => item !== key) : [...previous, key]));
    setDirty(true);
  };

  const toggleOffline = (key: string) => {
    setDisabled((previous) => (previous.includes(key) ? previous.filter((item) => item !== key) : [...previous, key]));
    setDirty(true);
  };

  const save = useCallback(async () => {
    setSaving(true);
    try {
      // 只提交非空条目：全空的账号等于「没有单独调整」，留在库里只会让界面多一行空记录。
      const grantMap: Record<string, string[]> = {};
      const revokeMap: Record<string, string[]> = {};
      for (const [userId, override] of Object.entries(perUser)) {
        if (override.grant.length === 0 && override.revoke.length === 0) continue;
        if (override.grant.length > 0) grantMap[userId] = override.grant;
        if (override.revoke.length > 0) revokeMap[userId] = override.revoke;
      }
      const next = await updatePageAccessSetting({
        rolePages: { user: userPages, admin: adminPages },
        disabled,
        perUser: grantMap,
        perUserRevoked: revokeMap,
      });
      applySetting(next);
      invalidatePageAccessCache();
      setNotification({ message: '页面可见性已保存', type: 'success' });
    } catch (err) {
      setNotification({ message: getBackendErrorMessage(err, '保存失败'), type: 'error' });
    } finally {
      setSaving(false);
    }
  }, [adminPages, applySetting, disabled, perUser, setNotification, userPages]);

  const reset = useCallback(async () => {
    setSaving(true);
    try {
      applySetting(await resetPageAccessSetting());
      invalidatePageAccessCache();
      setNotification({ message: '已恢复登记表默认值', type: 'success' });
    } catch (err) {
      setNotification({ message: getBackendErrorMessage(err, '恢复默认失败'), type: 'error' });
    } finally {
      setSaving(false);
    }
  }, [applySetting, setNotification]);

  const visiblePages = useMemo(() => {
    if (!setting) return [];
    const kw = keyword.trim();
    return setting.sitePages.filter((page) => !kw || page.label.includes(kw) || page.path.includes(kw) || page.key.includes(kw));
  }, [keyword, setting]);

  const grouped = useMemo(() => {
    return GROUP_ORDER.map((group) => ({
      group,
      pages: visiblePages.filter((page) => page.group === group),
    })).filter((entry) => entry.pages.length > 0);
  }, [visiblePages]);

  const offlineSet = new Set(disabled);

  return (
    <InfoQueryShell>
      <InfoQueryHero
        eyebrow="Page Access"
        title="页面可见性"
        description="决定普通用户与普通管理员能在导航里看到哪些页面，也可以把某个页面整体下线。下线对除超管外的所有账号生效；超管仍可进入，以便随时恢复。"
        icon={FaUserShield}
        tone="slate"
        meta={
          <>
            <InfoBadge tone="slate">超管专属</InfoBadge>
            <InfoBadge tone="emerald">保存后 15 秒内全站生效（配置在 Redis 缓存 30 分钟，写入即失效）</InfoBadge>
            <InfoBadge tone="amber">下线的页面请求侧同样会被拒绝</InfoBadge>
          </>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <button type="button" className={studioSecondaryButtonClassName} onClick={() => void load()} disabled={loading || saving}>
              <FaSyncAlt className="h-3.5 w-3.5" />
              重新读取
            </button>
            <button type="button" className={studioSecondaryButtonClassName} onClick={() => void reset()} disabled={saving}>
              <FaUndoAlt className="h-3.5 w-3.5" />
              恢复默认
            </button>
            <button type="button" className={studioPrimaryButtonClassName} onClick={() => void save()} disabled={saving || !dirty}>
              <FaSave className="h-3.5 w-3.5" />
              {saving ? '保存中…' : dirty ? '保存更改' : '已保存'}
            </button>
          </div>
        }
      />

      {!securitySessionActive ? (
        <div className="mt-6">
          <SecurityGate
            title="修改页面可见性前请先验证身份"
            description="这一页决定全站导航能出现哪些入口。验证后会复用同一枚安全会话（几分钟有效）。"
          />
        </div>
      ) : error ? (
        <div className="mt-6">
          <StudioErrorState message={error} onRetry={() => void load()} />
        </div>
      ) : loading && !setting ? (
        <div className="mt-6">
          <StudioLoadingState text="正在读取页面配置…" minHeightClassName="min-h-[240px]" />
        </div>
      ) : setting ? (
        <div className="mt-6 space-y-6">
          <InfoPanel compact>
            <div className="flex flex-wrap items-start gap-2 text-xs leading-5 text-slate-600">
              <FaInfoCircle className="mt-1 h-3 w-3 shrink-0 text-slate-400" aria-hidden />
              <p className="min-w-0">
                勾选框决定「这一页对当前角色可见」；<strong>下线</strong>优先级更高，对普通用户与普通管理员同时生效。
                标注「无接口范围」的页面只有前端壳，接口由其它页面或公开接口提供，因此下线它不会连带关掉公开接口。
              </p>
            </div>
          </InfoPanel>

          <InfoPanel>
            <InfoSectionTitle
              title="角色可见页面"
              description="两种角色各自一份集合；保存时两份一起写，不会因为只改一边而清空另一边。"
              icon={FaUsers}
              tone="slate"
            />

            <div className="mb-4 flex flex-wrap items-center gap-2">
              {(['user', 'admin'] as const).map((role) => {
                const active = roleTab === role;
                const count = role === 'user' ? userPages.length : adminPages.length;
                return (
                  <button
                    key={role}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setRoleTab(role)}
                    className={cn(
                      'inline-flex items-center gap-2 rounded-2xl border px-3.5 py-2 text-sm font-medium transition',
                      active
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-400',
                    )}
                  >
                    {role === 'user' ? <FaUsers className="h-3.5 w-3.5" /> : <FaUserShield className="h-3.5 w-3.5" />}
                    {role === 'user' ? '普通用户' : '普通管理员'}
                    <span className={cn('text-[11px]', active ? 'text-slate-400' : 'text-slate-400')}>{count} 页</span>
                  </button>
                );
              })}
              <label className="ml-auto flex min-w-0 flex-1 items-center sm:max-w-xs">
                <input
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                  placeholder="搜页面名或路径"
                  aria-label="搜索页面"
                  className={cn(studioFieldClassName, 'py-2')}
                />
              </label>
            </div>

            <div className="space-y-5">
              {grouped.map((entry) => (
                <div key={entry.group}>
                  <p className="mb-2 text-[10px] font-semibold tracking-[0.2em] text-slate-400">{entry.group}</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {entry.pages.map((page) => {
                      const granted = rolePages.includes(page.key);
                      const offline = offlineSet.has(page.key);
                      // 普通用户不能持有管理员专属页面：后端有管理员闸门，授了只会「页面能开、请求全 403」。
                      const notGrantable = roleTab === 'user' && !page.defaultRoles.includes('user');
                      return (
                        <div
                          key={page.key}
                          className={cn(
                            'flex min-w-0 items-start gap-2 rounded-2xl border px-3 py-2.5',
                            offline ? 'border-rose-200 bg-rose-50/60' : 'border-slate-200 bg-white',
                          )}
                        >
                          <button
                            type="button"
                            aria-pressed={granted}
                            aria-label={`${granted ? '取消' : '授予'}${page.label}`}
                            onClick={() => togglePage(page.key)}
                            disabled={notGrantable}
                            title={notGrantable ? '管理员专属页面，不能授予普通用户' : undefined}
                            className={cn(
                              'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-2xl border transition',
                              granted ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 text-transparent',
                              notGrantable && 'cursor-not-allowed opacity-40',
                            )}
                          >
                            <FaCheck className="h-2.5 w-2.5" />
                          </button>
                          <div className="min-w-0 flex-1">
                            <p className="break-words text-sm font-medium text-slate-800">{page.label}</p>
                            <p className="break-all text-[11px] text-slate-500">{page.path}</p>
                            <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400">
                              <span>{page.apiScopeCount > 0 ? `${page.apiScopeCount} 个接口前缀` : '无接口范围'}</span>
                              <span>·</span>
                              <span>默认：{page.defaultRoles.includes('user') ? '用户+管理员' : '仅管理员'}</span>
                              {notGrantable && <span>· 不可授予普通用户</span>}
                              {offline && <InfoBadge tone="rose">已下线</InfoBadge>}
                            </p>
                          </div>
                          <button
                            type="button"
                            aria-pressed={offline}
                            onClick={() => toggleOffline(page.key)}
                            title={offline ? '重新上线' : '下线这个页面'}
                            className={cn(
                              'inline-flex shrink-0 items-center gap-1 rounded-2xl border px-2 py-1 text-[10px] font-semibold transition',
                              offline
                                ? 'border-rose-300 bg-white text-rose-700 hover:border-rose-400'
                                : 'border-slate-200 bg-white text-slate-500 hover:border-slate-400 hover:text-slate-800',
                            )}
                          >
                            {offline ? <FaPowerOff className="h-2.5 w-2.5" /> : <FaEyeSlash className="h-2.5 w-2.5" />}
                            {offline ? '上线' : '下线'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </InfoPanel>

          <InfoPanel>
            <InfoSectionTitle
              title="单用户调整"
              description="在不改变整个角色的前提下，对个别账号额外授予或额外收回页面；收回优先于授予，已下线的页面不受影响。"
              icon={FaUserShield}
              tone="sky"
            />
            <PageAccessUserOverrides
              sitePages={setting.sitePages}
              overrides={perUser}
              onChange={(next) => {
                setPerUser(next);
                setDirty(true);
              }}
            />
          </InfoPanel>

          <InfoPanel compact>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-800">管理页下线</p>
                <p className="mt-1 break-words text-xs leading-5 text-slate-500">
                  管理页的 key 也可以下线；它的「谁能进」仍由
                  {' '}
                  <Link className="underline decoration-slate-300 underline-offset-2 hover:text-slate-900" to="/admin/admin-scope">
                    页面授权
                  </Link>
                  {' '}
                  控制。下线后除超管外一律 403。
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {setting.adminPages.map((page) => {
                  const offline = offlineSet.has(page.key);
                  return (
                    <button
                      key={page.key}
                      type="button"
                      aria-pressed={offline}
                      onClick={() => toggleOffline(page.key)}
                      className={cn(
                        'rounded-full border px-3 py-1 text-[11px] font-medium transition',
                        offline
                          ? 'border-rose-300 bg-rose-50 text-rose-700'
                          : 'border-slate-200 bg-white text-slate-600 hover:border-slate-400',
                      )}
                    >
                      {page.label}
                      {offline ? ' · 已下线' : ''}
                    </button>
                  );
                })}
              </div>
            </div>
          </InfoPanel>

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={studioPrimaryButtonClassName} onClick={() => void save()} disabled={saving || !dirty}>
              <FaSave className="h-3.5 w-3.5" />
              {saving ? '保存中…' : '保存更改'}
            </button>
            <button type="button" className={studioGhostButtonClassName} onClick={() => void load()} disabled={saving}>
              放弃未保存的修改
            </button>
            {setting.updatedAt && (
              <span className="text-[11px] text-slate-400">
                上次保存：{new Date(setting.updatedAt).toLocaleString()} · 操作者 {setting.updatedBy || '未知'}
              </span>
            )}
            {setting.isDefault && <InfoBadge tone="slate">当前是默认配置</InfoBadge>}
          </div>
        </div>
      ) : null}
    </InfoQueryShell>
  );
};

export default PageAccessManager;

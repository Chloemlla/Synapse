import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  FaCheck,
  FaExclamationTriangle,
  FaInfoCircle,
  FaSave,
  FaSyncAlt,
  FaUndoAlt,
  FaUserShield,
  FaUsers,
} from 'react-icons/fa';
import {
  getAdminScopeSetting,
  resetAdminScopeSetting,
  updateAdminScopeSetting,
  type AdminScopePageOption,
  type AdminScopeSetting,
} from '@/api/adminScope';
import { invalidateAdminScopeCache } from '@/hooks/useAdminScope';
import { useAuth } from '@/hooks/useAuth';
import { useNotification } from '@/components/shared/Notification';
import ConfirmModal from '@/components/modals/ConfirmModal';
import { isSuperAdmin } from '@/utils/rbac';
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
import {
  StudioErrorState,
  StudioLoadingState,
} from '@/components/studioFeedback';
import { cn } from '@/lib/utils';

/**
 * 超管：管理「普通管理员能看到的页面」。
 *
 * 与后端 `src/routes/admin/adminScope.ts` 一一对应：
 *   GET  /api/admin/admin-scope/setting  读全部可授权页面 + 当前默认授权 + 按用户覆盖
 *   PUT  /api/admin/admin-scope/setting  覆盖式保存
 *   DELETE /api/admin/admin-scope/setting 恢复默认
 *
 * 两条容易踩错、因此写在界面上的语义：
 *   1. **最终可见 = 默认授权 ∪ 该用户的覆盖**（覆盖是增量，不是替换）；
 *   2. 标注「无 API 范围」的页面只有入口、没有自己的后台接口 —— 授了它，页面里的请求仍会被
 *      服务端的页面授权守卫拒掉（fail-closed），所以这是登记表缺 `apiPrefixes`，不是权限问题。
 */

interface PagePickerProps {
  options: AdminScopePageOption[];
  selected: readonly string[];
  onToggle: (key: string) => void;
  onSetAll: (keys: string[], mode: 'add' | 'remove') => void;
  keyword: string;
  onKeywordChange: (value: string) => void;
  disabled?: boolean;
  idPrefix: string;
}

const PagePicker: React.FC<PagePickerProps> = ({
  options,
  selected,
  onToggle,
  onSetAll,
  keyword,
  onKeywordChange,
  disabled = false,
  idPrefix,
}) => {
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const filtered = useMemo(() => {
    const query = keyword.trim().toLowerCase();
    if (!query) return options;
    return options.filter(
      (option) =>
        option.key.toLowerCase().includes(query) || option.label.toLowerCase().includes(query),
    );
  }, [options, keyword]);

  return (
    <div className='min-w-0'>
      <div className='flex flex-wrap items-center gap-2'>
        <input
          type='search'
          value={keyword}
          onChange={(event) => onKeywordChange(event.target.value)}
          placeholder='搜索页面（名称或 key）'
          aria-label='搜索可授权页面'
          className={cn(studioFieldClassName, 'w-full sm:w-64')}
        />
        <button
          type='button'
          disabled={disabled || filtered.length === 0}
          onClick={() => onSetAll(filtered.map((option) => option.key), 'add')}
          className={cn(studioSecondaryButtonClassName, 'px-3 py-2 text-xs disabled:opacity-50')}
        >
          勾选当前 {filtered.length} 项
        </button>
        <button
          type='button'
          disabled={disabled || filtered.length === 0}
          onClick={() => onSetAll(filtered.map((option) => option.key), 'remove')}
          className={cn(studioGhostButtonClassName, 'px-3 py-2 text-xs disabled:opacity-50')}
        >
          清空当前 {filtered.length} 项
        </button>
        <span className='text-xs text-slate-500'>已选 {selected.length} 项</span>
      </div>

      <ul className='mt-3 grid max-h-96 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 xl:grid-cols-3'>
        {filtered.map((option) => {
          const checked = selectedSet.has(option.key);
          const inputId = `${idPrefix}-${option.key}`;
          return (
            <li key={option.key}>
              <label
                htmlFor={inputId}
                className={cn(
                  'flex min-h-11 cursor-pointer items-start gap-2 rounded-2xl border px-3 py-2.5 text-left transition',
                  checked
                    ? 'border-sky-200 bg-sky-50/70'
                    : 'border-slate-200 bg-white hover:border-slate-300',
                  disabled && 'cursor-not-allowed opacity-60',
                )}
              >
                <input
                  id={inputId}
                  type='checkbox'
                  checked={checked}
                  disabled={disabled}
                  onChange={() => onToggle(option.key)}
                  className='mt-0.5 size-4 shrink-0 rounded border-slate-300 text-slate-900'
                />
                <span className='min-w-0'>
                  <span className='block truncate text-sm font-semibold text-slate-800'>
                    {option.label}
                  </span>
                  <span className='mt-0.5 flex flex-wrap items-center gap-1.5'>
                    <code className='rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-500'>
                      {option.key}
                    </code>
                    {option.apiScopeCount === 0 ? (
                      <span className='rounded-full border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700'>
                        无 API 范围
                      </span>
                    ) : (
                      <span className='text-[10px] text-slate-400'>
                        {option.apiScopeCount} 个 API 前缀
                      </span>
                    )}
                  </span>
                </span>
              </label>
            </li>
          );
        })}
        {filtered.length === 0 ? (
          <li className='col-span-full rounded-2xl border border-dashed border-slate-200 bg-slate-50/80 px-3 py-6 text-center text-sm text-slate-500'>
            没有匹配的页面。换个关键词，或清空搜索框查看全部页面。
          </li>
        ) : null}
      </ul>
    </div>
  );
};

const AdminScopeManager: React.FC = () => {
  const { user } = useAuth();
  const { setNotification } = useNotification();
  const canManage = isSuperAdmin(user?.role);

  const [setting, setSetting] = useState<AdminScopeSetting | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draftDefaults, setDraftDefaults] = useState<string[]>([]);
  const [draftPerUser, setDraftPerUser] = useState<Record<string, string[]>>({});
  const [dirty, setDirty] = useState(false);
  const [defaultKeyword, setDefaultKeyword] = useState('');
  const [perUserKeyword, setPerUserKeyword] = useState('');
  const [activeUserId, setActiveUserId] = useState('');
  const [newUserId, setNewUserId] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getAdminScopeSetting();
      setSetting(data);
      setDraftDefaults(data.defaultPages);
      setDraftPerUser(data.perUser);
      setDirty(false);
      setActiveUserId((prev) => (prev && data.perUser[prev] ? prev : Object.keys(data.perUser)[0] ?? ''));
    } catch (err) {
      setError(getBackendErrorMessage(err, '获取页面授权配置失败'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!canManage) {
      setLoading(false);
      return;
    }
    void load();
  }, [canManage, load]);

  const options = setting?.availablePages ?? [];

  const toggleDefault = useCallback((key: string) => {
    setDraftDefaults((prev) => (prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]));
    setDirty(true);
  }, []);

  const setDefaultAll = useCallback((keys: string[], mode: 'add' | 'remove') => {
    if (keys.length === 0) return;
    setDraftDefaults((prev) =>
      mode === 'add'
        ? Array.from(new Set([...prev, ...keys]))
        : prev.filter((key) => !keys.includes(key)),
    );
    setDirty(true);
  }, []);

  const togglePerUser = useCallback((userId: string, key: string) => {
    setDraftPerUser((prev) => {
      const current = prev[userId] ?? [];
      const next = current.includes(key) ? current.filter((item) => item !== key) : [...current, key];
      return { ...prev, [userId]: next };
    });
    setDirty(true);
  }, []);

  const setPerUserAll = useCallback((userId: string, keys: string[], mode: 'add' | 'remove') => {
    if (keys.length === 0) return;
    setDraftPerUser((prev) => {
      const current = prev[userId] ?? [];
      const next =
        mode === 'add'
          ? Array.from(new Set([...current, ...keys]))
          : current.filter((key) => !keys.includes(key));
      return { ...prev, [userId]: next };
    });
    setDirty(true);
  }, []);

  const removeUser = useCallback((userId: string) => {
    setDraftPerUser((prev) => {
      const next = { ...prev };
      delete next[userId];
      return next;
    });
    setActiveUserId((prev) => (prev === userId ? '' : prev));
    setDirty(true);
  }, []);

  // F4-22：perUser 的键是账号里的原始 userId，界面只拿到 ID（后端未返回用户名），
  // 这里补一键复制，方便管理员拿去核对是哪位普通管理员。
  const copyUserId = useCallback((userId: string) => {
    navigator.clipboard.writeText(userId).then(
      () => setNotification({ type: 'success', message: '已复制用户 ID' }),
      () => setNotification({ type: 'warning', message: '复制失败，请手动复制' }),
    );
  }, [setNotification]);

  const addOrSelectUser = useCallback(() => {
    if (!setting || loading || error || saving) return;
    const id = newUserId.trim();
    if (!id) {
      setNotification({ type: 'warning', message: '请先填写普通管理员的用户 ID' });
      return;
    }
    setDraftPerUser((prev) => (prev[id] ? prev : { ...prev, [id]: [] }));
    setActiveUserId(id);
    setNewUserId('');
    setDirty(true);
  }, [newUserId, setting, loading, error, saving, setNotification]);

  const save = useCallback(async () => {
    if (!setting || loading || error || saving || !dirty) return;
    setSaving(true);
    try {
      const data = await updateAdminScopeSetting({
        defaultPages: draftDefaults,
        perUser: draftPerUser,
      });
      setSetting(data);
      setDraftDefaults(data.defaultPages);
      setDraftPerUser(data.perUser);
      setDirty(false);
      // 让当前会话（若是超管自己的界面）与后续导航过滤拿到新配置
      invalidateAdminScopeCache();
      setNotification({ type: 'success', message: '页面授权已保存，普通管理员下次加载导航即生效' });
    } catch (err) {
      setNotification({ type: 'error', message: getBackendErrorMessage(err, '保存页面授权失败') });
    } finally {
      setSaving(false);
    }
  }, [draftDefaults, draftPerUser, setting, loading, error, saving, dirty, setNotification]);

  const resetToDefault = useCallback(async () => {
    setConfirmReset(false);
    setSaving(true);
    try {
      const data = await resetAdminScopeSetting();
      setSetting(data);
      setDraftDefaults(data.defaultPages);
      setDraftPerUser(data.perUser);
      setActiveUserId('');
      setDirty(false);
      invalidateAdminScopeCache();
      setNotification({ type: 'success', message: '已恢复后端默认授权' });
    } catch (err) {
      setNotification({ type: 'error', message: getBackendErrorMessage(err, '恢复默认授权失败') });
    } finally {
      setSaving(false);
    }
  }, [setNotification]);

  const perUserIds = useMemo(() => Object.keys(draftPerUser).sort(), [draftPerUser]);

  if (!canManage) {
    return (
      <InfoQueryShell>
        <InfoPanel className='border-rose-200 bg-rose-50/70'>
          <p className='flex items-center gap-2 text-sm font-semibold text-rose-700'>
            <FaExclamationTriangle aria-hidden /> 该页面仅超级管理员可用。
          </p>
          <p className='mt-2 text-sm text-rose-700/80'>
            此页面用于配置普通管理员的页面授权，需要超级管理员权限。
          </p>
          <Link
            to='/admin'
            className={cn(studioSecondaryButtonClassName, 'mt-4 inline-flex w-fit items-center gap-2')}
          >
            返回管理总览
          </Link>
        </InfoPanel>
      </InfoQueryShell>
    );
  }

  return (
    <InfoQueryShell>
      <InfoQueryHero
        eyebrow='Access Control'
        title='普通管理员页面授权'
        description='决定普通管理员（role = admin）能看到哪些管理页面。最终可见 = 默认授权 ∪ 该用户的单独覆盖；总览始终可见。保存后普通管理员下次加载即生效（无需重启服务）。'
        icon={FaUserShield}
        meta={
          <>
            <InfoBadge tone='slate'>{options.length} 个可授权页面</InfoBadge>
            <InfoBadge tone={setting?.isDefault ? 'amber' : 'emerald'}>
              {setting?.isDefault ? '当前为默认授权' : '已自定义'}
            </InfoBadge>
            {dirty ? <InfoBadge tone='amber'>有未保存改动</InfoBadge> : null}
          </>
        }
        actions={
          <button
            type='button'
            onClick={() => void load()}
            disabled={loading || saving}
            className={cn(studioSecondaryButtonClassName, 'px-3 py-2 text-xs disabled:opacity-50')}
          >
            <FaSyncAlt className={loading ? 'animate-spin' : undefined} aria-hidden /> 重新读取
          </button>
        }
      />

      {error ? (
        <StudioErrorState
          className='mt-4'
          message={error}
          onRetry={() => void load()}
          retryLabel='重新读取'
        />
      ) : null}

      {!error && loading && !setting ? (
        <StudioLoadingState
          className='mt-4'
          minHeightClassName='min-h-[280px]'
          text='正在读取页面授权配置…'
        />
      ) : null}

      {setting ? (
        <InfoPanel className='mt-4'>
          <div className='flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500'>
            <span>
              最后更新：
              {setting.updatedAt ? new Date(setting.updatedAt).toLocaleString() : '（从未保存，使用默认值）'}
            </span>
            <span>操作者：{setting.updatedBy || '—'}</span>
          </div>
          <p className='mt-3 flex items-start gap-2 rounded-2xl border border-sky-100 bg-sky-50/70 px-3 py-2 text-[13px] leading-6 text-sky-800'>
            <FaInfoCircle className='mt-0.5 shrink-0' aria-hidden />
            <span>
              标记「无 API 范围」的页面只放出了入口：拿到授权的管理员打开后仍会用不了。
              先为该页面补齐接口范围，授权才会真正生效。
            </span>
          </p>
        </InfoPanel>
      ) : null}

      {setting ? (
        <>
        <InfoPanel className='mt-4'>
          <InfoSectionTitle
            title='默认授权'
            description='所有普通管理员都拿到的页面。留空表示「除总览外什么都不给」。'
            icon={FaUsers}
            eyebrow='Default'
            action={
              <button
                type='button'
                onClick={() => setConfirmReset(true)}
                disabled={saving || loading || !setting || !!error}
                className={cn(studioGhostButtonClassName, 'px-3 py-2 text-xs disabled:opacity-50')}
              >
                <FaUndoAlt aria-hidden /> 恢复后端默认
              </button>
            }
          />
          <div className='mt-4'>
            <PagePicker
              options={options}
              selected={draftDefaults}
              onToggle={toggleDefault}
              onSetAll={setDefaultAll}
              keyword={defaultKeyword}
              onKeywordChange={setDefaultKeyword}
              disabled={saving || loading || !setting || !!error}
              idPrefix='scope-default'
            />
          </div>
        </InfoPanel>

        <InfoPanel className='mt-4'>
          <InfoSectionTitle
            title='按用户覆盖'
            description='在默认授权之上，给某个普通管理员额外加页面（并集，不会减少默认授权）。'
            icon={FaUserShield}
            eyebrow='Per user'
          />

          <div className='mt-4 flex flex-wrap items-center gap-2'>
            <input
              type='text'
              value={newUserId}
              onChange={(event) => setNewUserId(event.target.value)}
              placeholder='普通管理员的用户 ID（如 1754476659129）'
              aria-label='要覆盖授权的用户 ID'
              className={cn(studioFieldClassName, 'w-full sm:w-80')}
            />
            <button
              type='button'
              onClick={addOrSelectUser}
              disabled={saving || loading || !setting || !!error}
              className={cn(studioSecondaryButtonClassName, 'px-3 py-2 text-xs disabled:opacity-50')}
            >
              添加 / 选择
            </button>
            <span className='text-xs text-slate-500'>
              用户 ID 可在「用户管理」列表里复制（用户名下方那行 ID）。
            </span>
          </div>

          {perUserIds.length === 0 ? (
            <p className='mt-4 rounded-2xl border border-dashed border-slate-200 bg-slate-50/80 px-3 py-6 text-center text-sm text-slate-500'>
              还没有按用户覆盖，所有普通管理员都使用默认授权。在上方填入用户 ID 并点「添加 / 选择」即可单独加页面。
            </p>
          ) : (
            <>
              <div className='mt-4 flex flex-wrap gap-2'>
                {perUserIds.map((userId) => {
                  const count = draftPerUser[userId]?.length ?? 0;
                  const active = activeUserId === userId;
                  return (
                    <button
                      key={userId}
                      type='button'
                      onClick={() => setActiveUserId(userId)}
                      aria-pressed={active}
                      className={cn(
                        'inline-flex min-h-11 items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 sm:min-h-0',
                        active
                          ? 'border-sky-300 bg-sky-50 text-sky-700'
                          : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300',
                      )}
                    >
                      <code className='font-mono' title={`用户 ID：${userId}`}>{userId}</code>
                      <span className='text-[10px] text-slate-400'>+{count}</span>
                    </button>
                  );
                })}
              </div>

              {activeUserId ? (
                <div className='mt-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-4'>
                  <div className='flex flex-wrap items-center justify-between gap-2'>
                    <div className='flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-800'>
                      <span>正在编辑：<code className='font-mono text-xs' title={`用户 ID：${activeUserId}`}>{activeUserId}</code></span>
                      <button
                        type='button'
                        onClick={() => copyUserId(activeUserId)}
                        title='复制用户 ID'
                        aria-label='复制用户 ID'
                        className={cn(studioGhostButtonClassName, 'px-2 py-1 text-xs')}
                      >
                        复制 ID
                      </button>
                    </div>
                    <button
                      type='button'
                      onClick={() => removeUser(activeUserId)}
                      disabled={saving || loading || !setting || !!error}
                      className={cn(studioGhostButtonClassName, 'px-3 py-2 text-xs text-rose-600 disabled:opacity-50')}
                    >
                      删除该用户覆盖
                    </button>
                  </div>
                  <div className='mt-3'>
                    <PagePicker
                      options={options}
                      selected={draftPerUser[activeUserId] ?? []}
                      onToggle={(key) => togglePerUser(activeUserId, key)}
                      onSetAll={(keys, mode) => setPerUserAll(activeUserId, keys, mode)}
                      keyword={perUserKeyword}
                      onKeywordChange={setPerUserKeyword}
                      disabled={saving || loading || !setting || !!error}
                      idPrefix={`scope-user-${activeUserId}`}
                    />
                  </div>
                </div>
              ) : null}
            </>
          )}
        </InfoPanel>

        <div className='sticky bottom-4 mt-4 flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white/90 px-4 py-3 shadow-sm backdrop-blur'>
          <button
            type='button'
            onClick={() => void save()}
            disabled={saving || loading || !setting || !!error || !dirty}
            className={cn(studioPrimaryButtonClassName, 'px-4 py-2 text-sm disabled:opacity-50')}
          >
            {saving ? <FaSyncAlt className='animate-spin' aria-hidden /> : <FaSave aria-hidden />}
            保存授权
          </button>
          <button
            type='button'
            onClick={() => {
              if (!setting) return;
              setDraftDefaults(setting.defaultPages);
              setDraftPerUser(setting.perUser);
              setDirty(false);
            }}
            disabled={saving || !dirty}
            className={cn(studioSecondaryButtonClassName, 'px-4 py-2 text-sm disabled:opacity-50')}
          >
            放弃改动
          </button>
          <span className='flex items-center gap-1.5 text-xs text-slate-500'>
            <FaCheck aria-hidden /> 保存为覆盖式写入：默认授权 + 按用户覆盖会整体替换为当前选择。
          </span>
        </div>
        </>
      ) : null}

      <ConfirmModal
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        onConfirm={() => void resetToDefault()}
        title='恢复默认授权'
        message='将删除已保存的配置，回到后端默认（仅 users / apikeys / apikey-billing / oauth 四个页面）。此操作会立即影响所有普通管理员的可见页面。'
        confirmText='确认恢复'
        type='danger'
      />
    </InfoQueryShell>
  );
};

export default AdminScopeManager;

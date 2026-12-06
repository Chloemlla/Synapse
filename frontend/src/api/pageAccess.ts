import { api } from './api';

/**
 * 站点页面可见性（后端 `src/routes/pageAccessRoutes.ts` 与 `src/routes/admin/pageAccess.ts`）。
 *
 * - `getMyPageAccess()`         任何登录账号：自己可见的页面路径 + 登记表全集（导航与深链守卫用）
 * - `getPageAccessSetting()`    超管：全部页面、默认角色、下线清单
 * - `updatePageAccessSetting()` 超管：覆盖式写入（未传字段保持原值）
 * - `resetPageAccessSetting()`  超管：恢复默认
 */

export interface PageAccessMe {
  role: string;
  isSuperAdmin: boolean;
  /** 可见页面 key。 */
  pages: string[];
  /** 可见页面路径（前端按它过滤导航）。 */
  paths: string[];
  /** 登记表里全部受管路径：不在其中的入口不受本配置影响。 */
  registryPaths: string[];
  /** 已下线页面 key（超管恒为空——他们要看得到才能恢复）。 */
  disabled: string[];
  /** 已下线页面路径：与 `disabled` 对应，供深链守卫区分「下线」与「未授权」。 */
  disabledPaths: string[];
  version: string;
}

export interface PageAccessSitePage {
  key: string;
  label: string;
  path: string;
  defaultRoles: string[];
  apiPrefixes: string[];
  apiScopeCount: number;
  group: string;
}

export interface PageAccessSetting {
  disabled: string[];
  rolePages: { user: string[]; admin: string[] };
  /** 按账号追加的页面（在角色集合之上做并集）。 */
  perUser: Record<string, string[]>;
  /** 按账号收回的页面（在角色集合之上做差集，优先于追加）。 */
  perUserRevoked: Record<string, string[]>;
  updatedAt: string | null;
  updatedBy: string;
  isDefault: boolean;
  sitePages: PageAccessSitePage[];
  adminPages: Array<{ key: string; label: string }>;
}

export interface PageAccessUpdatePayload {
  disabled?: string[];
  rolePages?: Partial<{ user: string[]; admin: string[] }>;
  perUser?: Record<string, string[]>;
  perUserRevoked?: Record<string, string[]>;
}

function ensureNoError<T extends object>(payload: unknown, fallback: string): T {
  if (!payload || typeof payload !== 'object') throw new Error(fallback);
  const record = payload as Record<string, unknown>;
  if (typeof record.error === 'string' && record.error) throw new Error(record.error);
  return payload as T;
}

export async function getMyPageAccess(): Promise<PageAccessMe> {
  const res = await api.get('/api/page-access/me');
  return ensureNoError<PageAccessMe>(res.data, '获取页面权限失败');
}

export async function getPageAccessSetting(): Promise<PageAccessSetting> {
  const res = await api.get('/api/admin/page-access/setting');
  return ensureNoError<PageAccessSetting>(res.data, '获取页面配置失败');
}

export async function updatePageAccessSetting(payload: PageAccessUpdatePayload): Promise<PageAccessSetting> {
  const res = await api.put('/api/admin/page-access/setting', payload);
  return ensureNoError<PageAccessSetting>(res.data, '保存页面配置失败');
}

export async function resetPageAccessSetting(): Promise<PageAccessSetting> {
  const res = await api.delete('/api/admin/page-access/setting');
  return ensureNoError<PageAccessSetting>(res.data, '恢复默认失败');
}

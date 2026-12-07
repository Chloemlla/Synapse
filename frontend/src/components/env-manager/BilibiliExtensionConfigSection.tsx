import { useCallback, useEffect, useRef, useState } from 'react';
import { FaCheck, FaEye, FaTrash, FaUndo } from 'react-icons/fa';
import { useNotification } from '../Notification';
import { useConfirm } from '../confirm/ConfirmDialogProvider';
import { useAuth } from '../../hooks/useAuth';
import { isSuperAdmin } from '../../utils/rbac';
import CollapsibleSection from './CollapsibleSection';
import { API_URL, authFetch, getAuthHeaders } from './api';
import { decryptAES256 } from './utils';
import { getBackendErrorMessage } from '../../utils/backendError';
import {
  studioFieldClassName,
  studioGhostButtonClassName,
  studioPrimaryButtonClassName,
  studioTileClassName,
} from '../studioTheme';

/**
 * B 站登录态同步扩展的部署配置（运行时环境变量）。
 *
 * 对应扩展下载接口 `/api/bilibili-cookie-sync/extension/download` 读取的三个键：
 *   BILIBILI_EXTENSION_PUBLIC_KEY  扩展公钥（manifest.key，固定扩展 ID）
 *   BILIBILI_EXTENSION_CLIENT_ID   Synapse OAuth public client（PKCE）
 *   BILIBILI_EXTENSION_BASE_URL    站点公网地址；留空回落到 BASE_URL
 *
 * 为什么走通用 `/api/admin/envs` 而不是新做一套运行时配置表：这三项都是「换部署就得改」的
 * 环境事实（和 MEDIA_TOOL_* 同性质），保存即写进运行时 env、下一次下载安装包立刻生效，
 * 不需要额外重启或缓存失效逻辑。三项缺任意一项时下载接口 fail-closed 返回 503。
 */

type ExtensionField = {
  key: string;
  label: string;
  description: string;
  placeholder: string;
  /** 可选值：允许置空（置空表示「未配置/回落」） */
  optional?: boolean;
  validate?: (value: string) => string | null;
};

const SECTION_KEY = 'bilibili-extension';

const FIELDS: ExtensionField[] = [
  {
    key: 'BILIBILI_EXTENSION_PUBLIC_KEY',
    label: '扩展公钥（manifest.key）',
    description:
      'DER 公钥的 base64 单行。用于固定扩展 ID，使 OAuth 回调 https://<扩展ID>.chromiumapp.org/ 始终匹配。生成命令见扩展 README。',
    placeholder: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A…',
    validate: (value) => (/^[A-Za-z0-9+/=]{100,}$/.test(value) ? null : '公钥应为 DER 公钥的 base64（长度至少 100 字符）。'),
  },
  {
    key: 'BILIBILI_EXTENSION_CLIENT_ID',
    label: 'OAuth 客户端 ID',
    description:
      '在「OAuth 管理」里创建的 public 客户端（授权码 + PKCE）。allowedScopes 需包含 bilibili-cookie-sync 与 openid/profile。',
    placeholder: 'syn_client_…',
    validate: (value) => (/^[A-Za-z0-9._-]{6,128}$/.test(value) ? null : '客户端 ID 只允许字母、数字与 . _ -，长度 6–128。'),
  },
  {
    key: 'BILIBILI_EXTENSION_BASE_URL',
    label: '站点地址（可选）',
    description: '写进安装包的 Synapse 地址。留空时沿用 BASE_URL；填了就必须是完整的 https 地址。',
    placeholder: 'https://chloemlla.com',
    optional: true,
    validate: (value) => {
      if (!value) return null;
      try {
        const url = new URL(value);
        return /^https?:$/.test(url.protocol) ? null : '只能使用 http/https 地址。';
      } catch {
        return '请填写完整的站点地址，例如 https://chloemlla.com。';
      }
    },
  },
];

type EnvRow = { key: string; value: unknown; configured?: boolean };

/** GET /api/admin/envs 既可能返回明文列表，也可能是 { data, iv } 加密载荷（G11-15）。 */
async function readEnvRows(userId: string | undefined): Promise<EnvRow[]> {
  const res = await authFetch(API_URL, { headers: getAuthHeaders() });
  const data = await res.json().catch(() => ({} as Record<string, unknown>));
  if (!res.ok) throw new Error(typeof data?.error === 'string' ? data.error : '读取环境变量失败');
  if (typeof data?.data === 'string' && data.data && typeof data?.iv === 'string' && data.iv) {
    if (!userId) throw new Error('缺少用户标识，无法读取环境变量');
    const parsed: unknown = JSON.parse(decryptAES256(data.data, data.iv, userId));
    return Array.isArray(parsed) ? (parsed as EnvRow[]) : [];
  }
  if (Array.isArray(data?.envs)) return data.envs as EnvRow[];
  if (data?.envs && typeof data.envs === 'object') {
    return Object.entries(data.envs as Record<string, unknown>).map(([key, value]) => ({ key, value }));
  }
  return [];
}

export interface BilibiliExtensionConfigSectionProps {
  isOpen: boolean;
  onToggle: (key: string) => void;
  prefersReducedMotion?: boolean | null;
}

export default function BilibiliExtensionConfigSection({ isOpen, onToggle, prefersReducedMotion }: BilibiliExtensionConfigSectionProps) {
  const { user } = useAuth();
  const canWrite = isSuperAdmin(user?.role);
  const { setNotification } = useNotification();
  const confirm = useConfirm();
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [configured, setConfigured] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(false);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const fetchedRef = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await readEnvRows(user?.id);
      const next: Record<string, boolean> = {};
      for (const field of FIELDS) {
        const row = rows.find((entry) => entry.key === field.key);
        // 后端对读接口做了脱敏（形如 "AB***wxyz" 或 "未配置"）：这里只用来判「配没配」，不回填输入框。
        next[field.key] = Boolean(row) && typeof row?.value === 'string' && row.value !== '' && row.value !== '未配置';
      }
      setConfigured(next);
    } catch (error) {
      setNotification({ message: getBackendErrorMessage(error, '读取扩展配置失败'), type: 'error' });
    } finally {
      setLoading(false);
    }
  }, [setNotification, user?.id]);

  useEffect(() => {
    if (isOpen && !fetchedRef.current && canWrite) {
      fetchedRef.current = true;
      void load();
    }
  }, [canWrite, isOpen, load]);

  const saveField = useCallback(async (field: ExtensionField) => {
    if (!canWrite || savingKey) return;
    const value = (inputs[field.key] ?? '').trim();
    if (!value) {
      setNotification({ message: `${field.label} 不能为空`, type: 'error' });
      return;
    }
    const invalid = field.validate?.(value);
    if (invalid) {
      setNotification({ message: invalid, type: 'error' });
      return;
    }
    setSavingKey(field.key);
    try {
      const res = await authFetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ key: field.key, value, desc: 'B 站登录态同步扩展部署配置' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotification({ message: data?.error || `保存 ${field.label} 失败`, type: 'error' });
        return;
      }
      setNotification({ message: `${field.label} 已保存，下一次下载安装包即生效`, type: 'success' });
      setInputs((prev) => ({ ...prev, [field.key]: '' }));
      await load();
    } catch (error) {
      setNotification({ message: getBackendErrorMessage(error, '保存失败'), type: 'error' });
    } finally {
      setSavingKey(null);
    }
  }, [canWrite, inputs, load, savingKey, setNotification]);

  const deleteField = useCallback(async (field: ExtensionField) => {
    if (!canWrite) return;
    const ok = await confirm({
      title: '删除该环境变量？',
      description: `删除 ${field.key} 后，扩展下载接口会重新按「未配置」处理（返回 503），已安装的扩展仍可继续用原有配置。`,
      tone: 'danger',
      confirmLabel: '删除',
    });
    if (!ok) return;
    setSavingKey(field.key);
    try {
      const res = await authFetch(API_URL, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ key: field.key }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotification({ message: data?.error || `删除 ${field.key} 失败`, type: 'error' });
        return;
      }
      setNotification({ message: `${field.key} 已删除`, type: 'success' });
      await load();
    } catch (error) {
      setNotification({ message: getBackendErrorMessage(error, '删除失败'), type: 'error' });
    } finally {
      setSavingKey(null);
    }
  }, [canWrite, confirm, load, setNotification]);

  const missing = FIELDS.filter((field) => !field.optional && !configured[field.key]).length;

  return (
    <CollapsibleSection
      title="B 站登录态同步扩展"
      description="扩展安装包在下载时实时生成，需要这里的公钥、OAuth 客户端与站点地址。保存后无需重启，下一次下载即生效。"
      sectionKey={SECTION_KEY}
      isOpen={isOpen}
      onToggle={onToggle}
      prefersReducedMotion={prefersReducedMotion}
      headerRight={
        <button type="button" onClick={() => void load()} disabled={loading || !canWrite} className={studioGhostButtonClassName}>
          <FaUndo /> {loading ? '读取中…' : '刷新状态'}
        </button>
      }
    >
      <div className={studioTileClassName}>
        <p className={`text-xs ${missing ? 'text-amber-700' : 'text-emerald-700'}`}>
          {missing
            ? `还有 ${missing} 项必填配置未设置，下载扩展会返回「尚未配置」。`
            : '必需配置已齐全，可以从工作台下载安装包。'}
        </p>
      </div>

      {FIELDS.map((field) => (
        <div key={field.key} className={`${studioTileClassName} space-y-3`}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-slate-800">{field.label}</p>
              <p className="mt-1 font-mono text-[11px] text-slate-500">{field.key}</p>
              <p className="mt-1 text-xs leading-6 text-slate-500">{field.description}</p>
            </div>
            <span className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold ${configured[field.key] ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-slate-50 text-slate-500'}`}>
              {configured[field.key] ? <FaCheck /> : <FaEye />}
              {configured[field.key] ? '已配置' : '未配置'}
            </span>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              value={inputs[field.key] ?? ''}
              onChange={(event) => setInputs((prev) => ({ ...prev, [field.key]: event.target.value }))}
              placeholder={configured[field.key] ? '已配置（不显示明文）；输入新值可覆盖' : field.placeholder}
              disabled={!canWrite || savingKey !== null}
              className={`${studioFieldClassName} min-w-0 flex-1`}
              aria-label={field.label}
              spellCheck={false}
              autoComplete="off"
            />
            <button
              type="button"
              onClick={() => void saveField(field)}
              disabled={!canWrite || savingKey !== null || !(inputs[field.key] ?? '').trim()}
              className={`${studioPrimaryButtonClassName} shrink-0`}
            >
              {savingKey === field.key ? '保存中…' : '保存'}
            </button>
            <button
              type="button"
              onClick={() => void deleteField(field)}
              disabled={!canWrite || savingKey !== null || !configured[field.key]}
              className={`${studioGhostButtonClassName} shrink-0`}
            >
              <FaTrash /> 删除
            </button>
          </div>
        </div>
      ))}

      <p className="text-xs leading-6 text-slate-500">
        客户端 ID 在「OAuth 管理」里创建时需选择 public 类型（PKCE），回调地址填
        <span className="font-mono"> https://&lt;扩展ID&gt;.chromiumapp.org/ </span>
        ；扩展 ID 由上面的公钥决定，换公钥等于换 ID，回调地址要跟着改。
      </p>
    </CollapsibleSection>
  );
}

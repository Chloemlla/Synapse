import { useCallback, useEffect, useRef, useState } from 'react';
import { FaCheck, FaEye, FaTrash, FaUndo } from 'react-icons/fa';
import { useNotification } from '../shared/Notification';
import { useConfirm } from '../confirm/ConfirmDialogProvider';
import { useAuth } from '../../hooks/useAuth';
import { isSuperAdmin } from '../../utils/rbac';
import CollapsibleSection from './CollapsibleSection';
import { BILIBILI_SYNC_EXTENSION_API, authFetch } from './api';
import { getBackendErrorMessage } from '../../utils/backendError';
import {
  studioFieldClassName,
  studioGhostButtonClassName,
  studioPrimaryButtonClassName,
  studioTileClassName,
} from '../studioTheme';

type ExtensionFieldKey = 'publicKey' | 'clientId' | 'baseUrl';
type ConfiguredFields = Record<ExtensionFieldKey, boolean>;

type ExtensionField = {
  key: ExtensionFieldKey;
  label: string;
  description: string;
  placeholder: string;
  optional?: boolean;
  validate: (value: string) => string | null;
};

const SECTION_KEY = 'bilibili-extension';

const FIELDS: ExtensionField[] = [
  {
    key: 'publicKey',
    label: '扩展公钥（manifest.key）',
    description: '要保留扩展 ID，请沿用原公钥（单行 Base64）。',
    placeholder: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A…',
    validate: (value) => (/^[A-Za-z0-9+/]{100,1024}={0,2}$/.test(value) ? null : '请输入单行 Base64 格式的 DER 公钥。'),
  },
  {
    key: 'clientId',
    label: 'OAuth 客户端 ID',
    description: '在「OAuth 管理」中创建公开客户端（PKCE），授权范围需包含 openid、profile 和 bilibili-cookie-sync。',
    placeholder: 'syn_client_…',
    validate: (value) => (/^[A-Za-z0-9._-]{6,128}$/.test(value) ? null : '客户端 ID 只允许字母、数字与 . _ -，长度 6–128。'),
  },
  {
    key: 'baseUrl',
    label: '站点地址（可选）',
    description: '新下载的扩展连接此地址。未配置时使用默认站点地址。',
    placeholder: 'https://synapse.example.com',
    optional: true,
    validate: (value) => {
      if (value.length > 1024) return '站点地址不能超过 1024 个字符。';
      try {
        const url = new URL(value);
        if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) {
          return '请填写不含账号密码、查询参数或片段的 HTTP 或 HTTPS 地址。';
        }
        return null;
      } catch {
        return '请填写完整的站点地址，例如 https://synapse.example.com。';
      }
    },
  },
];

async function readConfigured(res: Response, fallback: string): Promise<ConfiguredFields> {
  const data: { success?: boolean; setting?: { configured?: Partial<ConfiguredFields> } } | null =
    await res.json().catch(() => null);
  const flags = data?.setting?.configured;
  if (!res.ok || data?.success !== true || !flags ||
    typeof flags.publicKey !== 'boolean' || typeof flags.clientId !== 'boolean' || typeof flags.baseUrl !== 'boolean') {
    throw new Error(getBackendErrorMessage({ response: { data } }, fallback));
  }
  return { publicKey: flags.publicKey, clientId: flags.clientId, baseUrl: flags.baseUrl };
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
  const [inputs, setInputs] = useState<Partial<Record<ExtensionFieldKey, string>>>({});
  const [configured, setConfigured] = useState<ConfiguredFields | null>(null);
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState<{ key: ExtensionFieldKey; clearing: boolean } | null>(null);
  const fetchedRef = useRef(false);
  // 串行读取与写入，避免刷新状态的旧响应覆盖保存结果。
  const busyRef = useRef(false);

  const load = useCallback(async () => {
    if (!canWrite || busyRef.current) return;
    fetchedRef.current = true;
    busyRef.current = true;
    setLoading(true);
    const fallback = '读取扩展配置失败';
    try {
      const res = await authFetch(BILIBILI_SYNC_EXTENSION_API, { method: 'GET' });
      setConfigured(await readConfigured(res, fallback));
    } catch (error) {
      setConfigured(null);
      setNotification({ message: getBackendErrorMessage(error, fallback), type: 'error' });
    } finally {
      busyRef.current = false;
      setLoading(false);
    }
  }, [canWrite, setNotification]);

  useEffect(() => {
    if (isOpen && !fetchedRef.current) void load();
  }, [isOpen, load]);

  const updateField = async (field: ExtensionField, value: string) => {
    const clearing = value === '';
    if (!canWrite || busyRef.current || (clearing && !configured?.[field.key])) return;
    const action = clearing ? '清除' : '保存';
    const fallback = `${action}${field.label}失败`;
    busyRef.current = true;
    try {
      if (clearing && !(await confirm({
        title: `清除${field.label}？`,
        description: field.key === 'baseUrl'
          ? '清除后，新下载的扩展将使用默认站点地址。'
          : '清除后将无法下载扩展。已安装扩展的 ID 不会改变，但其跨域请求会被拒绝。',
        tone: 'danger',
        confirmLabel: '清除',
      }))) return;

      setPending({ key: field.key, clearing });
      const res = await authFetch(BILIBILI_SYNC_EXTENSION_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [field.key]: value }),
      });
      setConfigured(await readConfigured(res, fallback));
      if (!clearing) setInputs((prev) => ({ ...prev, [field.key]: '' }));
      setNotification({ message: `${field.label}已${action}`, type: 'success' });
    } catch (error) {
      setNotification({ message: getBackendErrorMessage(error, fallback), type: 'error' });
    } finally {
      busyRef.current = false;
      setPending(null);
    }
  };

  const saveField = (field: ExtensionField) => {
    const value = (inputs[field.key] ?? '').trim();
    if (!value) return;
    const error = field.validate(value);
    if (error) {
      setNotification({ message: error, type: 'error' });
      return;
    }
    void updateField(field, value);
  };

  const disabled = !canWrite || loading || pending !== null;
  const missing = configured && FIELDS.filter((field) => !field.optional && !configured[field.key]).length;
  const summary = loading ? '正在读取配置状态…'
    : !canWrite ? '仅超级管理员可管理此配置。'
    : missing === null ? '尚未读取配置状态，请刷新。'
    : missing ? `还有 ${missing} 项必填配置未设置，暂时无法下载扩展。`
    : '必需配置已齐全。';

  return (
    <CollapsibleSection
      title="B 站登录态同步扩展"
      description="公钥和 OAuth 客户端 ID 为必填，站点地址可选。修改无需重启。"
      sectionKey={SECTION_KEY}
      isOpen={isOpen}
      onToggle={onToggle}
      prefersReducedMotion={prefersReducedMotion}
      headerRight={
        <button type="button" onClick={() => void load()} disabled={disabled} className={studioGhostButtonClassName}>
          <FaUndo /> {loading ? '读取中…' : '刷新状态'}
        </button>
      }
    >
      <div className={studioTileClassName}>
        <p className={`text-xs ${loading || !canWrite || missing === null ? 'text-slate-500' : missing ? 'text-amber-700' : 'text-emerald-700'}`}>
          {summary}
        </p>
      </div>

      {FIELDS.map((field) => (
        <div key={field.key} role="group" aria-label={field.label} className={`${studioTileClassName} space-y-3`}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-slate-800">{field.label}</p>
              <p className="mt-1 text-xs leading-6 text-slate-500">{field.description}</p>
            </div>
            <span className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold ${configured?.[field.key] ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-slate-50 text-slate-500'}`}>
              {configured?.[field.key] ? <FaCheck /> : <FaEye />}
              {configured?.[field.key] ? '已配置' : !configured ? '状态未知' : field.optional ? '使用默认地址' : '未配置'}
            </span>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              value={inputs[field.key] ?? ''}
              onChange={(event) => setInputs((prev) => ({ ...prev, [field.key]: event.target.value }))}
              placeholder={configured?.[field.key] ? '已配置；输入新值可覆盖' : field.placeholder}
              disabled={disabled}
              className={`${studioFieldClassName} min-w-0 flex-1`}
              aria-label={field.label}
              spellCheck={false}
              autoComplete="off"
            />
            <button
              type="button"
              onClick={() => saveField(field)}
              disabled={disabled || !(inputs[field.key] ?? '').trim()}
              className={`${studioPrimaryButtonClassName} shrink-0`}
            >
              {pending?.key === field.key && !pending.clearing ? '保存中…' : '保存'}
            </button>
            <button
              type="button"
              onClick={() => void updateField(field, '')}
              disabled={disabled || !configured?.[field.key]}
              className={`${studioGhostButtonClassName} shrink-0`}
            >
              <FaTrash /> {pending?.key === field.key && pending.clearing ? '清除中…' : '清除'}
            </button>
          </div>
        </div>
      ))}

      <p className="text-xs leading-6 text-slate-500">
        OAuth 回调地址填
        <span className="font-mono"> https://&lt;扩展ID&gt;.chromiumapp.org/ </span>
        ；更换公钥会改变新安装包的扩展 ID，需同步更新回调地址。
      </p>
    </CollapsibleSection>
  );
}

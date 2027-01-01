import { getBackendErrorMessage } from '../../utils/backendError';
import { useCallback, useEffect, useRef, useState } from 'react';
import { m, useReducedMotion } from 'framer-motion';
import { FaShieldAlt, FaSync } from 'react-icons/fa';
import { useNotification } from '../shared/Notification';
import { useConfirm } from '../confirm/ConfirmDialogProvider';
import { useAuth } from '../../hooks/useAuth';
import { isSuperAdmin } from '../../utils/rbac';
import CollapsibleSection from './CollapsibleSection';
import { API_URL, getAuthHeaders, authFetch } from './api';
import { decryptAES256 } from './utils';
import ConfigFieldRow from './ConfigFieldRow';
import InfoBox from './InfoBox';
import { studioPrimaryButtonClassName, studioTileClassName } from '../studioTheme';

const REFRESH_BUTTON_CLASS = studioPrimaryButtonClassName;

const SECTION_KEY = 'ecoenchantsWebhook';

interface SecretField {
  key: string;
  altKeys: string[];
  label: string;
  description: string;
  placeholder: string;
}

const SECRET_FIELDS: SecretField[] = [
  {
    key: 'ECOENCHANTS_STRIPE_WEBHOOK_SECRET',
    altKeys: ['STRIPE_WEBHOOK_SECRET'],
    label: 'Stripe Webhook 校验密钥',
    description:
      '用于校验 EcoEnchants 收到的 Stripe 支付 webhook 请求签名。对应环境变量 ECOENCHANTS_STRIPE_WEBHOOK_SECRET（未配置时回退 STRIPE_WEBHOOK_SECRET）。',
    placeholder: '请输入 Stripe webhook 签名校验密钥',
  },
  {
    key: 'ECOENCHANTS_POLYMART_WEBHOOK_SECRET',
    altKeys: ['POLYMART_WEBHOOK_SECRET'],
    label: 'Polymart Webhook 校验密钥',
    description:
      '用于校验 EcoEnchants 收到的 Polymart 商店 webhook 请求签名。对应环境变量 ECOENCHANTS_POLYMART_WEBHOOK_SECRET（未配置时回退 POLYMART_WEBHOOK_SECRET）。',
    placeholder: '请输入 Polymart webhook 签名校验密钥',
  },
  {
    key: 'ECOENCHANTS_PAYPAL_WEBHOOK_SECRET',
    altKeys: ['PAYPAL_WEBHOOK_SECRET'],
    label: 'PayPal Webhook 校验密钥',
    description:
      '用于校验 EcoEnchants 收到的 PayPal 支付 webhook 请求签名。对应环境变量 ECOENCHANTS_PAYPAL_WEBHOOK_SECRET（未配置时回退 PAYPAL_WEBHOOK_SECRET）。',
    placeholder: '请输入 PayPal webhook 签名校验密钥',
  },
];

function normalizeEnvKey(rawKey: string): string {
  const parts = rawKey.split(':');
  return parts.length > 1 ? parts[parts.length - 1] : rawKey;
}

function matchesSecretField(candidateKey: string, field: SecretField): boolean {
  const normalized = normalizeEnvKey(candidateKey).toUpperCase();
  if (normalized === field.key) return true;
  return field.altKeys.some((altKey) => normalized === altKey);
}

function maskSecret(value: string): string {
  if (!value) return '未设置';
  if (value.length <= 8) return '已设置';
  return `${value.slice(0, 2)}***${value.slice(-4)}`;
}

export interface EcoEnchantsWebhookSectionProps {
  isOpen: boolean;
  onToggle: (key: string) => void;
  loading: boolean;
  onRefresh: () => void;
  disabled?: boolean;
}

export default function EcoEnchantsWebhookSection({
  isOpen,
  onToggle,
  loading,
  onRefresh,
  disabled = false,
}: EcoEnchantsWebhookSectionProps) {
  const prefersReducedMotion = useReducedMotion();
  const { setNotification } = useNotification();
  const confirm = useConfirm();
  const { user } = useAuth();
  const canWrite = isSuperAdmin(user?.role);

  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [current, setCurrent] = useState<Record<string, string>>({});
  const [fetching, setFetching] = useState(false);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const fetchedRef = useRef(false);

  const fetchValues = useCallback(async () => {
    setFetching(true);
    try {
      const res = await authFetch(API_URL, { headers: getAuthHeaders() });
      const data = await res.json().catch(() => ({}));
      const next: Record<string, string> = {};
      if (res.ok && data) {
        let envList: Array<{ key: string; value: unknown }> = [];
        // G11-15: GET /api/admin/envs 对管理员返回 AES-256-CBC 加密载荷 { data, iv }，
        // 需按旧版 EnvManager 的解密逻辑还原后再匹配字段，否则当前值恒为“未设置”。
        if (typeof data.data === 'string' && data.data && typeof data.iv === 'string' && data.iv) {
          if (!user?.id) {
            setNotification({ message: '缺少用户标识，无法解密数据', type: 'error' });
            return;
          }
          try {
            const decryptedJson = decryptAES256(data.data, data.iv, user.id);
            const decryptedData = JSON.parse(decryptedJson);
            if (Array.isArray(decryptedData)) envList = decryptedData;
          } catch {
            // 解密失败时保留现有展示，不阻塞保存/删除操作。
          }
        } else if (Array.isArray(data.envs)) {
          envList = data.envs;
        } else if (data.envs && typeof data.envs === 'object') {
          envList = Object.entries(data.envs).map(([key, value]) => ({ key, value }));
        }
        for (const field of SECRET_FIELDS) {
          const item = envList.find((entry) => matchesSecretField(String(entry.key), field));
          const raw = item?.value;
          if (typeof raw === 'string' && raw.trim()) {
            next[field.key] = raw;
          }
        }
      }
      setCurrent(next);
    } catch {
      // 读取失败时保留现有展示，不阻塞保存/删除操作。
    } finally {
      setFetching(false);
    }
  }, [setNotification, user?.id]);

  useEffect(() => {
    if (isOpen && !fetchedRef.current) {
      fetchedRef.current = true;
      void fetchValues();
    }
  }, [isOpen, fetchValues]);

  const handleRefresh = useCallback(() => {
    fetchedRef.current = true;
    void fetchValues();
    onRefresh();
  }, [fetchValues, onRefresh]);

  const handleSave = useCallback(
    async (key: string) => {
      if (!canWrite) return;
      if (savingKey) return;
      const value = (inputs[key] || '').trim();
      if (!value) {
        setNotification({ message: '请填写密钥值后再保存', type: 'error' });
        return;
      }
      setSavingKey(key);
      try {
        const res = await authFetch(API_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
          body: JSON.stringify({ key, value }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setNotification({ message: data?.error || `保存 ${key} 失败`, type: 'error' });
          return;
        }
        setNotification({ message: `${key} 已保存并写入运行时配置`, type: 'success' });
        setInputs((prev) => ({ ...prev, [key]: '' }));
        await fetchValues();
        onRefresh();
      } catch (error) {
        setNotification({
          message: `保存 ${key} 失败：${getBackendErrorMessage(error, '未知错误')}`,
          type: 'error',
        });
      } finally {
        setSavingKey(null);
      }
    },
    [canWrite, inputs, savingKey, fetchValues, onRefresh, setNotification],
  );

  const handleDelete = useCallback(
    async (key: string) => {
      if (!canWrite) return;
      if (deletingKey) return;
      const ok = await confirm({
        title: '确认执行该操作？',
        description: `确定删除环境变量「${key}」？对应 webhook 校验能力可能立即失效。`,
        tone: 'danger',
        confirmLabel: '删除',
      });
      if (!ok) return;
      setDeletingKey(key);
      try {
        // G11-15: 后端只注册 DELETE /envs（body 传 key）与 POST /envs/delete，路径式删除 404。
        const res = await authFetch(API_URL, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
          body: JSON.stringify({ key }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setNotification({ message: data?.error || `删除 ${key} 失败`, type: 'error' });
          return;
        }
        setNotification({ message: `${key} 已删除`, type: 'success' });
        setInputs((prev) => ({ ...prev, [key]: '' }));
        await fetchValues();
        onRefresh();
      } catch (error) {
        setNotification({
          message: `删除 ${key} 失败：${getBackendErrorMessage(error, '未知错误')}`,
          type: 'error',
        });
      } finally {
        setDeletingKey(null);
      }
    },
    [canWrite, deletingKey, fetchValues, onRefresh, setNotification],
  );

  const refreshing = fetching || loading;
  const busy = savingKey !== null || deletingKey !== null;

  return (
    <CollapsibleSection
      title="EcoEnchants Webhook 校验密钥"
      description="配置 EcoEnchants 支付 / 商店 webhook 的签名校验密钥（Stripe、Polymart、PayPal）。保存后写入运行时配置（环境变量）并立即生效。"
      sectionKey={SECTION_KEY}
      isOpen={isOpen}
      onToggle={onToggle}
      prefersReducedMotion={prefersReducedMotion}
      headerRight={
        <m.button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            handleRefresh();
          }}
          disabled={refreshing}
          className={REFRESH_BUTTON_CLASS}
          whileTap={{ scale: 0.95 }}
        >
          <FaSync className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} /> 刷新
        </m.button>
      }
    >
      <InfoBox icon={<FaShieldAlt />}>
        <p>
          以下密钥由 EcoEnchants 服务用于校验支付 / 商店 webhook 请求的来源签名，防止伪造回调。保存的密钥会覆盖进程环境 /{' '}
          <code className="rounded bg-white/80 px-1">.env</code> 中的同名启动默认值并立即生效。
        </p>
        <p className="mt-1">
          支持回退变量：
          <code className="rounded bg-white/80 px-1">ECOENCHANTS_STRIPE_WEBHOOK_SECRET</code> 回退{' '}
          <code className="rounded bg-white/80 px-1">STRIPE_WEBHOOK_SECRET</code>；
          <code className="rounded bg-white/80 px-1">ECOENCHANTS_POLYMART_WEBHOOK_SECRET</code> 回退{' '}
          <code className="rounded bg-white/80 px-1">POLYMART_WEBHOOK_SECRET</code>；
          <code className="rounded bg-white/80 px-1">ECOENCHANTS_PAYPAL_WEBHOOK_SECRET</code> 回退{' '}
          <code className="rounded bg-white/80 px-1">PAYPAL_WEBHOOK_SECRET</code>。
        </p>
      </InfoBox>

      <div className="space-y-4">
        {SECRET_FIELDS.map((field) => (
          <div key={field.key} className={`${studioTileClassName} p-3 sm:p-4`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-semibold text-slate-700">{field.label}</h4>
              <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-600">
                {field.key}
              </code>
            </div>
            <p className="mt-1 mb-3 text-xs text-slate-500">{field.description}</p>

            <ConfigFieldRow
              inputLabel="新值"
              value={inputs[field.key] || ''}
              onChange={(v) => setInputs((prev) => ({ ...prev, [field.key]: v }))}
              placeholder={field.placeholder}
              currentLabel="当前配置（脱敏）"
              currentValue={maskSecret(current[field.key] || '')}
              loading={fetching}
              isSaving={savingKey === field.key}
              isDeleting={deletingKey === field.key}
              busy={busy}
              onSave={() => handleSave(field.key)}
              onDelete={() => handleDelete(field.key)}
              isPassword
              readOnly={disabled}
            />
          </div>
        ))}
      </div>
    </CollapsibleSection>
  );
}
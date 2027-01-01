import { secureFetch } from '@/api/secureFetch';
import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { FaRedo, FaSave, FaSync, FaTrash } from 'react-icons/fa';
import { getApiBaseUrl } from '../../api/api';
import { useAuth } from '../../hooks/useAuth';
import { isSuperAdmin } from '../../utils/rbac';
import { getBackendErrorMessage } from '../../utils/backendError';
import { SimpleLoadingSpinner } from '../shared/LoadingSpinner';
import { StudioErrorNote } from '../studioFeedback';
import { useNotification } from '../shared/Notification';
import { useConfirm } from '../confirm/ConfirmDialogProvider';
import {
  InfoPanel,
  InfoSectionTitle,
  studioDangerButtonClassName,
  studioFieldClassName,
  studioPrimaryButtonClassName,
  studioSecondaryButtonClassName,
} from '../studioTheme';

const MAIL_SYSTEM_API = `${getApiBaseUrl()}/api/admin/email-system/setting`;

const LOADING_CARD_CLASS =
  'w-full rounded-2xl border border-slate-200 bg-white/88 px-6 py-8 text-center shadow-sm backdrop-blur-xl';
const LOADING_BADGE_CLASS =
  'mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-500';
const LOADING_EYEBROW_CLASS =
  'mt-5 text-sm font-semibold uppercase tracking-[0.26em] text-slate-400';

interface MailSystemConfig {
  enabled: boolean;
  resendDomain: string;
  resendApiKey: string;
  quotaTotal: number;
  outemailEnabled: boolean;
  outemailDomain: string;
  outemailApiKey: string;
  outemailCode: string;
  outemailQuotaTotal: number;
}

interface MailSystemSetting {
  config: MailSystemConfig;
  updatedAt?: string;
}

interface ServiceStatus {
  available: boolean;
  error?: string;
  domain?: string;
}

interface MailSystemResponse {
  success: boolean;
  setting?: MailSystemSetting;
  status?: {
    email?: ServiceStatus;
    outemail?: ServiceStatus;
  };
  domains?: string[];
  error?: string;
}

interface MailSystemForm {
  enabled: boolean;
  resendDomain: string;
  quotaTotal: number;
  outemailEnabled: boolean;
  outemailDomain: string;
  outemailQuotaTotal: number;
}

const defaultForm: MailSystemForm = {
  enabled: false,
  resendDomain: '',
  quotaTotal: 100,
  outemailEnabled: false,
  outemailDomain: '',
  outemailQuotaTotal: 100,
};

function LoadingCard(props: { eyebrow: string; detail: string }) {
  return (
    <div className={LOADING_CARD_CLASS}>
      <div className={LOADING_BADGE_CLASS}>
        <SimpleLoadingSpinner size={0.75} />
      </div>
      <div className={LOADING_EYEBROW_CLASS}>{props.eyebrow}</div>
      <p className="mt-3 text-sm leading-7 text-slate-600">{props.detail}</p>
    </div>
  );
}

function MailLoadingShell() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className="mx-auto flex min-h-[46vh] max-w-3xl items-center justify-center px-4 py-10"
    >
      <LoadingCard eyebrow="Synapse Mail" detail="正在加载后端邮件系统配置..." />
    </div>
  );
}

function StatusPill(props: { label: string; status?: ServiceStatus }) {
  const available = Boolean(props.status?.available);
  return (
    <div className="flex min-w-0 items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white/88 px-4 py-3 shadow-sm backdrop-blur-xl">
      <div className="min-w-0">
        <div className="text-xs font-semibold uppercase tracking-[0.24em] text-slate-400">{props.label}</div>
        <div className="mt-1 truncate text-sm text-slate-600">
          {available ? props.status?.domain || '可用' : props.status?.error || '不可用'}
        </div>
      </div>
      <span
        className={`h-3 w-3 rounded-full ${available ? 'bg-emerald-500 shadow-[0_0_18px_rgba(16,185,129,0.45)]' : 'bg-rose-500 shadow-[0_0_18px_rgba(244,63,94,0.35)]'}`}
        aria-label={available ? '可用' : '不可用'}
      />
    </div>
  );
}

function FieldLabel(props: { label: string; htmlFor: string; hint?: string }) {
  return (
    <div className="mb-2 flex items-center justify-between gap-3">
      <label htmlFor={props.htmlFor} className="text-sm font-semibold text-slate-700">{props.label}</label>
      {props.hint ? <span className="text-xs text-slate-400">{props.hint}</span> : null}
    </div>
  );
}

function ToggleField(props: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className={`flex items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white/88 px-4 py-3 shadow-sm backdrop-blur-xl ${props.disabled ? 'opacity-60' : 'cursor-pointer'}`}>
      <span className="text-sm font-semibold text-slate-700">{props.label}</span>
      <input
        type="checkbox"
        checked={props.checked}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.target.checked)}
        className="h-5 w-5 rounded border-slate-300 text-slate-900 focus:ring-slate-400 disabled:cursor-not-allowed"
      />
    </label>
  );
}

function UpdatedAt(props: { value?: string }) {
  return (
    <div className="text-xs font-medium uppercase tracking-[0.2em] text-slate-400">
      Updated {props.value ? new Date(props.value).toLocaleString() : '-'}
    </div>
  );
}

const MailSystemConfigManager: React.FC = () => {
  const { setNotification } = useNotification();
  const confirm = useConfirm();
  const { user } = useAuth();
  const canWrite = isSuperAdmin(user?.role);
  const [setting, setSetting] = useState<MailSystemSetting | null>(null);
  const [form, setForm] = useState<MailSystemForm>(defaultForm);
  const [resendApiKey, setResendApiKey] = useState('');
  const [outemailApiKey, setOutemailApiKey] = useState('');
  const [outemailCode, setOutemailCode] = useState('');
  const [domains, setDomains] = useState<string[]>([]);
  const [emailStatus, setEmailStatus] = useState<ServiceStatus | undefined>();
  const [outemailStatus, setOutemailStatus] = useState<ServiceStatus | undefined>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const fieldIdBase = useId();

  const loadSetting = useCallback(async () => {
    setLoading(true);
    setSetting(null);
    setLoadError(false);
    try {
      const response = await secureFetch(MAIL_SYSTEM_API, { credentials: 'include' });
      const data = (await response.json().catch(() => null)) as MailSystemResponse | null;
      if (!response.ok || !data?.success) {
        throw new Error(data?.error || '获取邮件系统配置失败');
      }

      const nextSetting = data.setting;
      if (!nextSetting?.config) throw new Error('邮件配置响应无效');
      setSetting(nextSetting);
      setEmailStatus(data.status?.email);
      setOutemailStatus(data.status?.outemail);
      setDomains(Array.isArray(data.domains) ? data.domains : []);
      if (nextSetting?.config) {
        setForm({
          enabled: nextSetting.config.enabled,
          resendDomain: nextSetting.config.resendDomain || '',
          quotaTotal: nextSetting.config.quotaTotal || 100,
          outemailEnabled: nextSetting.config.outemailEnabled,
          outemailDomain: nextSetting.config.outemailDomain || '',
          outemailQuotaTotal: nextSetting.config.outemailQuotaTotal || 100,
        });
      }
      setResendApiKey('');
      setOutemailApiKey('');
      setOutemailCode('');
    } catch (error) {
      setLoadError(true);
      setNotification({
        message: getBackendErrorMessage(error, '获取邮件系统配置失败'),
        type: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [setNotification]);

  useEffect(() => {
    loadSetting();
  }, [loadSetting]);

  const payload = useMemo(() => {
    const nextPayload: Record<string, unknown> = {
      ...form,
      quotaTotal: Number(form.quotaTotal) || 100,
      outemailQuotaTotal: Number(form.outemailQuotaTotal) || 100,
    };
    if (setting?.config) {
      for (const key of Object.keys(form) as Array<keyof MailSystemForm>) {
        if (nextPayload[key] === setting.config[key]) delete nextPayload[key];
      }
    }
    if (resendApiKey.trim()) nextPayload.resendApiKey = resendApiKey.trim();
    if (outemailApiKey.trim()) nextPayload.outemailApiKey = outemailApiKey.trim();
    if (outemailCode.trim()) nextPayload.outemailCode = outemailCode.trim();
    return nextPayload;
  }, [form, setting, outemailApiKey, outemailCode, resendApiKey]);

  const saveSetting = useCallback(async () => {
    if (!canWrite || saving || resetting || loading || !setting || loadError) return;
    setSaving(true);
    try {
      const response = await secureFetch(MAIL_SYSTEM_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => null)) as MailSystemResponse | null;
      if (!response.ok || !data?.success) {
        throw new Error(data?.error || '保存邮件系统配置失败');
      }
      setNotification({ message: '邮件系统配置已保存', type: 'success' });
      await loadSetting();
    } catch (error) {
      setNotification({
        message: getBackendErrorMessage(error, '保存邮件系统配置失败'),
        type: 'error',
      });
    } finally {
      setSaving(false);
    }
  }, [canWrite, loadSetting, payload, saving, resetting, loading, setting, loadError, setNotification]);

  const resetSetting = useCallback(async () => {
    if (resetting) return;
    if (!canWrite) return;
    const confirmed = await confirm({
      title: '重置邮件系统配置？',
      description: '将清除当前保存的邮件系统配置并回退到环境变量默认值，已保存的域名、配额与 API Key 会一并丢失。',
      tone: 'danger',
      confirmLabel: '重置',
    });
    if (!confirmed) return;

    setResetting(true);
    try {
      const response = await secureFetch(MAIL_SYSTEM_API, {
        method: 'DELETE',
        credentials: 'include',
      });
      const data = (await response.json().catch(() => null)) as MailSystemResponse | null;
      if (!response.ok || !data?.success) {
        throw new Error(data?.error || '重置邮件系统配置失败');
      }
      setNotification({ message: '邮件系统配置已重置', type: 'success' });
      await loadSetting();
    } catch (error) {
      setNotification({
        message: getBackendErrorMessage(error, '重置邮件系统配置失败'),
        type: 'error',
      });
    } finally {
      setResetting(false);
    }
  }, [canWrite, loadSetting, resetting, setNotification]);

  if (loading) {
    return <MailLoadingShell />;
  }

  return (
    <div className="space-y-6">
      {loadError && <StudioErrorNote>读取邮件配置失败，请点上方「刷新」重试。成功读取前无法保存。</StudioErrorNote>}
      {!canWrite ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-sm text-amber-800">
          当前账号是只读管理员：邮件系统配置的修改 / 重置需要超级管理员权限，相关控件已禁用。
        </div>
      ) : null}
      <InfoPanel>
        <InfoSectionTitle
          eyebrow="Synapse Runtime"
          title="后端邮件系统配置"
          description="管理主邮件服务与对外邮件服务的域名、配额和 API Key 保留策略。"
          icon={FaSave}
          action={
            <div className="flex flex-wrap gap-3">
            <motion.button
              type="button"
              onClick={loadSetting}
              disabled={loading || saving || resetting}
              className={studioSecondaryButtonClassName}
              whileTap={{ scale: 0.97 }}
            >
              <FaSync className={loading ? 'animate-spin' : ''} />
              刷新
            </motion.button>
            <motion.button
              type="button"
              onClick={resetSetting}
              disabled={saving || resetting || !canWrite || !setting || loadError}
              className={studioDangerButtonClassName}
              whileTap={{ scale: 0.97 }}
            >
              {resetting ? <FaRedo className="animate-spin" /> : <FaTrash />}
              重置
            </motion.button>
            <motion.button
              type="button"
              onClick={saveSetting}
              disabled={saving || resetting || !canWrite || !setting || loadError}
              className={studioPrimaryButtonClassName}
              whileTap={{ scale: 0.97 }}
            >
              {saving ? <FaRedo className="animate-spin" /> : <FaSave />}
              保存
            </motion.button>
          </div>
          }
        />
        <UpdatedAt value={setting?.updatedAt} />

        <div className="mt-5 grid gap-3 md:grid-cols-3">
          <StatusPill label="Mail Service" status={emailStatus} />
          <StatusPill label="OutEmail" status={outemailStatus} />
          <div className="rounded-2xl border border-slate-200 bg-white/88 px-4 py-3 shadow-sm backdrop-blur-xl">
            <div className="text-xs font-semibold uppercase tracking-[0.24em] text-slate-400">Domains</div>
            <div className="mt-1 truncate text-sm text-slate-600">{domains.length ? domains.join(', ') : '-'}</div>
          </div>
        </div>
      </InfoPanel>

        <div className="grid gap-4 lg:grid-cols-2">
          <InfoPanel>
            <div className="mb-5 flex items-center justify-between gap-4">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">主邮件服务</h3>
                <p className="mt-1 text-sm leading-6 text-slate-500">账号验证、密码重置、系统通知使用此配置。</p>
              </div>
            </div>

            <div className="space-y-4">
              <ToggleField
                label="启用主邮件服务"
                checked={form.enabled}
                disabled={!canWrite || !setting || saving || resetting}
                onChange={(checked) => setForm((prev) => ({ ...prev, enabled: checked }))}
              />
              <div>
                <FieldLabel label="Resend 发信域名" htmlFor={`${fieldIdBase}-resend-domain`} />
                <input
                  id={`${fieldIdBase}-resend-domain`}
                  value={form.resendDomain}
                  onChange={(event) => setForm((prev) => ({ ...prev, resendDomain: event.target.value }))}
                  placeholder="example.com"
                  disabled={!canWrite || !setting || saving || resetting}
                  className={`${studioFieldClassName} disabled:opacity-50 disabled:cursor-not-allowed`}
                />
              </div>
              <div>
                <FieldLabel label="Resend API Key" htmlFor={`${fieldIdBase}-resend-api-key`} hint={setting?.config.resendApiKey || '未配置'} />
                <input
                  id={`${fieldIdBase}-resend-api-key`}
                  type="password"
                  value={resendApiKey}
                  onChange={(event) => setResendApiKey(event.target.value)}
                  placeholder="留空表示保留现有 API Key"
                  disabled={!canWrite || !setting || saving || resetting}
                  className={`${studioFieldClassName} disabled:opacity-50 disabled:cursor-not-allowed`}
                />
              </div>
              <div>
                <FieldLabel label="每位用户每日手动发信配额" hint="账号验证与密码找回不占用此配额" htmlFor={`${fieldIdBase}-quota-total`} />
                <input
                  id={`${fieldIdBase}-quota-total`}
                  type="number"
                  min={1}
                  value={form.quotaTotal}
                  onChange={(event) => setForm((prev) => ({ ...prev, quotaTotal: Number(event.target.value) || 1 }))}
                  disabled={!canWrite || !setting || saving || resetting}
                  className={`${studioFieldClassName} disabled:opacity-50 disabled:cursor-not-allowed`}
                />
              </div>
            </div>
          </InfoPanel>

          <InfoPanel>
            <div className="mb-5 flex items-center justify-between gap-4">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">对外邮件服务</h3>
                <p className="mt-1 text-sm leading-6 text-slate-500">公共外部发信接口、验证码和外部发信配额使用此配置。</p>
              </div>
            </div>

            <div className="space-y-4">
              <ToggleField
                label="启用对外邮件服务"
                checked={form.outemailEnabled}
                disabled={!canWrite || !setting || saving || resetting}
                onChange={(checked) => setForm((prev) => ({ ...prev, outemailEnabled: checked }))}
              />
              <div>
                <FieldLabel label="对外发信域名" htmlFor={`${fieldIdBase}-outemail-domain`} />
                <input
                  id={`${fieldIdBase}-outemail-domain`}
                  value={form.outemailDomain}
                  onChange={(event) => setForm((prev) => ({ ...prev, outemailDomain: event.target.value }))}
                  placeholder="example.com"
                  disabled={!canWrite || !setting || saving || resetting}
                  className={`${studioFieldClassName} disabled:opacity-50 disabled:cursor-not-allowed`}
                />
              </div>
              <div>
                <FieldLabel label="对外 Resend API Key" htmlFor={`${fieldIdBase}-outemail-api-key`} hint={setting?.config.outemailApiKey || '未配置'} />
                <input
                  id={`${fieldIdBase}-outemail-api-key`}
                  type="password"
                  value={outemailApiKey}
                  onChange={(event) => setOutemailApiKey(event.target.value)}
                  placeholder="留空表示保留现有 API Key"
                  disabled={!canWrite || !setting || saving || resetting}
                  className={`${studioFieldClassName} disabled:opacity-50 disabled:cursor-not-allowed`}
                />
              </div>
              <div>
                <FieldLabel label="默认校验码" htmlFor={`${fieldIdBase}-outemail-code`} hint={setting?.config.outemailCode || '未配置'} />
                <input
                  id={`${fieldIdBase}-outemail-code`}
                  type="password"
                  value={outemailCode}
                  onChange={(event) => setOutemailCode(event.target.value)}
                  placeholder="留空表示保留现有校验码"
                  disabled={!canWrite || !setting || saving || resetting}
                  className={`${studioFieldClassName} disabled:opacity-50 disabled:cursor-not-allowed`}
                />
              </div>
              <div>
                <FieldLabel label="对外每日全局配额" htmlFor={`${fieldIdBase}-outemail-quota-total`} />
                <input
                  id={`${fieldIdBase}-outemail-quota-total`}
                  type="number"
                  min={1}
                  value={form.outemailQuotaTotal}
                  onChange={(event) => setForm((prev) => ({ ...prev, outemailQuotaTotal: Number(event.target.value) || 1 }))}
                  disabled={!canWrite || !setting || saving || resetting}
                  className={`${studioFieldClassName} disabled:opacity-50 disabled:cursor-not-allowed`}
                />
              </div>
            </div>
          </InfoPanel>
        </div>
    </div>
  );
};

export default MailSystemConfigManager;

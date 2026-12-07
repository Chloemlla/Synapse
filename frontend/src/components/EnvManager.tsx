import React, {
  useEffect, useState, useCallback, startTransition
} from 'react';
import { LazyMotion, domAnimation, m, AnimatePresence, useReducedMotion } from 'framer-motion';
import { useNotification } from './Notification';
import { useConfirm } from './confirm/ConfirmDialogProvider';
import { useAuth } from '../hooks/useAuth';
import { useSecuritySession } from '../hooks/useSecuritySession';
import { isSuperAdmin, isAdminRole } from '../utils/rbac';
import { useSearchParams } from 'react-router-dom';
import {
  API_URL,
  MODLIST_API, TTS_API, SHORTURL_AES_API, WEBHOOK_SECRET_API,
  CONFIGURATION_NOTICE_API,
  getAuthHeaders,
  authFetch,
} from './env-manager/api';
import SelfContainedTurnstileConfigSection from './env-manager/SelfContainedTurnstileConfigSection';
import SelfContainedHcaptchaConfigSection from './env-manager/SelfContainedHcaptchaConfigSection';
import SelfContainedClarityConfigSection from './env-manager/SelfContainedClarityConfigSection';
import SelfContainedGithubBillingConfigSection from './env-manager/SelfContainedGithubBillingConfigSection';
import SelfContainedIpfsConfigSection from './env-manager/SelfContainedIpfsConfigSection';
import SelfContainedEmailSystemSettingsSection from './env-manager/SelfContainedEmailSystemSettingsSection';
import SelfContainedOutemailSettingsSection from './env-manager/SelfContainedOutemailSettingsSection';
import SelfContainedGoogleClientIdsSection from './env-manager/SelfContainedGoogleClientIdsSection';
import SelfContainedSynapseAndroidConfigSection from './env-manager/SelfContainedSynapseAndroidConfigSection';
import SelfContainedCDictDonationConfigSection from './env-manager/SelfContainedCDictDonationConfigSection';
import SelfContainedCDictSigningConfigSection from './env-manager/SelfContainedCDictSigningConfigSection';
import SelfContainedCDictUpstreamConfigSection from './env-manager/SelfContainedCDictUpstreamConfigSection';
import SelfContainedNexaiSigningConfigSection from './env-manager/SelfContainedNexaiSigningConfigSection';
import SelfContainedQqGuardSigningConfigSection from './env-manager/SelfContainedQqGuardSigningConfigSection';
import SelfContainedProxycheckConfigSection from './env-manager/SelfContainedProxycheckConfigSection';
import SelfContainedRegistrationInviteConfigSection from './env-manager/SelfContainedRegistrationInviteConfigSection';
import SelfContainedFirstVisitVerificationConfigSection from './env-manager/SelfContainedFirstVisitVerificationConfigSection';
import { AccountRiskPolicySection, SecuritySessionPolicySection, RegionPolicySection } from './env-manager/SelfContainedRiskPolicySections';
import SelfContainedLibreChatProvidersSection from './env-manager/SelfContainedLibreChatProvidersSection';
import SelfContainedGeoGebraAiConfigSection from './env-manager/SelfContainedGeoGebraAiConfigSection';
import SelfContainedBilibiliExtensionConfigSection from './env-manager/SelfContainedBilibiliExtensionConfigSection';
import SelfContainedCodeSettingSection from './env-manager/SelfContainedCodeSettingSection';
import SelfContainedSecretKeySection from './env-manager/SelfContainedSecretKeySection';
import SelfContainedEcoEnchantsTokenSection from './env-manager/SelfContainedEcoEnchantsTokenSection';
import SelfContainedEcoEnchantsWebhookSection from './env-manager/SelfContainedEcoEnchantsWebhookSection';
import SelfContainedSecuritySecretSection from './env-manager/SelfContainedSecuritySecretSection';
import RevealKeysSection from './env-manager/RevealKeysSection';
import { SecurityGate } from './admin/SecurityGate';
import SelfContainedProjectLumenConfigSection from './env-manager/SelfContainedProjectLumenConfigSection';
import SelfContainedMediaToolConfigSection from './env-manager/SelfContainedMediaToolConfigSection';
import SelfContainedLumenServerConfigSection from './env-manager/SelfContainedLumenServerConfigSection';
import TtsProviderConfigSection from './env-manager/TtsProviderConfigSection';
import RuntimeConfigSections from './RuntimeConfigSections';
import {
  handleSourceClick,
  handleSourceModalClose,
  getEnvSource,
  decryptAES256,
} from './env-manager/utils';
import {
  getConfigurationSectionKey,
  isConfigurationNoticeIssue,
  readConfigurationWorkflow,
  writeConfigurationWorkflow,
  type ConfigurationNoticeIssue,
  type ConfigurationNoticeWorkflow,
} from './env-manager/configurationNotice';
import type { EnvItem } from './env-manager/types';
import {
  FaCog, FaLock, FaSync, FaInfoCircle, FaCheckCircle, FaChevronDown, FaEdit, FaTrash, FaCheck, FaTimes,
} from 'react-icons/fa';
import { DURATION_06, DURATION_03, ENTER_ANIMATE, ENTER_INITIAL, NO_DURATION } from './env-manager/motion';
import { InfoBadge, InfoPanel, InfoQueryHero, studioFieldClassName, studioGhostButtonClassName, studioPrimaryButtonClassName, studioSecondaryButtonClassName, studioSurfaceClassName } from './studioTheme';
import {
  StudioEmptyState,
  StudioErrorState,
  StudioLoadingState,
  StudioModal,
} from './studioFeedback';

export { handleSourceClick, handleSourceModalClose };

const EnvManager: React.FC = () => {
  const { user } = useAuth();
  const canWrite = isSuperAdmin(user?.role);
  // 环境变量、密钥与运行时开关都在这页：会话建立之前不渲染任何配置、也不发任何读取请求。
  const { isActive: securitySessionActive } = useSecuritySession();
  const { setNotification } = useNotification();
  const confirm = useConfirm();
  const prefersReducedMotion = useReducedMotion();
  const [searchParams, setSearchParams] = useSearchParams();

  const trans06 = React.useMemo(() => (prefersReducedMotion ? NO_DURATION : DURATION_06), [prefersReducedMotion]);
  const trans03 = React.useMemo(() => (prefersReducedMotion ? NO_DURATION : DURATION_03), [prefersReducedMotion]);

  // Env vars state
  const [envs, setEnvs] = useState<EnvItem[]>([]);
  const [loading, setLoading] = useState(false);
  // 接口失败必须与「本来就没有变量」分开：失败时渲染失败态，不渲染空态。
  const [envsError, setEnvsError] = useState('');
  // 记录本页数据的实际加载时刻（后端未返回采样时间，不能拿渲染时间冒充「最后更新」）。
  const [envsLoadedAt, setEnvsLoadedAt] = useState<string | null>(null);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [form, setForm] = useState<Partial<EnvItem>>({});
  const [showSourceModal, setShowSourceModal] = useState(false);
  const [selectedSource, setSelectedSource] = useState<string>('');

  // Configuration workflow state
  const [configurationWorkflow, setConfigurationWorkflow] = useState<ConfigurationNoticeWorkflow | null>(
    () => readConfigurationWorkflow(),
  );
  const [configurationIssues, setConfigurationIssues] = useState<ConfigurationNoticeIssue[]>([]);
  const [configurationStatusLoading, setConfigurationStatusLoading] = useState(false);
  const [configurationStatusFetched, setConfigurationStatusFetched] = useState(false);

  // Mobile detection
  const [isMobile, setIsMobile] = useState<boolean>(false);
  useEffect(() => {
    const checkIsMobile = () => { try { setIsMobile(window.innerWidth <= 768); } catch { setIsMobile(false); } };
    checkIsMobile();
    let timer: ReturnType<typeof setTimeout>;
    const debouncedCheck = () => { clearTimeout(timer); timer = setTimeout(checkIsMobile, 150); };
    window.addEventListener('resize', debouncedCheck);
    return () => { clearTimeout(timer); window.removeEventListener('resize', debouncedCheck); };
  }, []);

  // Env table collapsed state (kept for lazy-loading the envs data)
  const [envSectionExpanded, setEnvSectionExpanded] = useState(false);
  const envFetchedRef = React.useRef(false);

  // Env fetch
  const fetchEnvs = useCallback(async () => {
    // 没有安全会话就不去撞接口：后端会 403，用户只会看到一句看不懂的错误。
    if (!securitySessionActive) return;
    setLoading(true);
    setEnvsError('');
    try {
      const res = await authFetch(API_URL, { headers: { ...getAuthHeaders() } });
      const data = await res.json();
      if (!res.ok) {
        const msg = data?.error || '获取失败';
        if (msg.includes('Token') || msg.includes('令牌')) {
          setEnvsError('登录状态已失效，请重新登录后再读取。');
          setNotification({ message: '登录状态已失效，请重新登录', type: 'error' });
        } else if (msg.includes('权限') || msg.includes('管理员')) {
          setEnvsError('当前账号没有读取环境变量的权限。');
          setNotification({ message: '需要管理员权限', type: 'error' });
        } else {
          setEnvsError('读取环境变量失败，请稍后重试。');
          setNotification({ message: msg, type: 'error' });
        }
        return;
      }
      if (data.success) {
        let envArr: EnvItem[] = [];
        // 后端对管理员返回 AES-256-CBC 加密载荷 {data, iv}，密钥由登录用户 id 派生
        if (typeof data.data === 'string' && data.data && typeof data.iv === 'string' && data.iv) {
          if (!user?.id) {
            setEnvsError('当前登录信息不完整，请重新登录后再读取。');
            setNotification({ message: '缺少用户标识，无法解密数据', type: 'error' });
            return;
          }
          const decryptedJson = decryptAES256(data.data, data.iv, user.id);
          const decryptedData = JSON.parse(decryptedJson);
          if (Array.isArray(decryptedData)) {
            envArr = decryptedData;
          } else {
            setEnvsError('环境变量数据格式异常，请稍后重试。');
            setNotification({ message: '解密数据格式错误', type: 'error' });
            return;
          }
        } else if (Array.isArray(data.envs)) {
          envArr = data.envs;
        } else if (data.envs && typeof data.envs === 'object') {
          envArr = Object.entries(data.envs).map(([key, value]) => ({ key, value: String(value) }));
        }
        envArr = envArr.map(item => ({ ...item, source: getEnvSource(item.key) }));
        setEnvs(envArr.map(item => {
          const rawKey = item.key.includes(':') ? item.key.split(':').pop() : item.key;
          return rawKey === 'USER_STORAGE_MODE' ? { ...item, value: 'mongo' } : item;
        }));
        setEnvsLoadedAt(new Date().toLocaleString());
      } else {
        setEnvsError('读取环境变量失败，请稍后重试。');
        setNotification({ message: data.error || '获取失败', type: 'error' });
      }
    } catch (e) {
      setEnvsError('读取环境变量失败，请检查网络后重试。');
      setNotification({ message: '获取失败：' + (e instanceof Error ? e.message : '未知错误'), type: 'error' });
    } finally { setLoading(false); }
  }, [securitySessionActive, setNotification, user?.id]);

  // Lazy fetch when env section is expanded
  useEffect(() => {
    if (envSectionExpanded && !envFetchedRef.current) {
      envFetchedRef.current = true;
      fetchEnvs();
    }
  }, [envSectionExpanded, fetchEnvs]);

  // Env CRUD handlers
  const handleStartEdit = useCallback((item: EnvItem) => {
    if (!canWrite) return;
    setEditingKey(item.key);
    setForm({ key: item.key, value: item.value, desc: item.desc });
  }, [canWrite]);

  const handleCancelEdit = useCallback(() => {
    setEditingKey(null);
    setForm({});
  }, []);

  const handleSaveEdit = useCallback(async () => {
    if (!canWrite) return;
    if (!form.key) return;
    const key = form.key;
    const value = (form.value || '').trim();
    if (!value) { setNotification({ message: 'value 不能为空', type: 'error' }); return; }
    try {
      const res = await authFetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', ...getAuthHeaders() }, body: JSON.stringify({ key, value, desc: form.desc || '' }) });
      const data = await res.json();
      if (!res.ok) { setNotification({ message: data.error || '保存失败', type: 'error' }); return; }
      setNotification({ message: `${key} 已保存`, type: 'success' });
      setEditingKey(null); setForm({});
      await fetchEnvs();
    } catch (e) { setNotification({ message: '保存失败：' + (e instanceof Error ? e.message : '未知错误'), type: 'error' }); }
  }, [canWrite, form, fetchEnvs, setNotification]);

  const handleDeleteEnvVar = useCallback(async (key: string) => {
    if (!canWrite) return;
    const ok = await confirm({
      title: `删除环境变量「${key}」？`,
      description: '删除后依赖该变量的功能会立即失效，且不会自动回退到 .env 里的旧值。',
      tone: 'danger',
      confirmLabel: '删除',
    });
    if (!ok) return;
    try {
      const res = await authFetch(API_URL, { method: 'DELETE', headers: { 'Content-Type': 'application/json', ...getAuthHeaders() }, body: JSON.stringify({ key }) });
      const data = await res.json();
      if (!res.ok) { setNotification({ message: data.error || '删除失败', type: 'error' }); return; }
      setNotification({ message: `${key} 已删除`, type: 'success' });
      await fetchEnvs();
    } catch (e) { setNotification({ message: '删除失败：' + (e instanceof Error ? e.message : '未知错误'), type: 'error' }); }
  }, [canWrite, fetchEnvs, setNotification]);

  // Configuration workflow
  const fetchConfigurationIssues = useCallback(async (): Promise<boolean> => {
    setConfigurationStatusLoading(true);
    try {
      const res = await authFetch(CONFIGURATION_NOTICE_API, { credentials: 'include', headers: { ...getAuthHeaders() } });
      const payload: unknown = await res.json().catch(() => null);
      if (!res.ok || !payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
      const rawIssues = (payload as Record<string, unknown>).issues;
      setConfigurationIssues(Array.isArray(rawIssues) ? rawIssues.filter(isConfigurationNoticeIssue) : []);
      setConfigurationStatusFetched(true);
      return true;
    } catch {
      // auxiliary fetch
      return false;
    } finally {
      setConfigurationStatusLoading(false);
    }
  }, []);

  const configurationTargetIssueId = searchParams.get('configIssue');

  useEffect(() => {
    if (!configurationWorkflow && !configurationTargetIssueId) return;
    let cancelled = false;
    let timer: number;
    let consecutiveFailures = 0;
    const BASE_POLL_MS = 15000; // G11-08: 由 3s 提到 15s，避免高频轮询健康接口
    const MAX_POLL_MS = 120000; // 指数退避封顶 2 分钟

    const scheduleNext = (delayMs: number) => {
      if (cancelled) return;
      timer = window.setTimeout(async () => {
        if (cancelled) return;
        const ok = await fetchConfigurationIssues();
        if (cancelled) return;
        if (ok) {
          consecutiveFailures = 0;
          scheduleNext(BASE_POLL_MS);
        } else {
          consecutiveFailures += 1;
          const backoffMs = Math.min(BASE_POLL_MS * 2 ** (consecutiveFailures - 1), MAX_POLL_MS);
          scheduleNext(backoffMs);
        }
      }, delayMs);
    };

    void fetchConfigurationIssues();
    scheduleNext(BASE_POLL_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [configurationTargetIssueId, configurationWorkflow, fetchConfigurationIssues]);

  useEffect(() => {
    if (!configurationTargetIssueId) return;
    const scrollTimer = window.setTimeout(() => {
      document.querySelector(`[data-env-section="${getConfigurationSectionKey(configurationTargetIssueId)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 250);
    return () => window.clearTimeout(scrollTimer);
  }, [configurationTargetIssueId]);

  useEffect(() => {
    if (!configurationWorkflow || configurationStatusLoading || !configurationStatusFetched) return;
    const ignoredIds = new Set(configurationWorkflow.ignoredIds);
    const pendingIssues = configurationWorkflow.issues.filter(
      (issue) => !ignoredIds.has(issue.id) && configurationIssues.some((current) => current.id === issue.id),
    );
    const currentTargetStillPending = configurationTargetIssueId
      ? pendingIssues.some((issue) => issue.id === configurationTargetIssueId) : false;
    if (pendingIssues.length === 0) {
      if (configurationTargetIssueId) setSearchParams((prev) => { const n = new URLSearchParams(prev); n.delete('configIssue'); return n; }, { replace: true });
      return;
    }
    if (!currentTargetStillPending) {
      const nextIssue = pendingIssues[0];
      setSearchParams((prev) => { const n = new URLSearchParams(prev); n.set('configIssue', nextIssue.id); return n; }, { replace: true });
    }
  }, [configurationIssues, configurationStatusFetched, configurationStatusLoading, configurationTargetIssueId, configurationWorkflow, setSearchParams]);

  const ignoreConfigurationIssue = useCallback((issueId: string) => {
    if (!configurationWorkflow) return;
    const ignoredIds = Array.from(new Set([...configurationWorkflow.ignoredIds, issueId]));
    const nextWorkflow = { ...configurationWorkflow, ignoredIds };
    writeConfigurationWorkflow(nextWorkflow);
    setConfigurationWorkflow(nextWorkflow);
  }, [configurationWorkflow]);

  // Source modal handlers
  const handleSourceClickWrapper = useCallback((source: string) => {
    handleSourceClick(source, setSelectedSource, setShowSourceModal);
  }, []);
  const handleSourceModalCloseWrapper = useCallback(() => {
    handleSourceModalClose(setShowSourceModal);
  }, []);

  const configurationCurrentIds = new Set(configurationIssues.map((issue) => issue.id));
  const configurationProgressItems = configurationWorkflow?.issues.filter(
    (issue) => !configurationWorkflow.ignoredIds.includes(issue.id),
  ) || [];
  const configurationNextIssue = configurationProgressItems.find((issue) => configurationCurrentIds.has(issue.id));

  // Admin check: admin 可只读查看，写操作由 canWrite（superadmin）门控
  if (!user || !isAdminRole(user.role)) {
    return (
      <LazyMotion features={domAnimation}>
        <div className="space-y-6">
          <InfoPanel>
            <div className="flex items-start gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-rose-200 bg-rose-50 text-rose-600">
                <FaLock className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-xl font-semibold text-slate-900">访问被拒绝</h2>
                <p className="mt-2 text-sm leading-6 text-slate-600">你不是管理员，禁止访问！请用管理员账号登录后再来。</p>
                <p className="mt-1 text-xs italic text-rose-600">环境变量管理仅限管理员使用</p>
              </div>
            </div>
          </InfoPanel>
        </div>
      </LazyMotion>
    );
  }

  return (
    <LazyMotion features={domAnimation}>
      <div className="space-y-6">
        {/* Header */}
        <InfoQueryHero
          eyebrow="Env Manager"
          title="环境变量管理"
          description="查看系统环境变量配置，支持加密存储和传输。所有变量按数据来源标记，仅管理员可访问。"
          icon={FaCog}
          meta={
            <div className="flex flex-wrap gap-2">
              <InfoBadge>实时查看系统环境变量</InfoBadge>
              <InfoBadge tone="emerald">支持 AES-256 加密传输</InfoBadge>
              <InfoBadge>自动解密显示数据</InfoBadge>
              <InfoBadge tone="rose">仅管理员可访问</InfoBadge>
            </div>
          }
        />

        {securitySessionActive ? (
          <>
        {!canWrite ? (
          <InfoPanel className="border-amber-200 bg-amber-50/70">
            <div className="flex items-start gap-2 text-sm text-amber-800">
              <FaLock className="w-4 h-4 mt-0.5 shrink-0" aria-hidden />
              <span className="min-w-0">
                当前账号为只读管理员：环境变量的编辑 / 删除需要超级管理员权限，列表中的写入控件已禁用。
              </span>
            </div>
          </InfoPanel>
        ) : null}

        {/* Configuration Workflow */}
        {configurationWorkflow && configurationProgressItems.length > 0 && (
          <m.section className="rounded-2xl border border-amber-200 bg-amber-50/80 shadow-sm backdrop-blur-xl" initial={ENTER_INITIAL} animate={ENTER_ANIMATE} transition={trans06}>
            <div className="flex flex-col gap-3 border-b border-amber-200 px-4 py-3 sm:px-5 sm:py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <h3 className="text-lg font-semibold text-amber-900">服务配置处理进度</h3>
                <p className="mt-1 text-sm text-amber-800">
                  {configurationNextIssue ? `当前处理：${configurationNextIssue.label}` : configurationStatusFetched ? '全部配置已完成' : '正在检查配置状态...'}
                </p>
              </div>
              <button type="button" onClick={() => { if (!configurationNextIssue) return; setSearchParams((prev) => { const n = new URLSearchParams(prev); n.set('configIssue', configurationNextIssue.id); return n; }, { replace: true }); }} disabled={!configurationNextIssue} className="inline-flex items-center justify-center gap-2 rounded-2xl bg-amber-500 px-5 py-3 text-sm font-semibold text-white transition hover:bg-amber-600 disabled:cursor-not-allowed disabled:opacity-50 shrink-0">
                {configurationNextIssue ? '处理下一项' : '已完成'}
              </button>
            </div>
            <div className="grid gap-2 px-4 py-3 sm:px-5 sm:py-4 md:grid-cols-2">
              {configurationProgressItems.map((issue) => {
                const resolved = !configurationCurrentIds.has(issue.id);
                return (
                  <div key={issue.id} className={`flex items-center gap-3 rounded-2xl border px-3 py-2 text-sm ${resolved ? 'border-emerald-200 bg-emerald-50/80 text-emerald-700' : 'border-amber-200 bg-white/80 text-amber-900'}`}>
                    {resolved ? <FaCheckCircle className="shrink-0" /> : <FaInfoCircle className="shrink-0" />}
                    <span className="min-w-0 flex-1 break-words">{issue.label}</span>
                    {!resolved && <button type="button" onClick={() => ignoreConfigurationIssue(issue.id)} className="shrink-0 text-xs text-slate-500 underline hover:text-slate-900">忽略</button>}
                  </div>
                );
              })}
            </div>
          </m.section>
        )}

        {/* Env Vars Table */}
        <m.section data-env-section="envs" className={studioSurfaceClassName} initial={ENTER_INITIAL} animate={ENTER_ANIMATE} transition={trans06}>
          <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-3 sm:px-5 sm:py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h3 className="text-lg font-semibold text-slate-800">环境变量列表</h3>
              <p className="mt-1 text-sm text-slate-500">查看系统环境变量配置，支持加密传输、自动解密和数据来源标记。</p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <m.button type="button" onClick={() => { envFetchedRef.current = true; fetchEnvs(); }} disabled={loading} className={studioPrimaryButtonClassName} whileTap={{ scale: 0.97 }}>
                <FaSync className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />刷新
              </m.button>
              <m.button type="button" onClick={() => { startTransition(() => setEnvSectionExpanded((v) => !v)); }} className={studioSecondaryButtonClassName} whileTap={{ scale: 0.97 }}>
                <m.span animate={{ rotate: envSectionExpanded ? 0 : -90 }} transition={prefersReducedMotion ? NO_DURATION : { duration: 0.2 }} className="inline-flex"><FaChevronDown className="w-4 h-4" /></m.span>
                {envSectionExpanded ? '收起' : '展开'}
              </m.button>
            </div>
          </div>
          <AnimatePresence initial={false}>
            {envSectionExpanded && (
              <m.div key="env-list-wrap" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={prefersReducedMotion ? NO_DURATION : { duration: 0.25 }} className="space-y-4 px-4 py-4 sm:px-5 sm:py-5">
                <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4">
                  <div className="flex items-start gap-3 text-sm text-slate-700">
                    <FaInfoCircle className="w-4 h-4 text-slate-500 flex-shrink-0 mt-0.5" aria-hidden />
                    <span className="min-w-0 font-medium leading-relaxed">带信息图标的变量表示有明确的数据来源信息</span>
                  </div>
                </div>
                {loading ? (
                  <StudioLoadingState text="加载中..." minHeightClassName="min-h-[200px]" />
                ) : envsError ? (
                  <StudioErrorState message={envsError} onRetry={() => { envFetchedRef.current = true; void fetchEnvs(); }} />
                ) : envs.length === 0 ? (
                  <StudioEmptyState
                    message="暂无环境变量数据"
                    action={(
                      <button type="button" onClick={() => { envFetchedRef.current = true; void fetchEnvs(); }} className={studioGhostButtonClassName}>
                        <FaSync aria-hidden /> 重新读取
                      </button>
                    )}
                  />
                ) : (
                  <div className="overflow-x-auto rounded-2xl border border-slate-200">
                    {isMobile ? (
                      <div className="space-y-3 p-2">
                        {envs.map((item, idx) => (
                          <m.div key={item.key} className="rounded-2xl border border-slate-200 bg-white/80 p-4 shadow-sm backdrop-blur-xl hover:shadow transition" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={prefersReducedMotion ? NO_DURATION : { duration: 0.25, delay: idx * 0.02 }}>
                            <div className="flex items-start gap-3">
                              {item.source && <button type="button" onClick={() => handleSourceClickWrapper(item.source!)} className="flex-shrink-0 self-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 focus-visible:ring-offset-1" aria-label="查看数据来源"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-slate-600"><FaInfoCircle className="w-3 h-3" aria-hidden /></span></button>}
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="min-w-0 flex-1 text-sm sm:text-base font-semibold text-slate-900 tracking-wide break-words">{item.key.split(':').pop() || item.key}</div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button type="button" onClick={() => handleStartEdit(item)} disabled={!canWrite} className="min-h-11 min-w-11 rounded-full p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40" title={canWrite ? '编辑' : '需要超级管理员权限'} aria-label="编辑该变量"><FaEdit className="w-3.5 h-3.5" aria-hidden /></button>
                                    <button type="button" onClick={() => handleDeleteEnvVar(item.key)} disabled={!canWrite} className="min-h-11 min-w-11 rounded-full p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-40" title={canWrite ? '删除' : '需要超级管理员权限'} aria-label="删除该变量"><FaTrash className="w-3.5 h-3.5" aria-hidden /></button>
                                  </div>
                                </div>
                                {editingKey === item.key ? (
                                  <div className="mt-2 space-y-2">
                                    <input value={form.value || ''} onChange={(e) => setForm((prev) => ({ ...prev, value: e.target.value }))} className={studioFieldClassName} autoComplete="off" spellCheck={false} />
                                    <div className="flex items-center gap-2 justify-end">
                                      <button type="button" onClick={handleCancelEdit} className="inline-flex min-h-11 items-center gap-1 rounded-2xl border border-slate-200 bg-white/80 px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:border-slate-300 hover:text-slate-900"><FaTimes className="w-3 h-3" aria-hidden />取消</button>
                                      <button type="button" onClick={handleSaveEdit} className="inline-flex min-h-11 items-center gap-1 rounded-2xl bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-slate-800"><FaCheck className="w-3 h-3" aria-hidden />保存</button>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="mt-2 rounded-2xl border border-slate-200 bg-slate-50/80 px-3 py-2 font-mono text-xs sm:text-sm text-slate-700 whitespace-pre-wrap break-words leading-relaxed">{item.value}</div>
                                )}
                              </div>
                            </div>
                          </m.div>
                        ))}
                      </div>
                    ) : (
                      <table className="min-w-full">
                        <thead><tr className="bg-slate-50/80 border-b border-slate-200">
                          <th className="px-4 py-3 text-left text-sm font-semibold text-slate-600 min-w-[200px] w-1/3">变量名</th>
                          <th className="px-4 py-3 text-left text-sm font-semibold text-slate-600 min-w-[300px] w-1/2">值</th>
                          <th className="px-4 py-3 text-center text-sm font-semibold text-slate-600 w-[120px]">操作</th>
                        </tr></thead>
                        <tbody>
                          {envs.map((item, idx) => (
                            <tr key={item.key} className={`border-b border-slate-100 last:border-b-0 ${idx % 2 === 0 ? 'bg-white/60' : 'bg-slate-50/40'}`}>
                              <td className="px-4 py-3 font-mono text-sm font-medium text-slate-900 align-top">
                                <div className="break-words whitespace-normal leading-relaxed flex items-start gap-1">
                                  {item.source && <button type="button" onClick={() => handleSourceClickWrapper(item.source!)} className="mt-0.5 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-500 transition-colors hover:bg-slate-200 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 focus-visible:ring-offset-1" aria-label="查看数据来源"><FaInfoCircle className="h-3 w-3" aria-hidden /></button>}
                                  <span className="min-w-0">{item.key.split(':').pop() || item.key}</span>
                                </div>
                              </td>
                              <td className="px-4 py-3 font-mono text-sm text-slate-700 align-top">
                                {editingKey === item.key ? (
                                  <div className="flex items-center gap-2">
                                    <input value={form.value || ''} onChange={(e) => setForm((prev) => ({ ...prev, value: e.target.value }))} className={`${studioFieldClassName} min-w-0 flex-1`} autoComplete="off" spellCheck={false} />
                                    <button type="button" onClick={handleSaveEdit} className="min-h-11 min-w-11 rounded-full p-2 text-slate-900 transition hover:bg-slate-100 hover:text-slate-700" title="保存" aria-label="保存该变量"><FaCheck className="w-4 h-4" aria-hidden /></button>
                                    <button type="button" onClick={handleCancelEdit} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600" title="取消" aria-label="取消编辑"><FaTimes className="w-4 h-4" aria-hidden /></button>
                                  </div>
                                ) : <div className="break-words whitespace-pre-wrap leading-relaxed">{item.value}</div>}
                              </td>
                              <td className="px-4 py-3 align-top">
                                <div className="flex items-center justify-center gap-1">
                                  <button type="button" onClick={() => handleStartEdit(item)} disabled={!canWrite} className="min-h-11 min-w-11 rounded-full p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40" title={canWrite ? '编辑' : '需要超级管理员权限'} aria-label="编辑该变量"><FaEdit className="w-3.5 h-3.5" aria-hidden /></button>
                                  <button type="button" onClick={() => handleDeleteEnvVar(item.key)} disabled={!canWrite} className="min-h-11 min-w-11 rounded-full p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-40" title={canWrite ? '删除' : '需要超级管理员权限'} aria-label="删除该变量"><FaTrash className="w-3.5 h-3.5" aria-hidden /></button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                )}
                {!loading && envs.length > 0 && (
                  <m.div initial={ENTER_INITIAL} animate={ENTER_ANIMATE} transition={trans03} className="mt-6 pt-4 border-t border-slate-200">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-0">
                      <div className="flex min-w-0 flex-wrap items-center gap-3">
                        <div className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50/80 px-4 py-2.5">
                          <div className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse"></div>
                          <span className="text-sm font-semibold text-slate-700">总计 {envs.length} 个环境变量</span>
                        </div>
                        <div className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/80 px-4 py-2.5">
                          <div className="w-2 h-2 bg-emerald-500 rounded-full"></div>
                          <span className="text-xs sm:text-sm font-medium text-emerald-700">数据正常</span>
                        </div>
                      </div>
                      <div className="flex min-w-0 items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50/80 px-4 py-2.5">
                        <div className="w-2 h-2 bg-slate-400 rounded-full"></div>
                        <span className="break-words text-xs sm:text-sm text-slate-600">本次加载于: {envsLoadedAt ?? '未知'}</span>
                      </div>
                    </div>
                  </m.div>
                )}
              </m.div>
            )}
          </AnimatePresence>
        </m.section>

        {/* Self-contained sections */}
        <SelfContainedEmailSystemSettingsSection prefersReducedMotion={prefersReducedMotion} />
        <SelfContainedOutemailSettingsSection prefersReducedMotion={prefersReducedMotion} />
        <SelfContainedCodeSettingSection title="MOD 列表修改码设置" description="管理 MOD 列表修改码，用于保护列表编辑入口。" sectionKey="modlist" apiUrl={MODLIST_API} inputLabel="修改码" inputPlaceholder="请输入修改码（仅用于校验，不会回显明文）" prefersReducedMotion={prefersReducedMotion} />
        <SelfContainedCodeSettingSection title="TTS 生成码设置" description="管理 TTS 生成码，用于限制语音生成入口。" sectionKey="tts" apiUrl={TTS_API} inputLabel="生成码" inputPlaceholder="请输入生成码（仅用于校验，不会回显明文）" prefersReducedMotion={prefersReducedMotion} />
        <TtsProviderConfigSection />
        <SelfContainedGoogleClientIdsSection prefersReducedMotion={prefersReducedMotion} />
        <SelfContainedSynapseAndroidConfigSection prefersReducedMotion={prefersReducedMotion} />
        <SelfContainedCDictDonationConfigSection prefersReducedMotion={prefersReducedMotion} />
        <SelfContainedCDictSigningConfigSection prefersReducedMotion={prefersReducedMotion} />
        <SelfContainedCDictUpstreamConfigSection prefersReducedMotion={prefersReducedMotion} />
        <SelfContainedNexaiSigningConfigSection prefersReducedMotion={prefersReducedMotion} />
        <SelfContainedQqGuardSigningConfigSection prefersReducedMotion={prefersReducedMotion} />
        <SelfContainedProxycheckConfigSection prefersReducedMotion={prefersReducedMotion} />
        <SelfContainedRegistrationInviteConfigSection prefersReducedMotion={prefersReducedMotion} />
        <SelfContainedFirstVisitVerificationConfigSection prefersReducedMotion={prefersReducedMotion} />
        <AccountRiskPolicySection prefersReducedMotion={prefersReducedMotion} />
        <SecuritySessionPolicySection prefersReducedMotion={prefersReducedMotion} />
        <RegionPolicySection prefersReducedMotion={prefersReducedMotion} />
        <RuntimeConfigSections />
        <SelfContainedSecretKeySection title="短链 AES_KEY 设置" description="管理短链 AES_KEY。用于短链接 ID 加密解密，防止短链 ID 被枚举遍历。" sectionKey="shortaes" apiUrl={SHORTURL_AES_API} inputLabel="AES_KEY" inputPlaceholder="请输入 AES_KEY（仅用于加解密，不会回显明文）" useSignedRequest prefersReducedMotion={prefersReducedMotion} />
        <SelfContainedSecretKeySection title="Webhook 密钥设置" description="管理 Webhook 路由密钥和签名密钥。用于接收外部服务 webhook 请求，验证请求来源合法性。" sectionKey="webhook" apiUrl={WEBHOOK_SECRET_API} inputLabel="密钥 Secret" inputPlaceholder="请输入 Webhook 密钥（支持 Base64 或明文，不回显明文）" extraField={{ label: 'Route Key（可选，默认 DEFAULT）', placeholder: '例如：ORDER、PAY 等，留空为 DEFAULT' }} prefersReducedMotion={prefersReducedMotion} />
        <SelfContainedIpfsConfigSection prefersReducedMotion={prefersReducedMotion} />
        <SelfContainedTurnstileConfigSection prefersReducedMotion={prefersReducedMotion} />
        <SelfContainedHcaptchaConfigSection prefersReducedMotion={prefersReducedMotion} />
        <SelfContainedClarityConfigSection prefersReducedMotion={prefersReducedMotion} />
        <SelfContainedGithubBillingConfigSection prefersReducedMotion={prefersReducedMotion} />
        <SelfContainedEcoEnchantsTokenSection />
        <SelfContainedEcoEnchantsWebhookSection />
        <SelfContainedSecuritySecretSection />
        <RevealKeysSection prefersReducedMotion={prefersReducedMotion} />
        <SelfContainedMediaToolConfigSection />
        <SelfContainedProjectLumenConfigSection />
        <SelfContainedLumenServerConfigSection prefersReducedMotion={prefersReducedMotion} />
        <SelfContainedLibreChatProvidersSection prefersReducedMotion={prefersReducedMotion} />
        <SelfContainedGeoGebraAiConfigSection prefersReducedMotion={prefersReducedMotion} />
        <SelfContainedBilibiliExtensionConfigSection prefersReducedMotion={prefersReducedMotion} />

        {/* Source Modal */}
        <StudioModal
          open={showSourceModal}
          onClose={handleSourceModalCloseWrapper}
          labelledBy="env-source-modal-title"
          maxWidthClassName="max-w-md"
        >
          <div className="text-center">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-slate-100">
              <FaInfoCircle className="h-8 w-8 text-slate-600" aria-hidden />
            </div>
            <h3 id="env-source-modal-title" className="mb-2 text-xl font-semibold text-slate-900">数据来源</h3>
            <p className="mb-6 break-words text-sm leading-7 text-slate-600">{selectedSource}</p>
            <button type="button" onClick={handleSourceModalCloseWrapper} className={studioPrimaryButtonClassName}>确定</button>
          </div>
        </StudioModal>
          </>
        ) : (
          <SecurityGate
            title="环境变量与密钥需要先验证身份"
            description="这一页能改系统密钥、数据库连接、邮件与支付通道。验证一次后复用同一枚安全会话（几分钟有效）；验证之前页面不会加载任何配置，也不会发起读取请求。"
            onEstablished={() => setEnvSectionExpanded(true)}
          />
        )}
      </div>
    </LazyMotion>
  );
};

export default EnvManager;

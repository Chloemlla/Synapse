import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence, MotionConfig } from 'framer-motion';
import { useNotification } from '../shared/Notification';
import { useConfirm } from '../confirm/ConfirmDialogProvider';
import { getApiBaseUrl } from '../../api/api';
import { useAuth } from '../../hooks/useAuth';
import { isSuperAdmin } from '../../utils/rbac';
import {
  FaBan,
  FaCheck,
  FaClock,
  FaCoins,
  FaCopy,
  FaCreditCard,
  FaEdit,
  FaEye,
  FaEyeSlash,
  FaKey,
  FaPlus,
  FaReceipt,
  FaSearch,
  FaShieldAlt,
  FaSyncAlt,
  FaTimes,
  FaTrash,
} from 'react-icons/fa';
import { cn } from '../../utils/cn';
import { studioPageClassName, studioPageFont, studioSubPanelClassName, studioTileClassName } from '../studioTheme';
import { StudioEmptyState, StudioErrorState, StudioLoadingState } from '../studioFeedback';
import { secureFetch } from '@/api/secureFetch';

type BillingMode = 'metered' | 'prepaid';
type ManagerView = 'keys' | 'billing';

interface LinuxDoCreditConfig {
  enabled: boolean;
  protocol: 'epay' | 'ldc';
  gatewayBase: string;
  creditRate: number;
  minMoney: number;
  maxMoney: number;
  pidConfigured: boolean;
}

interface LinuxDoCreditOrder {
  outTradeNo: string;
  tradeNo: string | null;
  keyId: string;
  money: number;
  credits: number;
  orderName: string;
  status: string;
  payUrl: string | null;
  paidAt: string | null;
  creditedAt: string | null;
  expiresAt: string;
  createdAt: string;
}

interface ApiKeyManagerProps {
  initialView?: ManagerView;
}

interface ApiKeyItem {
  keyId: string;
  name: string;
  userId: string;
  permissions: string[];
  rateLimit: number;
  expiresAt: string | null;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  usageCount: number;
  enabled: boolean;
  /** RC-19：三态处罚。存量 Key 没有这些字段 ⇒ 按 active 处理。 */
  status?: 'active' | 'throttled' | 'suspended';
  penaltyUntil?: string | null;
  penaltyReason?: string;
  penaltySource?: string;
  effectiveRateLimit?: number | null;
  billingEnabled?: boolean;
  billingMode?: BillingMode;
  balanceCredits?: number;
  totalChargedCredits?: number;
  totalBillableRequests?: number;
  lastBillingAt?: string | null;
  createdAt: string;
}

interface PermissionDetail {
  key: string;
  label: string;
  description: string;
  category: string;
  costCredits: number;
  endpoints: string[];
  adminOnly?: boolean;
}

interface BillingRate {
  permission: string;
  label: string;
  costCredits: number;
  description: string;
}

interface BillingEvent {
  keyId: string;
  userId: string;
  type: 'charge' | 'adjustment' | 'waived' | 'refund';
  permission: string;
  billingMode: BillingMode;
  costCredits: number;
  balanceDelta: number;
  balanceAfter: number | null;
  method: string | null;
  route: string | null;
  statusCode: number | null;
  requestId: string | null;
  reason: string | null;
  actorUserId: string | null;
  createdAt: string;
}

interface EditForm {
  name: string;
  permissions: string[];
  rateLimit: number;
  expiresInDays: number | '';
  expiryChanged: boolean;
  enabled: boolean;
  billingEnabled: boolean;
  billingMode: BillingMode;
}

interface ApiResult<T> {
  success?: boolean;
  error?: string;
  message?: string;
  plainKey?: string;
  key?: ApiKeyItem;
  keys?: ApiKeyItem[];
  permissions?: string[];
  permissionDetails?: PermissionDetail[];
  rates?: BillingRate[];
  events?: BillingEvent[];
  balanceCredits?: number;
  config?: LinuxDoCreditConfig;
  order?: LinuxDoCreditOrder;
  orders?: LinuxDoCreditOrder[];
  outTradeNo?: string;
  money?: number;
  credits?: number;
  payUrl?: string | null;
  formAction?: string;
  formFields?: Record<string, string>;
  expiresAt?: string;
  status?: string;
  data?: T;
}

const apiJson = async <T,>(path: string, opts?: RequestInit): Promise<ApiResult<T>> => {
  const headers = new Headers(opts?.headers);
  headers.set('Content-Type', 'application/json');
  const res = await secureFetch(`${getApiBaseUrl()}${path}`, { ...opts, headers, credentials: 'include' });
  const data = (await res.json().catch(() => ({}))) as ApiResult<T>;
  if (!res.ok) {
    if (!data.error && !data.message) {
      console.error(`[ApiKeyManager] ${path} 请求失败，HTTP ${res.status}`);
    }
    throw new Error(
      data.error || data.message || (res.status >= 500 ? '服务端暂时不可用，请稍后重试' : '请求失败，请稍后重试'),
    );
  }
  return data;
};

const clampNumber = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

const formatDate = (value?: string | null, withTime = false) => {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return withTime ? date.toLocaleString() : date.toLocaleDateString();
};

const formatCredits = (value?: number | null) => `${Number(value || 0).toFixed(2)} 点`;

const isExpired = (key: ApiKeyItem) => Boolean(key.expiresAt && new Date(key.expiresAt).getTime() <= Date.now());

/** RC-19：处罚态是否仍在生效（到期即自动失效，与后端读取侧同一口径）。 */
const activePenalty = (key: ApiKeyItem): 'throttled' | 'suspended' | null => {
  const status = key.status ?? 'active';
  if (status === 'active') return null;
  if (key.penaltyUntil && new Date(key.penaltyUntil).getTime() <= Date.now()) return null;
  return status;
};

const penaltyLabel = (penalty: 'throttled' | 'suspended'): string =>
  penalty === 'suspended' ? '已暂停' : '已降速';

const daysUntil = (value?: string | null): number | '' => {
  if (!value) return '';
  const diff = new Date(value).getTime() - Date.now();
  if (!Number.isFinite(diff) || diff <= 0) return 1;
  return Math.max(1, Math.ceil(diff / 86400000));
};

const normalizePermissionSelection = (current: string[], permission: string) => {
  if (permission === '*') return current.includes('*') ? ['status'] : ['*'];
  const withoutAll = current.filter((item) => item !== '*');
  return withoutAll.includes(permission)
    ? withoutAll.filter((item) => item !== permission)
    : [...withoutAll, permission];
};

const ApiKeyManager: React.FC<ApiKeyManagerProps> = ({ initialView = 'keys' }) => {
  const { setNotification } = useNotification();
  const confirm = useConfirm();
  const { user } = useAuth();
  // Only superadmins may create/revoke/adjust API keys; regular admins get read-only access.
  const canWrite = isSuperAdmin(user?.role);
  const [view, setView] = useState<ManagerView>(initialView);
  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [permissionDetails, setPermissionDetails] = useState<PermissionDetail[]>([]);
  const [billingRates, setBillingRates] = useState<BillingRate[]>([]);
  const [canManageAll, setCanManageAll] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'revoked' | 'expired'>('all');
  const [billingFilter, setBillingFilter] = useState<'all' | BillingMode>('all');

  const [newName, setNewName] = useState('');
  const [newPerms, setNewPerms] = useState<string[]>(['status']);
  const [newRate, setNewRate] = useState(60);
  const [newExpDays, setNewExpDays] = useState<number | ''>('');
  const [newBillingEnabled, setNewBillingEnabled] = useState(true);
  const [newBillingMode, setNewBillingMode] = useState<BillingMode>('metered');
  const [newBalanceCredits, setNewBalanceCredits] = useState<number | ''>('');
  const [creating, setCreating] = useState(false);

  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [editingKeyId, setEditingKeyId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<EditForm | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [eventsKey, setEventsKey] = useState<ApiKeyItem | null>(null);
  const [billingEvents, setBillingEvents] = useState<BillingEvent[]>([]);
  const [eventsLoading, setEventsLoading] = useState(false);
  const eventsRequestRef = useRef(0);
  const eventsKeyRef = useRef<string | null>(null);
  const [adjustCredits, setAdjustCredits] = useState<number | ''>('');
  const [adjustReason, setAdjustReason] = useState('');
  const [adjusting, setAdjusting] = useState(false);

  // LINUX DO Credit recharge UI state
  const [linuxDoCreditConfig, setLinuxDoCreditConfig] = useState<LinuxDoCreditConfig | null>(null);
  const [rechargeKey, setRechargeKey] = useState<ApiKeyItem | null>(null);
  const [rechargeMoney, setRechargeMoney] = useState<number | ''>(10);
  const [recharging, setRecharging] = useState(false);
  const [rechargeOrders, setRechargeOrders] = useState<LinuxDoCreditOrder[]>([]);
  const [pendingOutTradeNo, setPendingOutTradeNo] = useState<string | null>(null);

  useEffect(() => setView(initialView), [initialView]);

  const permissionMap = useMemo(
    () => new Map(permissionDetails.map((permission) => [permission.key, permission])),
    [permissionDetails],
  );

  const allPermissions = useMemo(
    () => permissionDetails.map((permission) => permission.key),
    [permissionDetails],
  );

  const stats = useMemo(() => {
    const active = keys.filter((key) => key.enabled && !isExpired(key)).length;
    const revoked = keys.filter((key) => !key.enabled).length;
    const totalCharged = keys.reduce((sum, key) => sum + (key.totalChargedCredits || 0), 0);
    const billableRequests = keys.reduce((sum, key) => sum + (key.totalBillableRequests || 0), 0);
    const prepaidBalance = keys.reduce((sum, key) => sum + (key.billingMode === 'prepaid' ? key.balanceCredits || 0 : 0), 0);
    return { active, revoked, totalCharged, billableRequests, prepaidBalance };
  }, [keys]);

  const filteredKeys = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return keys.filter((key) => {
      if (keyword) {
        const haystack = `${key.name} ${key.keyId} ${key.userId} ${key.permissions.join(' ')}`.toLowerCase();
        if (!haystack.includes(keyword)) return false;
      }
      if (statusFilter === 'active' && (!key.enabled || isExpired(key))) return false;
      if (statusFilter === 'revoked' && key.enabled) return false;
      if (statusFilter === 'expired' && !isExpired(key)) return false;
      if (billingFilter !== 'all' && (key.billingMode || 'metered') !== billingFilter) return false;
      return true;
    });
  }, [billingFilter, keys, search, statusFilter]);

  const fetchKeys = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      try {
        const data = await apiJson<never>('/api/apikeys/all');
        setKeys(data.keys || []);
        setCanManageAll(true);
      } catch {
        const data = await apiJson<never>('/api/apikeys/mine');
        setKeys(data.keys || []);
        setCanManageAll(false);
      }
    } catch (err) {
      setNotification({ message: err instanceof Error ? err.message : '获取 API Key 列表失败', type: 'error' });
      setLoadError('获取 API Key 列表失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  }, [setNotification]);

  const fetchMeta = useCallback(async () => {
    try {
      const [permissionsData, ratesData] = await Promise.all([
        apiJson<never>('/api/apikeys/permissions'),
        apiJson<never>('/api/apikeys/billing/rates'),
      ]);
      const details = permissionsData.permissionDetails || (permissionsData.permissions || []).map((permission) => ({
        key: permission,
        label: permission,
        description: permission,
        category: 'utility',
        costCredits: 0,
        endpoints: [],
      }));
      setPermissionDetails(details);
      setBillingRates(ratesData.rates || details.map((permission) => ({
        permission: permission.key,
        label: permission.label,
        costCredits: permission.costCredits,
        description: permission.description,
      })));
    } catch {
      setPermissionDetails([]);
      setBillingRates([]);
    }
  }, []);

  useEffect(() => {
    fetchKeys();
    fetchMeta();
  }, [fetchKeys, fetchMeta]);

  const resetCreateForm = () => {
    setNewName('');
    setNewPerms(['status']);
    setNewRate(60);
    setNewExpDays('');
    setNewBillingEnabled(true);
    setNewBillingMode('metered');
    setNewBalanceCredits('');
  };

  const handleCreate = async () => {
    if (!newName.trim()) {
      setNotification({ message: '请输入名称', type: 'warning' });
      return;
    }
    setCreating(true);
    try {
      const data = await apiJson<never>('/api/apikeys', {
        method: 'POST',
        body: JSON.stringify({
          name: newName.trim(),
          permissions: newPerms,
          rateLimit: clampNumber(Number(newRate) || 60, 1, 1000),
          expiresInDays: newExpDays === '' ? null : newExpDays,
          billingEnabled: newBillingEnabled,
          billingMode: newBillingMode,
          balanceCredits: newBalanceCredits === '' ? 0 : newBalanceCredits,
        }),
      });
      setRevealedKey(data.plainKey || null);
      setShowKey(true);
      resetCreateForm();
      setShowCreate(false);
      fetchKeys();
      setNotification({ message: 'API Key 创建成功，请立即复制保存', type: 'success' });
    } catch (err) {
      setNotification({ message: err instanceof Error ? err.message : '创建失败', type: 'error' });
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (key: ApiKeyItem) => {
    const ok = await confirm({
      title: `吊销 API Key「${key.name}」？`,
      description: `该 Key（${key.keyId.slice(0, 8)}…）将立即失效，所有使用它的调用都会被拒绝，需要手动重新启用。`,
      tone: 'danger',
      confirmLabel: '吊销',
    });
    if (!ok) return;
    try {
      await apiJson<never>(`/api/apikeys/${key.keyId}/revoke`, { method: 'POST' });
      setNotification({ message: '已吊销', type: 'success' });
      fetchKeys();
    } catch (err) {
      setNotification({ message: err instanceof Error ? err.message : '操作失败', type: 'error' });
    }
  };

  const handleEnable = async (keyId: string) => {
    try {
      await apiJson<never>(`/api/apikeys/${keyId}/enable`, { method: 'POST' });
      setNotification({ message: '已启用', type: 'success' });
      fetchKeys();
    } catch (err) {
      setNotification({ message: err instanceof Error ? err.message : '操作失败', type: 'error' });
    }
  };

  const handleDelete = async (key: ApiKeyItem) => {
    const ok = await confirm({
      title: `永久删除 API Key「${key.name}」？`,
      description: `将删除 Key ${key.keyId.slice(0, 8)}… 及其计费记录关联，此操作不可恢复。`,
      tone: 'danger',
      confirmLabel: '删除',
    });
    if (!ok) return;
    try {
      await apiJson<never>(`/api/apikeys/${key.keyId}`, { method: 'DELETE' });
      setNotification({ message: '已删除', type: 'success' });
      if (eventsKey?.keyId === key.keyId) setEventsKey(null);
      fetchKeys();
    } catch (err) {
      setNotification({ message: err instanceof Error ? err.message : '删除失败', type: 'error' });
    }
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text).then(
      () => setNotification({ message: '已复制到剪贴板', type: 'success' }),
      () => setNotification({ message: '复制失败', type: 'error' }),
    );
  };

  const startEdit = (key: ApiKeyItem) => {
    setEditingKeyId(key.keyId);
    setEditForm({
      name: key.name,
      permissions: key.permissions.length > 0 ? key.permissions : ['status'],
      rateLimit: key.rateLimit,
      expiresInDays: daysUntil(key.expiresAt),
      expiryChanged: false,
      enabled: key.enabled,
      billingEnabled: key.billingEnabled !== false,
      billingMode: key.billingMode || 'metered',
    });
  };

  const cancelEdit = () => {
    setEditingKeyId(null);
    setEditForm(null);
  };

  const updateEditPermission = (permission: string) => {
    setEditForm((prev) => prev ? { ...prev, permissions: normalizePermissionSelection(prev.permissions, permission) } : prev);
  };

  const saveEdit = async (keyId: string) => {
    if (!editForm) return;
    if (!editForm.name.trim()) {
      setNotification({ message: '名称不能为空', type: 'warning' });
      return;
    }

    setSavingEdit(true);
    try {
      await apiJson<never>(`/api/apikeys/${keyId}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: editForm.name.trim(),
          permissions: editForm.permissions,
          rateLimit: clampNumber(Number(editForm.rateLimit) || 60, 1, 1000),
          enabled: editForm.enabled,
          ...(editForm.expiryChanged ? { expiresInDays: editForm.expiresInDays === '' ? null : editForm.expiresInDays } : {}),
          billingEnabled: editForm.billingEnabled,
          billingMode: editForm.billingMode,
        }),
      });
      setNotification({ message: '已更新 API Key', type: 'success' });
      cancelEdit();
      fetchKeys();
    } catch (err) {
      setNotification({ message: err instanceof Error ? err.message : '更新失败', type: 'error' });
    } finally {
      setSavingEdit(false);
    }
  };

  const fetchBillingEvents = useCallback(async (key: ApiKeyItem) => {
    const request = ++eventsRequestRef.current;
    eventsKeyRef.current = key.keyId;
    setEventsKey(key);
    setBillingEvents([]);
    setEventsLoading(true);
    try {
      const data = await apiJson<never>(`/api/apikeys/${key.keyId}/billing/events?limit=50`);
      if (request !== eventsRequestRef.current) return;
      setBillingEvents(data.events || []);
    } catch (err) {
      if (request !== eventsRequestRef.current) return;
      setBillingEvents([]);
      setNotification({ message: err instanceof Error ? err.message : '获取计费流水失败', type: 'error' });
    } finally {
      if (request === eventsRequestRef.current) setEventsLoading(false);
    }
  }, [setNotification]);

  const adjustBalance = async () => {
    if (!eventsKey || adjustCredits === '') return;
    setAdjusting(true);
    try {
      await apiJson<never>(`/api/apikeys/${eventsKey.keyId}/billing/adjust`, {
        method: 'POST',
        body: JSON.stringify({ credits: Number(adjustCredits), reason: adjustReason.trim() || undefined }),
      });
      setNotification({ message: '余额已调整', type: 'success' });
      setAdjustCredits('');
      setAdjustReason('');
      await fetchKeys();
      if (eventsKeyRef.current === eventsKey.keyId) await fetchBillingEvents(eventsKey);
    } catch (err) {
      setNotification({ message: err instanceof Error ? err.message : '调整失败', type: 'error' });
    } finally {
      setAdjusting(false);
    }
  };

  const fetchLinuxDoCreditConfig = useCallback(async () => {
    try {
      const data = await apiJson<never>('/api/linuxdo-credit/config');
      setLinuxDoCreditConfig(data.config || null);
    } catch {
      setLinuxDoCreditConfig(null);
    }
  }, []);

  const fetchRechargeOrders = useCallback(async (keyId?: string) => {
    try {
      const query = keyId ? `?keyId=${encodeURIComponent(keyId)}&limit=10` : '?limit=10';
      const data = await apiJson<never>(`/api/linuxdo-credit/orders${query}`);
      setRechargeOrders(data.orders || []);
    } catch {
      setRechargeOrders([]);
    }
  }, []);

  const openRecharge = (key: ApiKeyItem) => {
    setRechargeKey(key);
    setRechargeMoney(10);
    setView('billing');
    void fetchLinuxDoCreditConfig();
    void fetchRechargeOrders(key.keyId);
  };

  const submitLinuxDoCreditForm = (formAction: string, formFields: Record<string, string>) => {
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = formAction;
    form.target = '_blank';
    form.style.display = 'none';
    Object.entries(formFields).forEach(([name, value]) => {
      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = name;
      input.value = value;
      form.appendChild(input);
    });
    document.body.appendChild(form);
    form.submit();
    document.body.removeChild(form);
  };

  const createLinuxDoRecharge = async () => {
    if (!rechargeKey || rechargeMoney === '') return;
    setRecharging(true);
    try {
      const data = await apiJson<never>('/api/linuxdo-credit/recharge', {
        method: 'POST',
        body: JSON.stringify({
          keyId: rechargeKey.keyId,
          money: Number(rechargeMoney),
          orderName: `API Key 充值 ${rechargeKey.name}`,
        }),
      });
      setPendingOutTradeNo(data.outTradeNo || null);
      setNotification({
        message: `已创建充值订单 ${data.outTradeNo}，即将跳转 LINUX DO Credit 完成支付`,
        type: 'success',
      });
      if (data.payUrl) {
        window.open(data.payUrl, '_blank', 'noopener,noreferrer');
      } else if (data.formAction && data.formFields) {
        submitLinuxDoCreditForm(data.formAction, data.formFields);
      }
      await fetchRechargeOrders(rechargeKey.keyId);
    } catch (err) {
      setNotification({ message: err instanceof Error ? err.message : '创建充值订单失败', type: 'error' });
    } finally {
      setRecharging(false);
    }
  };

  const pollPendingOrder = useCallback(async (outTradeNo: string) => {
    try {
      const data = await apiJson<never>(`/api/linuxdo-credit/orders/${encodeURIComponent(outTradeNo)}`);
      if (data.order?.status === 'paid') {
        setNotification({ message: `订单 ${outTradeNo} 已支付并入账`, type: 'success' });
        setPendingOutTradeNo(null);
        await fetchKeys();
        if (rechargeKey) await fetchRechargeOrders(rechargeKey.keyId);
        return true;
      }
    } catch {
      // ignore poll errors
    }
    return false;
  }, [fetchKeys, fetchRechargeOrders, rechargeKey, setNotification]);

  useEffect(() => {
    void fetchLinuxDoCreditConfig();
  }, [fetchLinuxDoCreditConfig]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const outTradeNo = params.get('out_trade_no');
    if (params.get('linuxdo_credit') === '1' && outTradeNo) {
      setView('billing');
      setPendingOutTradeNo(outTradeNo);
      void pollPendingOrder(outTradeNo);
    }
  }, [pollPendingOrder]);

  useEffect(() => {
    if (!pendingOutTradeNo) return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      if (cancelled) return;
      void pollPendingOrder(pendingOutTradeNo).then((done) => {
        if (done) window.clearInterval(timer);
      });
    }, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [pendingOutTradeNo, pollPendingOrder]);


  const renderPermissionPill = (permission: string) => {
    const detail = permissionMap.get(permission);
    return (
      <span key={permission} className="px-1.5 py-0.5 bg-amber-50 text-amber-700 rounded text-xs">
        {detail?.label || permission}
      </span>
    );
  };

  const renderPermissionButtons = (selected: string[], onToggle: (permission: string) => void) => (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
      {allPermissions.map((permission) => {
        const detail = permissionMap.get(permission);
        const active = selected.includes(permission);
        return (
          <motion.button
            key={permission}
            type="button"
            onClick={() => onToggle(permission)}
            className={`min-h-[72px] rounded-2xl border px-3 py-2 text-left transition ${
              active
                ? 'border-amber-300 bg-amber-50 text-amber-800'
                : 'border-slate-200 bg-white/80 text-slate-600 hover:bg-slate-50'
            }`}
            whileTap={{ scale: 0.98 }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold">{detail?.label || permission}</span>
              <span className="rounded bg-white/80 px-1.5 py-0.5 text-xs">{formatCredits(detail?.costCredits)}</span>
            </div>
            <div className="mt-1 line-clamp-2 text-xs leading-5 text-slate-500">{detail?.description || permission}</div>
          </motion.button>
        );
      })}
    </div>
  );

  return (
    <MotionConfig reducedMotion="user">
    <div className={cn(studioPageClassName, 'space-y-6')} style={{ fontFamily: studioPageFont }}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 sm:gap-3">
          <FaKey className="text-xl sm:text-2xl text-amber-600" />
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-slate-800">API Key 管理</h2>
            <p className="mt-1 text-xs text-slate-500">使用 X-API-Key 请求头调用已接入的 API 能力。</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <motion.button type="button"
            onClick={fetchKeys}
            disabled={loading}
            className="flex items-center gap-1 px-3 py-1.5 text-sm bg-slate-100 hover:bg-slate-200 rounded-2xl transition disabled:opacity-60"
            whileTap={{ scale: 0.95 }}
          >
            <FaSyncAlt className={loading ? 'animate-spin' : ''} />
            <span>刷新</span>
          </motion.button>
          {canWrite && (
            <motion.button type="button"
              onClick={() => { setShowCreate(!showCreate); setRevealedKey(null); }}
              className="flex items-center gap-1 px-3 py-1.5 text-sm bg-amber-500 text-white hover:bg-amber-600 rounded-2xl transition"
              whileTap={{ scale: 0.95 }}
            >
              <FaPlus />
              <span>创建</span>
            </motion.button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-slate-200">
        {[
          { key: 'keys' as ManagerView, label: '密钥' },
          { key: 'billing' as ManagerView, label: '计费' },
        ].map((item) => (
          <button type="button"
            key={item.key}
            onClick={() => setView(item.key)}
            className={`px-3 py-2 text-sm font-semibold border-b-2 transition ${
              view === item.key ? 'border-amber-500 text-amber-700' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          { label: 'Key 总数', value: keys.length },
          { label: '可用', value: stats.active },
          { label: '已吊销', value: stats.revoked },
          { label: '计费请求', value: stats.billableRequests },
          { label: '累计费用', value: formatCredits(stats.totalCharged) },
        ].map((item) => (
          <div key={item.label} className={cn(studioTileClassName, "p-3")}>
            <div className="text-xs text-slate-400">{item.label}</div>
            <div className="mt-1 text-lg font-bold text-slate-800">{item.value}</div>
          </div>
        ))}
      </div>

      <AnimatePresence>
        {revealedKey && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="p-4 bg-amber-50 border border-amber-300 rounded-2xl"
          >
            <div className="flex items-center gap-2 mb-2 text-amber-800 font-medium text-sm">
              <FaShieldAlt /> 新 API Key 已创建，请立即复制，此密钥不会再次显示
            </div>
            <div className="flex items-center gap-2">
              <code className="flex-1 min-w-0 bg-white px-3 py-2 rounded border text-xs sm:text-sm font-mono break-all select-all">
                {showKey ? revealedKey : '*'.repeat(40)}
              </code>
              <motion.button type="button" onClick={() => setShowKey(!showKey)} className="p-2 text-slate-500 hover:text-slate-700" whileTap={{ scale: 0.9 }}>
                {showKey ? <FaEyeSlash /> : <FaEye />}
              </motion.button>
              <motion.button type="button" onClick={() => copyToClipboard(revealedKey)} className="p-2 text-amber-600 hover:text-amber-800" whileTap={{ scale: 0.9 }}>
                <FaCopy />
              </motion.button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showCreate && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className={cn(studioSubPanelClassName, "space-y-4 border")}
          >
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <div className="lg:col-span-2">
                <label className="block text-sm font-medium text-slate-700 mb-1">名称</label>
                <input
                  value={newName}
                  onChange={(event) => setNewName(event.target.value)}
                  maxLength={50}
                  placeholder="例如：CI/CD 部署密钥"
                  className="w-full px-3 py-2 border border-slate-300 rounded-2xl text-sm focus:ring-2 focus:ring-amber-500 focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">限流（次/分钟）</label>
                <input
                  type="number"
                  value={newRate}
                  onChange={(event) => setNewRate(clampNumber(Number(event.target.value) || 60, 1, 1000))}
                  min={1}
                  max={1000}
                  className="w-full px-3 py-2 border border-slate-300 rounded-2xl text-sm focus:ring-2 focus:ring-amber-500 focus:border-amber-500"
                />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">权限与单次成本</label>
              {renderPermissionButtons(newPerms, (permission) => setNewPerms((prev) => normalizePermissionSelection(prev, permission)))}
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">有效期（天）</label>
                <input
                  type="number"
                  value={newExpDays}
                  onChange={(event) => setNewExpDays(event.target.value === '' ? '' : clampNumber(Number(event.target.value) || 1, 1, 365))}
                  min={1}
                  max={365}
                  placeholder="永不过期"
                  className="w-full px-3 py-2 border border-slate-300 rounded-2xl text-sm focus:ring-2 focus:ring-amber-500 focus:border-amber-500"
                />
              </div>
              {canManageAll && (
                <>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">计费模式</label>
                    <select
                      value={newBillingMode}
                      onChange={(event) => setNewBillingMode(event.target.value as BillingMode)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-2xl text-sm focus:ring-2 focus:ring-amber-500 focus:border-amber-500"
                    >
                      <option value="metered">后付计量</option>
                      <option value="prepaid">预付余额</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">初始余额（点）</label>
                    <input
                      type="number"
                      value={newBalanceCredits}
                      onChange={(event) => setNewBalanceCredits(event.target.value === '' ? '' : Math.max(Number(event.target.value) || 0, 0))}
                      min={0}
                      max={1000000}
                      disabled={newBillingMode !== 'prepaid'}
                      className="w-full px-3 py-2 border border-slate-300 rounded-2xl text-sm focus:ring-2 focus:ring-amber-500 focus:border-amber-500 disabled:bg-slate-100"
                    />
                  </div>
                </>
              )}
            </div>
            {canManageAll && (
              <label className="inline-flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={newBillingEnabled}
                  onChange={(event) => setNewBillingEnabled(event.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                />
                启用 API Key 计费
              </label>
            )}
            <motion.button type="button"
              onClick={handleCreate}
              disabled={creating || !newName.trim()}
              className={`flex items-center justify-center gap-2 w-full px-4 py-2.5 rounded-2xl font-semibold text-white transition ${
                creating || !newName.trim() ? 'bg-slate-300 cursor-not-allowed' : 'bg-amber-500 hover:bg-amber-600 shadow'
              }`}
              whileTap={{ scale: 0.98 }}
            >
              {creating ? <div className="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent" /> : <FaPlus />}
              <span>{creating ? '创建中...' : '创建 API Key'}</span>
            </motion.button>
          </motion.div>
        )}
      </AnimatePresence>

      {view === 'billing' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
            <div className={cn(studioTileClassName, "p-4 lg:col-span-2")}>
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
                <FaCoins className="text-amber-600" /> API 计费价格
              </div>
              <div className="mt-3 overflow-x-auto">
                <table className="min-w-full text-left text-sm">
                  <thead className="text-xs text-slate-400">
                    <tr>
                      <th className="py-2 pr-4">权限</th>
                      <th className="py-2 pr-4">单次成本</th>
                      <th className="py-2 pr-4">说明</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {billingRates.map((rate) => (
                      <tr key={rate.permission}>
                        <td className="py-2 pr-4 font-medium text-slate-800">{rate.label}</td>
                        <td className="py-2 pr-4 text-amber-700">{formatCredits(rate.costCredits)}</td>
                        <td className="py-2 pr-4 text-slate-500">{rate.description}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className={cn(studioTileClassName, "p-4")}>
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
                <FaReceipt className="text-emerald-600" /> 计费摘要
              </div>
              <div className="mt-3 space-y-2 text-sm text-slate-600">
                <div className="flex justify-between"><span>计费状态</span><span>2xx-3xx 成功响应</span></div>
                <div className="flex justify-between"><span>预付余额合计</span><span>{formatCredits(stats.prepaidBalance)}</span></div>
                <div className="flex justify-between"><span>累计扣费</span><span>{formatCredits(stats.totalCharged)}</span></div>
              </div>
            </div>

          {/* LINUX DO Credit 充值 */}
          <div className={cn(studioTileClassName, "p-4")}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
                <FaCreditCard className="text-slate-500" aria-hidden /> LINUX DO Credit 充值
              </div>
              {linuxDoCreditConfig?.enabled ? (
                <span className="rounded bg-emerald-100 px-2 py-0.5 text-xs text-emerald-700">已启用 · {linuxDoCreditConfig.protocol}</span>
              ) : (
                <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-500">未启用（配置 LINUXDO_CREDIT_*）</span>
              )}
            </div>
            <p className="mt-2 text-xs text-slate-500">
              使用 LINUX DO 积分向预付费 API Key 充值。汇率：1 积分 = {linuxDoCreditConfig?.creditRate ?? 1} 点本地余额。
            </p>
            {rechargeKey ? (
              <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-[1fr_140px_auto]">
                <div className="text-sm text-slate-700">
                  目标 Key：<span className="font-semibold">{rechargeKey.name}</span>
                  <span className="ml-2 font-mono text-xs text-slate-400">{rechargeKey.keyId}</span>
                  <span className="ml-2">余额 {formatCredits(rechargeKey.balanceCredits)}</span>
                </div>
                <input
                  type="number"
                  min={linuxDoCreditConfig?.minMoney || 0.01}
                  max={linuxDoCreditConfig?.maxMoney || 10000}
                  step="0.01"
                  value={rechargeMoney}
                  onChange={(event) => setRechargeMoney(event.target.value === '' ? '' : Number(event.target.value))}
                  placeholder="积分数量"
                  className="rounded-2xl border-2 border-slate-200 bg-white/80 px-4 py-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-slate-400 focus:bg-white focus:ring-2 focus:ring-slate-300"
                  disabled={!linuxDoCreditConfig?.enabled}
                />
                <button type="button"
                  onClick={createLinuxDoRecharge}
                  disabled={recharging || !linuxDoCreditConfig?.enabled || rechargeMoney === ''}
                  className="rounded-2xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-400"
                >
                  {recharging ? '创建中...' : '去支付'}
                </button>
              </div>
            ) : (
              <div className="mt-3 text-sm text-slate-500">请在下方预付费 Key 上点击「Credit 充值」选择目标。</div>
            )}
            {pendingOutTradeNo && (
              <div className="mt-3 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                等待支付回调 / 轮询中：{pendingOutTradeNo}
              </div>
            )}
            {rechargeOrders.length > 0 && (
              <div className="mt-4 overflow-x-auto">
                <table className="min-w-full text-left text-sm">
                  <thead className="text-xs text-slate-400">
                    <tr>
                      <th className="py-2 pr-4">时间</th>
                      <th className="py-2 pr-4">单号</th>
                      <th className="py-2 pr-4">积分</th>
                      <th className="py-2 pr-4">入账</th>
                      <th className="py-2 pr-4">状态</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rechargeOrders.map((order) => (
                      <tr key={order.outTradeNo}>
                        <td className="py-2 pr-4 text-slate-500">{formatDate(order.createdAt, true)}</td>
                        <td className="py-2 pr-4 font-mono text-xs text-slate-600">{order.outTradeNo}</td>
                        <td className="py-2 pr-4">{order.money.toFixed(2)}</td>
                        <td className="py-2 pr-4 text-amber-700">{formatCredits(order.credits)}</td>
                        <td className="py-2 pr-4">{order.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          </div>

          {eventsKey && (
            <div className={cn(studioTileClassName, "p-4")}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-slate-800">{eventsKey.name} 计费流水</div>
                  <div className="mt-1 font-mono text-xs text-slate-400">{eventsKey.keyId}</div>
                </div>
                <button type="button" onClick={() => { eventsRequestRef.current++; eventsKeyRef.current = null; setEventsKey(null); }} className="inline-flex items-center justify-center rounded p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
                  <FaTimes />
                </button>
              </div>
              {canManageAll && canWrite && (
                <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-[160px_1fr_auto]">
                  <input
                    type="number"
                    value={adjustCredits}
                    onChange={(event) => setAdjustCredits(event.target.value === '' ? '' : Number(event.target.value))}
                    placeholder="+100 或 -10"
                    className="px-3 py-2 border border-slate-300 rounded-2xl text-sm focus:ring-2 focus:ring-amber-500 focus:border-amber-500"
                  />
                  <input
                    value={adjustReason}
                    onChange={(event) => setAdjustReason(event.target.value)}
                    placeholder="调整原因"
                    className="px-3 py-2 border border-slate-300 rounded-2xl text-sm focus:ring-2 focus:ring-amber-500 focus:border-amber-500"
                  />
                  <button type="button"
                    onClick={adjustBalance}
                    disabled={adjusting || adjustCredits === ''}
                    className="rounded-2xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:bg-slate-300"
                  >
                    {adjusting ? '调整中...' : '调整余额'}
                  </button>
                </div>
              )}
              <div className="mt-4 overflow-x-auto">
                {eventsLoading ? (
                  <div className="py-8 text-center text-sm text-slate-400">加载计费流水...</div>
                ) : billingEvents.length === 0 ? (
                  <div className="py-8 text-center text-sm text-slate-400">暂无计费流水</div>
                ) : (
                  <table className="min-w-full text-left text-sm">
                    <thead className="text-xs text-slate-400">
                      <tr>
                        <th className="py-2 pr-4">时间</th>
                        <th className="py-2 pr-4">类型</th>
                        <th className="py-2 pr-4">权限</th>
                        <th className="py-2 pr-4">费用</th>
                        <th className="py-2 pr-4">余额变化</th>
                        <th className="py-2 pr-4">接口</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {billingEvents.map((event) => (
                        <tr key={`${event.createdAt}-${event.type}-${event.balanceDelta}`}>
                          <td className="py-2 pr-4 text-slate-500">{formatDate(event.createdAt, true)}</td>
                          <td className="py-2 pr-4 text-slate-800">{event.type}</td>
                          <td className="py-2 pr-4 text-slate-500">{permissionMap.get(event.permission)?.label || event.permission}</td>
                          <td className="py-2 pr-4 text-amber-700">{formatCredits(event.costCredits)}</td>
                          <td className="py-2 pr-4 text-slate-600">
                            {event.balanceDelta > 0 ? '+' : ''}{formatCredits(event.balanceDelta)}
                            {event.balanceAfter !== null && <span className="ml-1 text-slate-400">({formatCredits(event.balanceAfter)})</span>}
                          </td>
                          <td className="py-2 pr-4 font-mono text-xs text-slate-400">{event.method || '-'} {event.route || event.reason || '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative flex-1">
          <FaSearch className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-slate-400" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="搜索名称、Key ID、用户或权限"
            className="w-full rounded-2xl border border-slate-300 py-2 pl-9 pr-3 text-sm focus:border-amber-500 focus:ring-2 focus:ring-amber-500"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value as typeof statusFilter)}
            className="rounded-2xl border border-slate-300 px-3 py-2 text-sm focus:border-amber-500 focus:ring-2 focus:ring-amber-500"
          >
            <option value="all">全部状态</option>
            <option value="active">可用</option>
            <option value="revoked">已吊销</option>
            <option value="expired">已过期</option>
          </select>
          <select
            value={billingFilter}
            onChange={(event) => setBillingFilter(event.target.value as typeof billingFilter)}
            className="rounded-2xl border border-slate-300 px-3 py-2 text-sm focus:border-amber-500 focus:ring-2 focus:ring-amber-500"
          >
            <option value="all">全部计费</option>
            <option value="metered">后付计量</option>
            <option value="prepaid">预付余额</option>
          </select>
        </div>
      </div>

      {loading && keys.length === 0 ? (
        <StudioLoadingState text="加载 API Key..." minHeightClassName="min-h-[240px]" />
      ) : loadError ? (
        <StudioErrorState message={loadError} onRetry={() => { void fetchKeys(); }} />
      ) : filteredKeys.length === 0 ? (
        <StudioEmptyState
          message="没有匹配的 API Key，试试调整搜索或筛选条件。"
          action={<button type="button" onClick={() => setSearch('')} className="rounded-2xl bg-slate-100 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-200">清除搜索</button>}
        />
      ) : (
        <div className="space-y-3">
          {filteredKeys.map((key) => {
            const expired = isExpired(key);
            const penalty = activePenalty(key);
            const editing = editingKeyId === key.keyId && editForm;
            return (
              <motion.div
                key={key.keyId}
                layout
                className={`rounded-2xl border p-3 transition sm:p-4 ${
                  key.enabled && !expired ? 'bg-white/80 border-slate-200 backdrop-blur-xl' : 'bg-slate-50/80 border-slate-200 opacity-75'
                }`}
              >
                {editing ? (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                      <input
                        value={editForm.name}
                        onChange={(event) => setEditForm({ ...editForm, name: event.target.value })}
                        className="rounded-2xl border border-slate-300 px-3 py-2 text-sm focus:border-amber-500 focus:ring-2 focus:ring-amber-500 md:col-span-2"
                      />
                      <input
                        type="number"
                        value={editForm.rateLimit}
                        onChange={(event) => setEditForm({ ...editForm, rateLimit: clampNumber(Number(event.target.value) || 60, 1, 1000) })}
                        className="rounded-2xl border border-slate-300 px-3 py-2 text-sm focus:border-amber-500 focus:ring-2 focus:ring-amber-500"
                      />
                    </div>
                    {renderPermissionButtons(editForm.permissions, updateEditPermission)}
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
                      <input
                        type="number"
                        aria-label="重新设置有效期（天）；不修改则保留原到期时间"
                        title="修改后从保存时起计算有效期；清空后永不过期"
                        value={editForm.expiresInDays}
                        onChange={(event) => setEditForm({
                          ...editForm,
                          expiresInDays: event.target.value === '' ? '' : clampNumber(Number(event.target.value) || 1, 1, 365),
                          expiryChanged: true,
                        })}
                        placeholder="永不过期"
                        className="rounded-2xl border border-slate-300 px-3 py-2 text-sm focus:border-amber-500 focus:ring-2 focus:ring-amber-500"
                      />
                      <select
                        value={editForm.enabled ? 'enabled' : 'disabled'}
                        onChange={(event) => setEditForm({ ...editForm, enabled: event.target.value === 'enabled' })}
                        className="rounded-2xl border border-slate-300 px-3 py-2 text-sm focus:border-amber-500 focus:ring-2 focus:ring-amber-500"
                      >
                        <option value="enabled">启用</option>
                        <option value="disabled">吊销</option>
                      </select>
                      {canManageAll && (
                        <>
                          <select
                            value={editForm.billingMode}
                            onChange={(event) => setEditForm({ ...editForm, billingMode: event.target.value as BillingMode })}
                            className="rounded-2xl border border-slate-300 px-3 py-2 text-sm focus:border-amber-500 focus:ring-2 focus:ring-amber-500"
                          >
                            <option value="metered">后付计量</option>
                            <option value="prepaid">预付余额</option>
                          </select>
                          <label className="flex items-center gap-2 rounded-2xl border border-slate-300 px-3 py-2 text-sm text-slate-700">
                            <input
                              type="checkbox"
                              checked={editForm.billingEnabled}
                              onChange={(event) => setEditForm({ ...editForm, billingEnabled: event.target.checked })}
                              className="h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                            />
                            计费
                          </label>
                        </>
                      )}
                    </div>
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={cancelEdit} className="rounded-2xl border border-slate-300 px-3 py-2 text-sm text-slate-600 hover:bg-slate-50">取消</button>
                      <button type="button"
                        onClick={() => saveEdit(key.keyId)}
                        disabled={savingEdit}
                        className="rounded-2xl bg-amber-600 px-3 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:bg-slate-300"
                      >
                        {savingEdit ? '保存中...' : '保存'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-2 sm:gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-slate-800">{key.name}</span>
                        <code className="max-w-[160px] truncate rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600 sm:max-w-none">{key.keyId}</code>
                        <span className={`rounded px-1.5 py-0.5 text-xs ${key.enabled && !expired ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'}`}>
                          {expired ? '已过期' : key.enabled ? '启用' : '已吊销'}
                        </span>
                        {/* RC-19：处罚态（降速/暂停）必须可见，否则用户只会看到“我的 Key 变慢了/不通了” */}
                        {penalty ? (
                          <span
                            className={`rounded px-1.5 py-0.5 text-xs ${penalty === 'suspended' ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-700'}`}
                            title={key.penaltyReason || undefined}
                          >
                            {penaltyLabel(penalty)}
                            {key.penaltyUntil ? `至 ${formatDate(key.penaltyUntil)}` : penalty === 'suspended' ? '（永久）' : ''}
                          </span>
                        ) : null}
                        <span className={`rounded px-1.5 py-0.5 text-xs ${(key.billingEnabled ?? true) ? 'bg-sky-100 text-sky-700' : 'bg-slate-100 text-slate-500'}`}>
                          {(key.billingMode || 'metered') === 'prepaid' ? '预付余额' : '后付计量'}
                        </span>
                      </div>
                      <div className="mb-2 flex flex-wrap gap-1">
                        {key.permissions.map(renderPermissionPill)}
                      </div>
                      <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-slate-400 sm:flex sm:flex-wrap">
                        <span>限流: {penalty === 'throttled' ? `${key.effectiveRateLimit || Math.max(1, Math.floor(key.rateLimit * 0.1))}（降速，原 ${key.rateLimit}）` : key.rateLimit}/min</span>
                        <span>调用: {key.usageCount} 次</span>
                        <span>计费请求: {key.totalBillableRequests || 0}</span>
                        <span>累计费用: {formatCredits(key.totalChargedCredits)}</span>
                        {(key.billingMode || 'metered') === 'prepaid' && <span>余额: {formatCredits(key.balanceCredits)}</span>}
                        {key.expiresAt && <span className="flex items-center gap-1"><FaClock /> {formatDate(key.expiresAt)}</span>}
                        {key.lastUsedAt && <span className="col-span-2 sm:col-span-1">最后使用: {formatDate(key.lastUsedAt, true)}</span>}
                        {key.lastBillingAt && <span className="col-span-2 sm:col-span-1">最后计费: {formatDate(key.lastBillingAt, true)}</span>}
                        {key.lastUsedIp && <span>IP: {key.lastUsedIp}</span>}
                        <span>创建: {formatDate(key.createdAt)}</span>
                        <span className="truncate">用户: {key.userId}</span>
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                      {canWrite && (
                        <motion.button type="button" onClick={() => startEdit(key)} title="编辑" className="rounded p-2 text-sky-600 transition hover:bg-sky-50 sm:p-1.5" whileTap={{ scale: 0.9 }}>
                          <FaEdit />
                        </motion.button>
                      )}
                      {canWrite && (key.billingMode || 'metered') === 'prepaid' && (
                        <motion.button type="button" onClick={() => openRecharge(key)} title="LINUX DO Credit 充值" className="rounded-full p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 sm:p-1.5" whileTap={{ scale: 0.9 }}>
                          <FaCreditCard />
                        </motion.button>
                      )}
                      <motion.button type="button" onClick={() => { setView('billing'); fetchBillingEvents(key); }} title="计费流水" className="rounded p-2 text-emerald-600 transition hover:bg-emerald-50 sm:p-1.5" whileTap={{ scale: 0.9 }}>
                        <FaReceipt />
                      </motion.button>
                      {canWrite && (key.enabled ? (
                        <motion.button type="button" onClick={() => handleRevoke(key)} title="吊销" className="rounded p-2 text-amber-600 transition hover:bg-amber-50 sm:p-1.5" whileTap={{ scale: 0.9 }}>
                          <FaBan />
                        </motion.button>
                      ) : (
                        <motion.button type="button" onClick={() => handleEnable(key.keyId)} title="启用" className="rounded p-2 text-emerald-600 transition hover:bg-emerald-50 sm:p-1.5" whileTap={{ scale: 0.9 }}>
                          <FaCheck />
                        </motion.button>
                      ))}
                      {canWrite && (
                        <motion.button type="button" onClick={() => handleDelete(key)} title="永久删除" className="rounded p-2 text-rose-500 transition hover:bg-rose-50 sm:p-1.5" whileTap={{ scale: 0.9 }}>
                          <FaTrash />
                        </motion.button>
                      )}
                    </div>
                  </div>
                )}
              </motion.div>
            );
          })}
        </div>
      )}
    </div>
    </MotionConfig>
  );
};

export default ApiKeyManager;

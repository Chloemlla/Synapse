import React, { useEffect, useMemo, useState, useDeferredValue, useCallback, useRef, useId } from 'react';
import ReactDOM from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { getApiBaseUrl } from '../../api/api';
import { FaChartBar, FaSync, FaSearch, FaRedo, FaTrash, FaEye, FaTimes, FaPlus, FaClipboard, FaCopy, FaListAlt, FaClock } from 'react-icons/fa';
import { useNotification } from '../shared/Notification';
import { useConfirm } from '../confirm/ConfirmDialogProvider';
import { useAuth } from '../../hooks/useAuth';
import { isSuperAdmin } from '../../utils/rbac';
import { PrismLight as SyntaxHighlighter } from 'react-syntax-highlighter';
import { vscDarkPlus } from 'react-syntax-highlighter/dist/esm/styles/prism';
import jsonLang from 'react-syntax-highlighter/dist/esm/languages/prism/json';
import jsLang from 'react-syntax-highlighter/dist/esm/languages/prism/javascript';
import { handleSourceClick, handleSourceModalClose } from '../env-manager/EnvManager';
import {
    InfoMetricCard,
    InfoPanel,
    InfoSectionTitle,
    studioDangerButtonClassName,
    studioFieldClassName,
    studioSecondaryButtonClassName,
    studioSurfaceClassName,
} from '../studioTheme';
import { StudioErrorState, StudioPager } from '../studioFeedback';
import { secureFetch } from '@/api/secureFetch';

SyntaxHighlighter.registerLanguage('json', jsonLang);
SyntaxHighlighter.registerLanguage('javascript', jsLang);

interface Item {
    _id: string;
    userId: string;
    action: string;
    timestamp: string;
    hash?: string;
    details?: any;
}

function localDateTime(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

type SortOrder = 'asc' | 'desc';

const PAGE_SIZE_CHOICES = [10, 20, 50, 100];

const readPageFromParams = (params: URLSearchParams): number => {
    const value = Number(params.get('page'));
    return Number.isFinite(value) && value >= 1 ? Math.floor(value) : 1;
};

const readLimitFromParams = (params: URLSearchParams): number => {
    const value = Number(params.get('limit'));
    return PAGE_SIZE_CHOICES.includes(value) ? value : 20;
};

const jsonPretty = (obj: any) => {
    try { return JSON.stringify(obj, null, 2); } catch { return String(obj); }
};

// Memoized desktop row
const DataRow = React.memo(({ item, checked, onToggle, onView, onDelete, openDetail, canWrite }: {
    item: Item; checked: boolean; onToggle: (id: string) => void; onView: (it: Item) => void; onDelete: (id: string) => void; openDetail: (item: Item) => void; canWrite: boolean;
}) => {
    const { setNotification } = useNotification();
    const prefersReducedMotion = useReducedMotion();
    const hoverScale = React.useCallback((scale: number, enabled: boolean = true) => (
        enabled && !prefersReducedMotion ? { scale } : undefined
    ), [prefersReducedMotion]);
    const tapScale = React.useCallback((scale: number, enabled: boolean = true) => (
        enabled && !prefersReducedMotion ? { scale } : undefined
    ), [prefersReducedMotion]);
    return (
        <tr className="border-t border-slate-100 text-slate-600 transition-colors duration-150 hover:bg-slate-50/70">
            <td className="p-3"><input type="checkbox" checked={checked} onChange={() => onToggle(item._id)} /></td>
            <td className="p-3 whitespace-nowrap">{new Date(item.timestamp).toLocaleString('zh-CN')}</td>
            <td className="p-3 break-words whitespace-normal" title={item.userId}>{item.userId}</td>
            <td className="p-3">
                <div className="flex items-center gap-2">
                    <span className="break-all font-mono flex-1" title={item._id}>{item._id}</span>
                    <motion.button type="button"
                        className="inline-flex h-6 w-6 items-center justify-center rounded-2xl border border-slate-200 bg-white/80 text-slate-600 transition-colors hover:border-slate-300 hover:text-slate-900 touch-manipulation"
                        title="复制ID"
                        onClick={async (e) => {
                            e.stopPropagation();
                            try {
                                await navigator.clipboard.writeText(item._id);
                                setNotification({ type: 'success', message: 'ID 已复制' });
                            } catch (err: any) {
                                setNotification({ type: 'error', message: err?.message || '复制失败' });
                            }
                        }}
                        whileHover={hoverScale(1.05)}
                        whileTap={tapScale(0.95)}
                    >
                        <FaCopy className="w-3 h-3" />
                    </motion.button>
                </div>
            </td>
            <td className="p-3 break-words whitespace-normal" title={item.action}>{item.action}</td>
            <td className="p-3">
                <div className="flex flex-wrap gap-2">
                    <motion.button type="button" className={studioSecondaryButtonClassName} onClick={() => openDetail(item)} whileHover={hoverScale(1.02)} whileTap={tapScale(0.98)}>
                        <FaEye className="w-3.5 h-3.5" /> 查看
                    </motion.button>
                    {canWrite && (
                    <motion.button type="button" className={studioDangerButtonClassName} onClick={() => onDelete(item._id)} whileHover={hoverScale(1.02)} whileTap={tapScale(0.98)}>
                        删除
                    </motion.button>
                    )}
                </div>
            </td>
        </tr>
    );
});

// Memoized mobile card
const DataCard = React.memo(({ item, checked, onToggle, onView, onDelete, openDetail, canWrite }: {
    item: Item; checked: boolean; onToggle: (id: string) => void; onView: (it: Item) => void; onDelete: (id: string) => void; openDetail: (item: Item) => void; canWrite: boolean;
}) => {
    const { setNotification } = useNotification();
    const prefersReducedMotion = useReducedMotion();
    const hoverScale = React.useCallback((scale: number, enabled: boolean = true) => (
        enabled && !prefersReducedMotion ? { scale } : undefined
    ), [prefersReducedMotion]);
    const tapScale = React.useCallback((scale: number, enabled: boolean = true) => (
        enabled && !prefersReducedMotion ? { scale } : undefined
    ), [prefersReducedMotion]);
    return (
        <div className="p-4 text-slate-600">
            <div className="flex items-start gap-3">
                <input type="checkbox" className="mt-1 flex-shrink-0" checked={checked} onChange={() => onToggle(item._id)} />
                <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                        <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-600" title={item.action}>动作</span>
                        <span className="inline-block max-w-full break-words whitespace-normal rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-600" title={item.action}>{item.action}</span>
                    </div>
                    <div className="text-xs text-slate-500 mt-1">{new Date(item.timestamp).toLocaleString('zh-CN')}</div>
                    <div className="text-xs text-slate-600 mt-1 break-words whitespace-normal" title={item.userId}>用户：{item.userId || '-'}</div>
                    <div className="text-[10px] text-slate-600 mt-1 font-mono flex items-center gap-1" title={item._id}>
                        <span className="text-slate-500 flex-shrink-0">ID：</span>
                        <span className="break-all flex-1">{item._id}</span>
                        <motion.button type="button"
                            className="inline-flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-2xl border border-slate-200 bg-white/80 text-slate-600 transition-colors hover:border-slate-300 hover:text-slate-900 touch-manipulation"
                            onClick={async (e) => {
                                e.stopPropagation();
                                try {
                                    await navigator.clipboard.writeText(item._id);
                                    setNotification({ type: 'success', message: 'ID 已复制' });
                                } catch (err: any) {
                                    setNotification({ type: 'error', message: err?.message || '复制失败' });
                                }
                            }}
                            title="复制ID"
                            whileHover={hoverScale(1.05)}
                            whileTap={tapScale(0.95)}
                        >
                            <FaCopy className="w-3 h-3" />
                        </motion.button>
                    </div>
                </div>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
                <motion.button type="button" className={studioSecondaryButtonClassName} onClick={() => openDetail(item)} whileHover={hoverScale(1.02)} whileTap={tapScale(0.98)}>
                    <FaEye className="w-3.5 h-3.5" /> 查看
                </motion.button>
                {canWrite && (
                <motion.button type="button" className={studioDangerButtonClassName} onClick={() => onDelete(item._id)} whileHover={hoverScale(1.02)} whileTap={tapScale(0.98)}>
                    删除
                </motion.button>
                )}
            </div>
        </div>
    );
});

const DataCollectionManager: React.FC = () => {
    const copyHideTimers = useRef(new Map<HTMLButtonElement, number>());
    const showCopyButton = (button: HTMLButtonElement) => {
        window.clearTimeout(copyHideTimers.current.get(button));
        copyHideTimers.current.delete(button);
        button.style.opacity = '1';
    };
    const scheduleHideCopyButton = (button: HTMLButtonElement) => {
        window.clearTimeout(copyHideTimers.current.get(button));
        const timer = window.setTimeout(() => {
            copyHideTimers.current.delete(button);
            button.style.opacity = '0';
        }, 2000);
        copyHideTimers.current.set(button, timer);
    };
    useEffect(() => () => {
        copyHideTimers.current.forEach(timer => window.clearTimeout(timer));
        copyHideTimers.current.clear();
    }, []);
    const [searchParams, setSearchParams] = useSearchParams();
    const [page, setPage] = useState(() => readPageFromParams(searchParams));
    const [limit, setLimit] = useState(() => readLimitFromParams(searchParams));
    const [sort, setSort] = useState<SortOrder>(() => (searchParams.get('sort') === 'asc' ? 'asc' : 'desc'));
    const [userId, setUserId] = useState(() => searchParams.get('userId') ?? '');
    const [action, setAction] = useState(() => searchParams.get('action') ?? '');
    const [start, setStart] = useState(() => searchParams.get('start') ?? '');
    const [end, setEnd] = useState(() => searchParams.get('end') ?? '');
    const [loading, setLoading] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [items, setItems] = useState<Item[]>([]);
    const [total, setTotal] = useState(0);
    const [stats, setStats] = useState<any>(null);
    // 概览读取失败必须显式报错，不能用“全部记录 0 / -”冒充真实数据（FD-056）。
    const [statsError, setStatsError] = useState<string | null>(null);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [viewItem, setViewItem] = useState<Item | null>(null);
    const [batchLoading, setBatchLoading] = useState(false);
    const [batchView, setBatchView] = useState<null | { ids: string[]; items: any[] }>(null);
    // Create modal state
    const [creating, setCreating] = useState(false);
    const [newUserId, setNewUserId] = useState('');
    const [newAction, setNewAction] = useState('');
    const [newTsLocal, setNewTsLocal] = useState(''); // datetime-local string
    const [newDetailsRaw, setNewDetailsRaw] = useState(''); // string or JSON text
    const base = getApiBaseUrl();
    const { setNotification } = useNotification();
    const confirm = useConfirm();
    const { user } = useAuth();
    const canWrite = isSuperAdmin(user?.role);
    const createFormId = useId();
    const prefersReducedMotion = useReducedMotion();
    const hoverScale = React.useCallback((scale: number, enabled: boolean = true) => (
        enabled && !prefersReducedMotion ? { scale } : undefined
    ), [prefersReducedMotion]);
    const tapScale = React.useCallback((scale: number, enabled: boolean = true) => (
        enabled && !prefersReducedMotion ? { scale } : undefined
    ), [prefersReducedMotion]);

    // Abort controllers
    const listAbortRef = useRef<AbortController | null>(null);
    const statsAbortRef = useRef<AbortController | null>(null);

    const buildHeaders = (): HeadersInit => {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        return headers;
    };

    const handleCreate = async () => {
        try {
            const payload: any = {
                userId: newUserId.trim(),
                action: newAction.trim(),
                timestamp: newTsLocal ? new Date(newTsLocal).toISOString() : new Date().toISOString(),
            };
            if (!payload.userId || !payload.action) {
                setNotification({ type: 'error', message: '请填写 userId 与 action' });
                return;
            }
            // parse details if JSON, otherwise keep string
            if (newDetailsRaw.trim()) {
                try {
                    payload.details = JSON.parse(newDetailsRaw);
                } catch {
                    payload.details = newDetailsRaw;
                }
            } else {
                payload.details = {};
            }
            const res = await secureFetch(`${base}/api/data-collection/admin`, {
                method: 'POST',
                headers: buildHeaders(),
                credentials: 'include',
                body: JSON.stringify(payload),
            });
            if (res.status === 401) {
                setNotification({ type: 'error', message: '未授权或登录已过期，请重新登录' });
                return;
            }
            const data = await res.json();
            if (!res.ok || data.success === false) throw new Error(data.message || '创建失败');
            setCreating(false);
            setNewUserId(''); setNewAction(''); setNewTsLocal(''); setNewDetailsRaw('');
            setPage(1);
            await fetchList();
            setNotification({ type: 'success', message: '创建成功' });
        } catch (e: any) {
            setNotification({ type: 'error', message: e?.message || '创建失败' });
        }
    };

    const fetchList = useCallback(async () => {
        setLoading(true);
        // cancel previous
        if (listAbortRef.current) listAbortRef.current.abort();
        const aborter = new AbortController();
        listAbortRef.current = aborter;
        try {
            setLoadError(null);
            const params = new URLSearchParams();
            params.set('page', String(page));
            params.set('limit', String(limit));
            params.set('sort', sort);
            if (userId) params.set('userId', userId.trim());
            if (action) params.set('action', action.trim());
            if (start) params.set('start', new Date(start).toISOString());
            if (end) params.set('end', new Date(end).toISOString());
            const res = await secureFetch(`${base}/api/data-collection/admin?${params.toString()}`, {
                headers: buildHeaders(),
                credentials: 'include',
                signal: aborter.signal,
            });
            if (res.status === 401) {
                setNotification({ type: 'error', message: '未授权或登录已过期，请重新登录' });
                return;
            }
            const data = await res.json();
            if (!res.ok || data.success === false) throw new Error(data.message || '加载失败');
            setItems(data.items || []);
            setTotal(data.total || 0);
        } catch (e: any) {
            if (e?.name !== 'AbortError') {
                console.error('[DataCollectionManager] list error', e);
                setLoadError(e?.message || '获取数据收集记录失败，请稍后重试');
            }
        } finally {
            setLoading(false);
        }
    }, [base, page, limit, sort, userId, action, start, end, setNotification]);

    const fetchStats = useCallback(async () => {
        if (statsAbortRef.current) statsAbortRef.current.abort();
        const aborter = new AbortController();
        statsAbortRef.current = aborter;
        try {
            setStatsError(null);
            const res = await secureFetch(`${base}/api/data-collection/admin/stats`, {
                headers: buildHeaders(),
                credentials: 'include',
                signal: aborter.signal,
            });
            if (res.status === 401) {
                setNotification({ type: 'error', message: '未授权或登录已过期，请重新登录' });
                setStatsError('未授权或登录已过期，请重新登录后重试。');
                return;
            }
            const data = await res.json();
            if (!res.ok || data.success === false) throw new Error(data.message || '数据概览加载失败');
            setStats(data.data);
        } catch (e: any) {
            if (e?.name !== 'AbortError') {
                console.error('[DataCollectionManager] stats error', e);
                setStatsError(e?.message || '数据概览加载失败，请稍后重试');
            }
        }
    }, [base, setNotification]);

    useEffect(() => {
        fetchList();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [page, limit, sort, userId, action, start, end]);

    useEffect(() => {
        fetchStats();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // 筛选/页码写入 URL，刷新或分享链接后不丢（F4-18）。
    useEffect(() => {
        const params = new URLSearchParams();
        if (userId) params.set('userId', userId);
        if (action) params.set('action', action);
        if (start) params.set('start', start);
        if (end) params.set('end', end);
        if (sort !== 'desc') params.set('sort', sort);
        if (limit !== 20) params.set('limit', String(limit));
        if (page > 1) params.set('page', String(page));
        setSearchParams(params, { replace: true });
    }, [action, end, limit, page, setSearchParams, sort, start, userId]);

    useEffect(() => {
        return () => {
            if (listAbortRef.current) listAbortRef.current.abort();
            if (statsAbortRef.current) statsAbortRef.current.abort();
        };
    }, []);

    const allChecked = items.length > 0 && items.every(i => selected.has(i._id));
    const toggleAll = () => {
        if (allChecked) setSelected(new Set());
        else setSelected(new Set(items.map(i => i._id)));
    };

    const toggleOne = useCallback((id: string) => {
        setSelected(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
        });
    }, []);

    const deferredItems = useDeferredValue(items);

    const deleteOne = useCallback(async (id: string) => {
        const ok = await confirm({
            title: '删除该条采集记录？',
            description: '该条行为数据会被永久删除，不可恢复。',
            tone: 'danger',
            confirmLabel: '删除',
        });
        if (!ok) return;
        try {
            const res = await secureFetch(`${base}/api/data-collection/admin/${id}`, {
                method: 'DELETE',
                headers: buildHeaders(),
                credentials: 'include',
            });
            if (res.status === 401) {
                setNotification({ type: 'error', message: '未授权或登录已过期，请重新登录' });
                return;
            }
            const data = await res.json();
            if (!res.ok || data.success === false) throw new Error(data.message || '删除失败');
            await fetchList();
            setSelected(prev => { const s = new Set(prev); s.delete(id); return s; });
            setNotification({ type: 'success', message: '记录已删除' });
        } catch (e) {
            setNotification({ type: 'error', message: '删除失败' });
        }
    }, [base, confirm, fetchList, setNotification]);

    const deleteBatch = async () => {
        const ids = Array.from(selected);
        if (ids.length === 0) {
            setNotification({ type: 'warning', message: '请先选择要删除的记录' });
            return;
        }
        const ok = await confirm({
            title: `删除选中的 ${ids.length} 条记录？`,
            description: '选中的行为数据会被永久删除，不可恢复。',
            tone: 'danger',
            confirmLabel: '批量删除',
        });
        if (!ok) return;
        try {
            const res = await secureFetch(`${base}/api/data-collection/admin/delete-batch`, {
                method: 'POST',
                headers: buildHeaders(),
                credentials: 'include',
                body: JSON.stringify({ ids }),
            });
            if (res.status === 401) {
                setNotification({ type: 'error', message: '未授权或登录已过期，请重新登录' });
                return;
            }
            const data = await res.json();
            if (!res.ok || data.success === false) throw new Error(data.message || '批量删除失败');
            await fetchList();
            setSelected(new Set());
            setNotification({ type: 'success', message: `已删除 ${ids.length} 条记录` });
        } catch (e) {
            setNotification({ type: 'error', message: '批量删除失败' });
        }
    };

    // 选择与聚合辅助
    const requireSelection = (): string[] | null => {
        const ids = Array.from(selected);
        if (!ids.length) {
            setNotification({ type: 'warning', message: '请先选择要操作的记录' });
            return null;
        }
        return ids;
    };

    const copySelectedIds = async () => {
        const ids = requireSelection();
        if (!ids) return;
        try {
            await navigator.clipboard.writeText(ids.join('\n'));
            setNotification({ type: 'success', message: `已复制 ${ids.length} 个ID` });
        } catch (e: any) {
            setNotification({ type: 'error', message: e?.message || '复制失败' });
        }
    };

    const fetchDetailsByIds = async (ids: string[]) => {
        const results: any[] = [];
        for (const id of ids) {
            try {
                const res = await secureFetch(`${base}/api/data-collection/admin/${id}`, { headers: buildHeaders(), credentials: 'include' });
                const data = await res.json();
                if (res.ok && data?.success !== false && data?.data) results.push(data.data);
                else results.push({ _id: id, error: data?.message || 'not_ok' });
            } catch (e: any) {
                results.push({ _id: id, error: e?.message || 'fetch_error' });
            }
        }
        return results;
    };

    const viewSelectedLogs = async () => {
        const ids = requireSelection();
        if (!ids) return;
        setBatchLoading(true);
        try {
            const details = await fetchDetailsByIds(ids);
            setBatchView({ ids, items: details });
        } catch (e: any) {
            setNotification({ type: 'error', message: e?.message || '加载日志失败' });
        } finally {
            setBatchLoading(false);
        }
    };

    const copySelectedLogs = async () => {
        const ids = requireSelection();
        if (!ids) return;
        setBatchLoading(true);
        try {
            const details = await fetchDetailsByIds(ids);
            const text = JSON.stringify({ ids, items: details }, null, 2);
            await navigator.clipboard.writeText(text);
            setNotification({ type: 'success', message: `已复制 ${ids.length} 条日志 JSON` });
        } catch (e: any) {
            setNotification({ type: 'error', message: e?.message || '复制失败' });
        } finally {
            setBatchLoading(false);
        }
    };

    const onView = useCallback((it: Item) => setViewItem(it), []);

    // 使用 handleSourceClick 的包装函数
    const openDetail = useCallback((item: Item) => {
        handleSourceClick(
            'data-collection-detail',
            (source: string) => setViewItem(source === 'data-collection-detail' ? item : null),
            (show: boolean) => setViewItem(show ? item : null),
            {
                storageKey: 'dataCollectionScrollPosition',
                getStorageValue: () => JSON.stringify({
                    scrollY: window.scrollY,
                    timestamp: Date.now(),
                    itemId: item._id
                }),
                onBeforeOpen: () => { console.log('即将打开数据收集详情弹窗'); },
                onAfterOpen: () => { console.log('数据收集详情弹窗已打开'); }
            }
        );
    }, []);

    const openCreate = useCallback(() => {
        handleSourceClick(
            'data-collection-create',
            (source: string) => {
                if (source === 'data-collection-create') {
                    setCreating(true);
                    setNewUserId('');
                    setNewAction('');
                    setNewTsLocal(localDateTime(new Date()));
                    setNewDetailsRaw('');
                }
            },
            (show: boolean) => {
                if (show) {
                    setCreating(true);
                    setNewUserId('');
                    setNewAction('');
                    setNewTsLocal(localDateTime(new Date()));
                    setNewDetailsRaw('');
                } else {
                    setCreating(false);
                }
            },
            {
                storageKey: 'dataCollectionCreateScrollPosition',
                getStorageValue: () => JSON.stringify({
                    scrollY: window.scrollY,
                    timestamp: Date.now(),
                    action: 'create'
                }),
                onBeforeOpen: () => { console.log('即将打开数据收集创建弹窗'); },
                onAfterOpen: () => { console.log('数据收集创建弹窗已打开'); }
            }
        );
    }, []);

    const openBatchView = useCallback(async () => {
        const ids = requireSelection();
        if (!ids) return;
        setBatchLoading(true);
        try {
            const details = await fetchDetailsByIds(ids);
            const batchData = { ids, items: details };
            handleSourceClick(
                'data-collection-batch',
                (source: string) => setBatchView(source === 'data-collection-batch' ? batchData : null),
                (show: boolean) => setBatchView(show ? batchData : null),
                {
                    storageKey: 'dataCollectionBatchScrollPosition',
                    getStorageValue: () => JSON.stringify({
                        scrollY: window.scrollY,
                        timestamp: Date.now(),
                        batchIds: ids
                    }),
                    onBeforeOpen: () => { console.log('即将打开数据收集批量查看弹窗'); },
                    onAfterOpen: () => { console.log('数据收集批量查看弹窗已打开'); }
                }
            );
        } catch (e: any) {
            setNotification({ type: 'error', message: e?.message || '加载日志失败' });
        } finally {
            setBatchLoading(false);
        }
    }, [requireSelection, fetchDetailsByIds, setNotification]);

    // 关闭弹窗的包装函数
    const closeDetailModal = useCallback(() => {
        handleSourceModalClose(
            (show: boolean) => setViewItem(show ? viewItem : null),
            {
                storageKey: 'dataCollectionScrollPosition',
                getRestoreValue: () => {
                    const saved = sessionStorage.getItem('dataCollectionScrollPosition');
                    if (saved) {
                        try {
                            const data = JSON.parse(saved);
                            if (Date.now() - data.timestamp < 5000) {
                                return data.scrollY;
                            }
                        } catch (e) {
                            const scrollY = parseInt(saved, 10);
                            if (!isNaN(scrollY)) return scrollY;
                        }
                    }
                    return 0;
                },
                onBeforeClose: () => { console.log('即将关闭数据收集详情弹窗'); },
                onAfterClose: () => { console.log('数据收集详情弹窗已关闭'); }
            }
        );
    }, [viewItem]);

    const closeCreateModal = useCallback(() => {
        handleSourceModalClose(
            (show: boolean) => {
                if (!show) {
                    setCreating(false);
                }
            },
            {
                storageKey: 'dataCollectionCreateScrollPosition',
                getRestoreValue: () => {
                    const saved = sessionStorage.getItem('dataCollectionCreateScrollPosition');
                    if (saved) {
                        try {
                            const data = JSON.parse(saved);
                            if (Date.now() - data.timestamp < 5000) {
                                return data.scrollY;
                            }
                        } catch (e) {
                            const scrollY = parseInt(saved, 10);
                            if (!isNaN(scrollY)) return scrollY;
                        }
                    }
                    return 0;
                },
                onBeforeClose: () => { console.log('即将关闭数据收集创建弹窗'); },
                onAfterClose: () => { console.log('数据收集创建弹窗已关闭'); }
            }
        );
    }, []);

    const closeBatchModal = useCallback(() => {
        handleSourceModalClose(
            (show: boolean) => setBatchView(show ? batchView : null),
            {
                storageKey: 'dataCollectionBatchScrollPosition',
                getRestoreValue: () => {
                    const saved = sessionStorage.getItem('dataCollectionBatchScrollPosition');
                    if (saved) {
                        try {
                            const data = JSON.parse(saved);
                            if (Date.now() - data.timestamp < 5000) {
                                return data.scrollY;
                            }
                        } catch (e) {
                            const scrollY = parseInt(saved, 10);
                            if (!isNaN(scrollY)) return scrollY;
                        }
                    }
                    return 0;
                },
                onBeforeClose: () => { console.log('即将关闭数据收集批量查看弹窗'); },
                onAfterClose: () => { console.log('数据收集批量查看弹窗已关闭'); }
            }
        );
    }, [batchView]);

    // 弹窗支持 Escape 关闭（F4-19）。
    useEffect(() => {
        if (!viewItem && !creating && !batchView) return undefined;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            if (creating) closeCreateModal();
            else if (batchView) closeBatchModal();
            else if (viewItem) closeDetailModal();
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [batchView, closeBatchModal, closeCreateModal, closeDetailModal, creating, viewItem]);

    return (
        <div className="mx-auto max-w-7xl space-y-6 px-4">
            <InfoPanel>
                <InfoSectionTitle
                    eyebrow="Data Collection"
                    title="数据收集管理"
                    description="统一查看数据收集记录、统计动作分布，并支持创建、批量查看、复制与删除。"
                    icon={FaChartBar}
                    action={
                        <div className="flex flex-wrap gap-2">
                            <motion.button type="button" onClick={() => { setPage(1); fetchList(); }} className={studioSecondaryButtonClassName} whileHover={hoverScale(1.02)} whileTap={tapScale(0.98)}>
                                <FaSync className="w-4 h-4" /> 刷新列表
                            </motion.button>
                            <motion.button type="button" onClick={fetchStats} className={studioSecondaryButtonClassName} whileHover={hoverScale(1.02)} whileTap={tapScale(0.98)}>
                                <FaSync className="w-4 h-4" /> 刷新统计
                            </motion.button>
                            {canWrite && (
                            <motion.button type="button" onClick={openCreate} className={studioSecondaryButtonClassName} whileHover={hoverScale(1.02)} whileTap={tapScale(0.98)}>
                                <FaPlus className="w-4 h-4" /> 新增记录
                            </motion.button>
                            )}
                        </div>
                    }
                />
                <div className="flex flex-wrap gap-2">
                    <motion.button type="button" onClick={openBatchView} disabled={batchLoading || selected.size === 0} className={studioSecondaryButtonClassName} whileHover={hoverScale(1.02, !(batchLoading || selected.size === 0))} whileTap={tapScale(0.98, !(batchLoading || selected.size === 0))}>
                        <FaEye className="w-4 h-4" /> 查看合并
                    </motion.button>
                    <motion.button type="button" onClick={copySelectedIds} disabled={selected.size === 0} className={studioSecondaryButtonClassName} whileHover={hoverScale(1.02, selected.size > 0)} whileTap={tapScale(0.98, selected.size > 0)}>
                      <FaCopy className="w-4 h-4" /> 复制ID
                    </motion.button>
                    <motion.button type="button" onClick={copySelectedLogs} disabled={batchLoading || selected.size === 0} className={studioSecondaryButtonClassName} whileHover={hoverScale(1.02, !(batchLoading || selected.size === 0))} whileTap={tapScale(0.98, !(batchLoading || selected.size === 0))}>
                      <FaClipboard className="w-4 h-4" /> 一键复制日志
                    </motion.button>
                    {canWrite && (
                    <motion.button type="button"
                        onClick={async () => {
                            const ok = await confirm({
                                title: '删除全部采集记录？',
                                description: '数据采集表会被清空。此操作不可恢复，请先导出或确认不再需要这些数据。',
                                tone: 'danger',
                                confirmLabel: '全部删除',
                            });
                            if (!ok) return;
                            try {
                                const res = await secureFetch(`${base}/api/data-collection/admin/all`, {
                                    method: 'DELETE',
                                    headers: buildHeaders(),
                                    credentials: 'include',
                                    body: JSON.stringify({ confirm: true })
                                });
                                const data = await res.json();
                                if (!res.ok || data.success === false) throw new Error(data.message || '删除失败');
                                setNotification({ type: 'success', message: `已删除 ${data.deletedCount || 0} 条记录` });
                                setSelected(new Set());
                                setPage(1);
                                await fetchList();
                            } catch (e: any) {
                                setNotification({ type: 'error', message: e?.message || '删除失败' });
                            }
                        }}
                        className={studioDangerButtonClassName}
                        whileHover={hoverScale(1.02)}
                        whileTap={tapScale(0.98)}
                    >
                        <FaTrash className="w-4 h-4" /> 删除全部
                    </motion.button>
                    )}
                </div>
            </InfoPanel>

            {statsError ? (
                <StudioErrorState
                    message="数据概览读取失败，下方列表与筛选仍可正常使用。"
                    onRetry={() => { void fetchStats(); }}
                />
            ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <InfoMetricCard label="总记录" value={stats?.total ?? '-'} detail="全部数据收集记录" icon={FaChartBar} />
                <InfoMetricCard label="动作种类" value={Array.isArray(stats?.byAction) ? stats.byAction.length : '-'} detail="按 action 聚合" icon={FaListAlt} />
                <InfoMetricCard
                    label="近7日"
                    value={Array.isArray(stats?.last7days) ? stats.last7days.length : '-'}
                    detail={Array.isArray(stats?.last7days) ? stats.last7days.map((d: any) => `${d._id}:${d.count}`).join('  ') : '-'}
                    icon={FaClock}
                />
            </div>
            )}

            {/* Filters */}
            <InfoPanel>
                <InfoSectionTitle eyebrow="Filters" title="筛选条件" icon={FaSearch} />
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <input className={studioFieldClassName} placeholder="userId" value={userId} onChange={e => setUserId(e.target.value)} />
                    <input className={studioFieldClassName} placeholder="action" value={action} onChange={e => setAction(e.target.value)} />
                    <input className={studioFieldClassName} type="datetime-local" value={start} onChange={e => setStart(e.target.value)} />
                    <input className={studioFieldClassName} type="datetime-local" value={end} onChange={e => setEnd(e.target.value)} />
                </div>
                <div className="mt-4 flex flex-col sm:flex-row sm:items-center gap-3">
                    <div className="flex flex-col sm:flex-row gap-3 w-full sm:w-auto">
                        <select className={`${studioFieldClassName} sm:w-auto`} value={limit} onChange={e => { setPage(1); setLimit(Number(e.target.value)); }}>
                            {[10, 20, 50, 100].map(v => <option key={v} value={v}>{v}/页</option>)}
                        </select>
                        <select className={`${studioFieldClassName} sm:w-auto`} value={sort} onChange={e => setSort(e.target.value as SortOrder)}>
                            <option value="desc">时间倒序</option>
                            <option value="asc">时间正序</option>
                        </select>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-3 w-full sm:w-auto">
                        <motion.button type="button" className={`${studioSecondaryButtonClassName} w-full sm:w-auto`} onClick={() => { setPage(1); fetchList(); }} whileHover={hoverScale(1.02)} whileTap={tapScale(0.98)}>
                            <FaSearch className="w-4 h-4" /> 查询
                        </motion.button>
                        <motion.button type="button" className={`${studioSecondaryButtonClassName} w-full sm:w-auto`} onClick={() => { setUserId(''); setAction(''); setStart(''); setEnd(''); setPage(1); fetchList(); }} whileHover={hoverScale(1.02)} whileTap={tapScale(0.98)}>
                            <FaRedo className="w-4 h-4" /> 重置
                        </motion.button>
                    </div>
                    <div className="sm:ml-auto flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full sm:w-auto">
                        {canWrite && (
                        <motion.button type="button" className={`${studioDangerButtonClassName} w-full sm:w-auto`} onClick={deleteBatch} whileHover={hoverScale(1.02)} whileTap={tapScale(0.98)}>
                            <FaTrash className="w-4 h-4" /> 批量删除
                        </motion.button>
                        )}
                    </div>
                </div>
            </InfoPanel>

            {/* List & Table */}
            <motion.div
                initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                className={`${studioSurfaceClassName} overflow-hidden`}
            >
                {/* Mobile Select All */}
                <div className="block md:hidden p-3 border-b border-slate-100 bg-slate-50">
                    <label className="inline-flex items-center gap-2 text-sm text-slate-600">
                        <input type="checkbox" checked={allChecked} onChange={toggleAll} />
                        <span>全选</span>
                    </label>
                </div>

                {/* Mobile Cards */}
                <div className="block md:hidden divide-y divide-slate-100">
                    {loadError ? (
                        <div className="p-6 text-center" role="alert">
                            <FaTimes className="mx-auto mb-1 h-6 w-6 text-rose-500" />
                            <div className="text-sm text-rose-600">{loadError}</div>
                            <motion.button type="button" onClick={() => { fetchList(); }} className={`${studioSecondaryButtonClassName} mt-3`} whileHover={hoverScale(1.02)} whileTap={tapScale(0.98)}>
                                <FaSync className="w-4 h-4" /> 重试
                            </motion.button>
                        </div>
                    ) : (
                        <>
                            {deferredItems.map(item => (
                                <DataCard key={item._id} item={item} checked={selected.has(item._id)} onToggle={toggleOne} onView={onView} onDelete={deleteOne} openDetail={openDetail} canWrite={canWrite} />
                            ))}
                            {deferredItems.length === 0 && (
                                <div className="p-6 text-center text-slate-400">{loading ? '加载中…' : '暂无记录，调整筛选条件或点上方「重置」后再试'}</div>
                            )}
                        </>
                    )}
                </div>

                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto">
                    <table className="min-w-full text-sm table-fixed">
                        <thead className="bg-slate-50">
                            <tr className="text-left text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">
                                <th className="p-3 text-left w-10"><input type="checkbox" checked={allChecked} onChange={toggleAll} /></th>
                                <th className="p-3 text-left w-44">时间</th>
                                <th className="p-3 text-left w-56">用户</th>
                                <th className="p-3 text-left w-72">ID</th>
                                <th className="p-3 text-left w-56">动作</th>
                                <th className="p-3 text-left w-48">操作</th>
                            </tr>
                        </thead>
                        <tbody>
                            {loadError ? (
                                <tr>
                                    <td className="p-6 text-center" colSpan={6} role="alert">
                                        <FaTimes className="mx-auto mb-1 h-6 w-6 text-rose-500" />
                                        <div className="text-sm text-rose-600">{loadError}</div>
                                        <motion.button type="button" onClick={() => { fetchList(); }} className={`${studioSecondaryButtonClassName} mt-3`} whileHover={hoverScale(1.02)} whileTap={tapScale(0.98)}>
                                            <FaSync className="w-4 h-4" /> 重试
                                        </motion.button>
                                    </td>
                                </tr>
                            ) : (
                                <>
                                    {deferredItems.map(item => (
                                        <DataRow key={item._id} item={item} checked={selected.has(item._id)} onToggle={toggleOne} onView={onView} onDelete={deleteOne} openDetail={openDetail} canWrite={canWrite} />
                                    ))}
                                    {deferredItems.length === 0 && (
                                        <tr><td className="p-6 text-center text-slate-400" colSpan={6}>{loading ? '加载中…' : '暂无记录，调整筛选条件或点上方「重置」后再试'}</td></tr>
                                    )}
                                </>
                            )}
                        </tbody>
                    </table>
                </div>

                {/* Pagination */}
                <div className="border-t border-slate-100 bg-slate-50 p-3">
                    <StudioPager
                        page={page}
                        pageSize={limit}
                        total={total}
                        loading={loading}
                        onPageChange={setPage}
                        label="数据收集记录分页"
                        className="mt-0"
                    />
                </div>
            </motion.div>

            {/* View Modal — Portal 到 body */}
            {ReactDOM.createPortal(
            <AnimatePresence>
            {viewItem && (
                <motion.div className="fixed inset-0 z-[10050] flex items-center justify-center bg-slate-950/30 backdrop-blur-sm" onClick={() => setViewItem(null)} initial={prefersReducedMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                    <motion.div
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="data-collection-detail-title"
                        initial={prefersReducedMotion ? false : { scale: 0.95, y: 10, opacity: 0 }}
                        animate={{ scale: 1, y: 0, opacity: 1 }}
                        exit={{ scale: 0.95, y: 10, opacity: 0 }}
                        className={`${studioSurfaceClassName} w-[95vw] max-w-5xl max-h-[80vh] overflow-auto p-4 sm:p-6`}
                        onClick={e => e.stopPropagation()}
                        data-source-modal="data-collection-detail"
                    >
                        <div className="flex items-center justify-between mb-3">
                            <div id="data-collection-detail-title" className="font-semibold text-slate-900">记录详情</div>
                            <div className="flex items-center gap-2">
                              <motion.button type="button"
                                onClick={async () => {
                                  try {
                                    await navigator.clipboard.writeText(JSON.stringify(viewItem, null, 2));
                                    setNotification({ type: 'success', message: '已复制' });
                                  } catch (e: any) {
                                    setNotification({ type: 'error', message: e?.message || '复制失败' });
                                  }
                                }}
                                className={studioSecondaryButtonClassName}
                                whileHover={hoverScale(1.02)}
                                whileTap={tapScale(0.98)}
                              >
                                <FaClipboard className="w-4 h-4" /> 复制
                              </motion.button>
                              <motion.button type="button"
                                onClick={async () => {
                                  try {
                                    const id = (viewItem as any)?._id || '';
                                    if (!id) { setNotification({ type: 'warning', message: '无ID可复制' }); return; }
                                    await navigator.clipboard.writeText(String(id));
                                    setNotification({ type: 'success', message: 'ID 已复制' });
                                  } catch (e: any) {
                                    setNotification({ type: 'error', message: e?.message || '复制失败' });
                                  }
                                }}
                                className={studioSecondaryButtonClassName}
                                whileHover={hoverScale(1.02)}
                                whileTap={tapScale(0.98)}
                              >
                                <FaCopy className="w-4 h-4" /> 复制ID
                              </motion.button>
                              <motion.button type="button" className={studioSecondaryButtonClassName} onClick={closeDetailModal} whileHover={hoverScale(1.02)} whileTap={tapScale(0.98)}>
                                  <FaTimes className="w-4 h-4" /> 关闭
                              </motion.button>
                            </div>
                        </div>
                        <div className="mb-3 grid grid-cols-1 gap-2 text-xs text-slate-700 sm:grid-cols-2">
                            <div>
                                <span className="text-slate-500">ID：</span>
                                <span className="font-mono break-all">{(viewItem as any)?._id || '-'}</span>
                            </div>
                            <div>
                                <span className="text-slate-500">时间：</span>
                                <span className="font-mono">{(() => { try { return new Date((viewItem as any)?.timestamp).toLocaleString('zh-CN'); } catch { return String((viewItem as any)?.timestamp || '-') } })()}</span>
                            </div>
                            <div>
                                <span className="text-slate-500">Hash：</span>
                                <span className="font-mono break-all">{(viewItem as any)?.hash || '-'}</span>
                            </div>
                            <div>
                                <span className="text-slate-500">动作：</span>
                                <span className="font-mono break-all">{(viewItem as any)?.action || '-'}</span>
                            </div>
                        </div>
                        {(() => {
                            const raw: any = (viewItem as any)?.details?.payload?.raw_data;
                            if (typeof raw === 'string') {
                                let txt = String(raw)
                                    .replace(/\r\n?/g, '\n');
                                let lang: any = 'javascript';
                                let t = txt.trim();

                                // 解析代码围栏 ```lang\n...\n```
                                if (t.startsWith('```')) {
                                    const firstNl = t.indexOf('\n');
                                    const firstLine = firstNl !== -1 ? t.slice(0, firstNl) : t;
                                    const label = firstLine.replace(/^```/, '').trim().toLowerCase();
                                    const aliasMap: Record<string, string> = {
                                      js: 'javascript', javascript: 'javascript', node: 'javascript', mjs: 'javascript', cjs: 'javascript',
                                      ts: 'javascript', typescript: 'javascript',
                                      tsx: 'javascript', jsx: 'javascript',
                                      tsreact: 'javascript', typescriptreact: 'javascript', javascriptreact: 'javascript',
                                      java: 'javascript', json: 'json', jsonc: 'json'
                                    };
                                    if (label && aliasMap[label]) lang = aliasMap[label];
                                    const rest = firstNl !== -1 ? t.slice(firstNl + 1) : '';
                                    t = rest.endsWith('```') ? rest.slice(0, -3).trimEnd() : rest;
                                    txt = t;
                                }

                                // JSON 自动检测与美化（若未由围栏指定语言）
                                if (lang === 'javascript') {
                                    const tt = t.trim();
                                    if ((tt.startsWith('{') && tt.endsWith('}')) || (tt.startsWith('[') && tt.endsWith(']'))) {
                                        try {
                                            txt = JSON.stringify(JSON.parse(t), null, 2);
                                            lang = 'json';
                                        } catch {}
                                    }
                                }

                                return (
                                    <div className="relative group">
                                        <SyntaxHighlighter
                                            language={lang}
                                            style={vscDarkPlus}
                                            wrapLongLines
                                            customStyle={{ background: 'rgb(15 23 42)', borderRadius: '1rem', maxHeight: '70vh' }}
                                        >
                                            {txt}
                                        </SyntaxHighlighter>
                                        <button type="button"
                                            className="absolute right-2 top-2 flex min-h-[32px] min-w-[32px] items-center justify-center rounded-2xl bg-slate-800 p-1.5 text-slate-300 opacity-0 transition-all duration-200 hover:bg-slate-700 hover:text-white group-hover:opacity-100 md:group-hover:opacity-100 touch-manipulation"
                                            onClick={async () => {
                                                try {
                                                    await navigator.clipboard.writeText(txt);
                                                    setNotification({ type: 'success', message: '代码已复制' });
                                                } catch (err) {
                                                    setNotification({ type: 'error', message: '复制失败' });
                                                }
                                            }}
                                            title="复制代码"
                                            onTouchStart={(e) => {
                                                // 在移动端触摸时显示按钮
                                                showCopyButton(e.currentTarget);
                                            }}
                                            onTouchEnd={(e) => {
                                                // 触摸结束后延迟隐藏按钮
                                                scheduleHideCopyButton(e.currentTarget);
                                            }}
                                        >
                                            <FaCopy className="w-3 h-3" />
                                        </button>
                                    </div>
                                );
                            }
                            return (
                                <div className="relative group">
                                    <SyntaxHighlighter
                                        language={'json'}
                                        style={vscDarkPlus}
                                        wrapLongLines
                                        customStyle={{ background: 'rgb(15 23 42)', borderRadius: '1rem', maxHeight: '70vh' }}
                                    >
                                        {jsonPretty(viewItem)}
                                    </SyntaxHighlighter>
                                    <button type="button"
                                        className="absolute right-2 top-2 flex min-h-[32px] min-w-[32px] items-center justify-center rounded-2xl bg-slate-800 p-1.5 text-slate-300 opacity-0 transition-all duration-200 hover:bg-slate-700 hover:text-white group-hover:opacity-100 md:group-hover:opacity-100 touch-manipulation"
                                        onClick={async () => {
                                            try {
                                                await navigator.clipboard.writeText(jsonPretty(viewItem));
                                                setNotification({ type: 'success', message: '代码已复制' });
                                            } catch (err) {
                                                setNotification({ type: 'error', message: '复制失败' });
                                            }
                                        }}
                                        title="复制代码"
                                        onTouchStart={(e) => {
                                            // 在移动端触摸时显示按钮
                                            showCopyButton(e.currentTarget);
                                        }}
                                        onTouchEnd={(e) => {
                                            // 触摸结束后延迟隐藏按钮
                                            scheduleHideCopyButton(e.currentTarget);
                                        }}
                                    >
                                        <FaCopy className="w-3 h-3" />
                                    </button>
                                </div>
                            );
                        })()}
                    </motion.div>
                </motion.div>
            )}
            </AnimatePresence>
            , document.body)}

            {/* Create Modal — Portal 到 body */}
            {ReactDOM.createPortal(
            <AnimatePresence>
            {creating && (
                <motion.div className="fixed inset-0 z-[10050] flex items-center justify-center bg-slate-950/30 backdrop-blur-sm" onClick={() => setCreating(false)} initial={prefersReducedMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                    <motion.div
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="data-collection-create-title"
                        initial={prefersReducedMotion ? false : { scale: 0.95, y: 10, opacity: 0 }}
                        animate={{ scale: 1, y: 0, opacity: 1 }}
                        exit={{ scale: 0.95, y: 10, opacity: 0 }}
                        className={`${studioSurfaceClassName} w-[95vw] max-w-2xl max-h-[80vh] overflow-auto p-4 sm:p-6`}
                        onClick={e => e.stopPropagation()}
                        data-source-modal="data-collection-create"
                    >
                        <div className="flex items-center justify-between mb-3">
                            <div id="data-collection-create-title" className="font-semibold text-slate-900">新增数据收集记录</div>
                            <motion.button type="button" className={studioSecondaryButtonClassName} onClick={closeCreateModal} whileHover={hoverScale(1.02)} whileTap={tapScale(0.98)}>
                                <FaTimes className="w-4 h-4" /> 关闭
                            </motion.button>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                                <label htmlFor={`${createFormId}-userId`} className="mb-1 block text-sm font-semibold text-slate-700">userId</label>
                                <input id={`${createFormId}-userId`} className={studioFieldClassName} value={newUserId} onChange={e => setNewUserId(e.target.value)} />
                            </div>
                            <div>
                                <label htmlFor={`${createFormId}-action`} className="mb-1 block text-sm font-semibold text-slate-700">action</label>
                                <input id={`${createFormId}-action`} className={studioFieldClassName} value={newAction} onChange={e => setNewAction(e.target.value)} />
                            </div>
                            <div className="sm:col-span-2">
                                <label htmlFor={`${createFormId}-timestamp`} className="mb-1 block text-sm font-semibold text-slate-700">时间(timestamp)</label>
                                <input id={`${createFormId}-timestamp`} type="datetime-local" className={studioFieldClassName} value={newTsLocal} onChange={e => setNewTsLocal(e.target.value)} />
                            </div>
                            <div className="sm:col-span-2">
                                <label htmlFor={`${createFormId}-details`} className="mb-1 block text-sm font-semibold text-slate-700">详情(details)</label>
                                <textarea id={`${createFormId}-details`} className={`${studioFieldClassName} h-32`} value={newDetailsRaw} onChange={e => setNewDetailsRaw(e.target.value)} placeholder="可填写纯文本或 JSON" />
                            </div>
                        </div>
                        <div className="flex items-center justify-end gap-2 mt-3">
                            {canWrite && (
                            <motion.button type="button" className={studioSecondaryButtonClassName} onClick={handleCreate} whileHover={hoverScale(1.02)} whileTap={tapScale(0.98)}>
                                <FaPlus className="w-4 h-4" /> 创建
                            </motion.button>
                            )}
                        </div>
                    </motion.div>
                </motion.div>
            )}
            </AnimatePresence>
            , document.body)}

            {/* Batch View Modal — Portal 到 body */}
            {ReactDOM.createPortal(
            <AnimatePresence>
            {batchView && (
              <motion.div className="fixed inset-0 z-[10050] flex items-center justify-center bg-slate-950/30 backdrop-blur-sm" onClick={() => setBatchView(null)} initial={prefersReducedMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <motion.div role="dialog" aria-modal="true" aria-labelledby="data-collection-batch-title" initial={prefersReducedMotion ? false : { scale: 0.95, y: 10, opacity: 0 }} animate={{ scale: 1, y: 0, opacity: 1 }} exit={{ scale: 0.95, y: 10, opacity: 0 }} className={`${studioSurfaceClassName} w-[95vw] max-w-5xl max-h-[80vh] overflow-auto p-4 sm:p-6`} onClick={e => e.stopPropagation()} data-source-modal="data-collection-batch">
                  <div className="flex items-center justify-between mb-3">
                    <div id="data-collection-batch-title" className="font-semibold text-slate-900">合并日志（{batchView.ids.length} 条）</div>
                    <div className="flex items-center gap-2">
                      <motion.button type="button" onClick={async ()=>{ try { await navigator.clipboard.writeText(JSON.stringify(batchView, null, 2)); setNotification({ type:'success', message:'已复制' }); } catch(e:any){ setNotification({ type:'error', message:e?.message||'复制失败' }); } }} className={studioSecondaryButtonClassName} whileHover={hoverScale(1.02)} whileTap={tapScale(0.98)}>
                        <FaClipboard className="w-4 h-4" /> 复制
                      </motion.button>
                      <motion.button type="button" onClick={closeBatchModal} className={studioSecondaryButtonClassName} whileHover={hoverScale(1.02)} whileTap={tapScale(0.98)}>
                        <FaTimes className="w-4 h-4" /> 关闭
                      </motion.button>
                    </div>
                  </div>
                  <div className="relative group">
                    <SyntaxHighlighter language={'json'} style={vscDarkPlus} wrapLongLines customStyle={{ background: 'rgb(15 23 42)', borderRadius: '1rem', maxHeight: '70vh' }}>
                      {JSON.stringify(batchView, null, 2)}
                    </SyntaxHighlighter>
                    <button type="button"
                      className="absolute right-2 top-2 flex min-h-[32px] min-w-[32px] items-center justify-center rounded-2xl bg-slate-800 p-1.5 text-slate-300 opacity-0 transition-all duration-200 hover:bg-slate-700 hover:text-white group-hover:opacity-100 md:group-hover:opacity-100 touch-manipulation"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(JSON.stringify(batchView, null, 2));
                          setNotification({ type: 'success', message: '代码已复制' });
                        } catch (err) {
                          setNotification({ type: 'error', message: '复制失败' });
                        }
                      }}
                      title="复制代码"
                      onTouchStart={(e) => {
                        // 在移动端触摸时显示按钮
                        showCopyButton(e.currentTarget);
                      }}
                      onTouchEnd={(e) => {
                        // 触摸结束后延迟隐藏按钮
                        scheduleHideCopyButton(e.currentTarget);
                      }}
                    >
                      <FaCopy className="w-3 h-3" />
                    </button>
                  </div>
                </motion.div>
              </motion.div>
            )}
            </AnimatePresence>
            , document.body)}
        </div>
    );
};

export default DataCollectionManager;

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { listUsers, getUserHistory, deleteUser, batchDeleteUsers, deleteAllUsers, AdminUserSummary, AdminUserHistoryItem, AdminConversationScope } from '../../api/librechatAdmin';
import { AiErrorDetailsPanel } from '../shared/AiErrorDetailsPanel';
import LibreChatGuestCleanup from './LibreChatGuestCleanup';
import { useNotification } from '../shared/Notification';
import { useConfirm } from '../confirm/ConfirmDialogProvider';
import { UnifiedLoadingSpinner } from '../shared/LoadingSpinner';
import { useAuth } from '../../hooks/useAuth';
import { isSuperAdmin } from '../../utils/rbac';
import {
  FaUsers,
  FaSearch,
  FaEye,
  FaTrash,
  FaChevronLeft,
  FaChevronRight,
  FaHistory,
  FaUser,
  FaComments,
  FaClock,
  FaEnvelope,
  FaCode,
  FaEyeSlash,
  FaCopy
} from 'react-icons/fa';
import MarkdownRenderer from '../markdown/MarkdownRenderer';
import { cn } from '../../utils/cn';
import { studioModalCardClassName, studioSubPanelClassName } from '../studioTheme';

const PAGE_SIZES = [10, 20, 50];

const formatTs = (ts?: string | null) => ts ? new Date(ts).toLocaleString() : '';

// 系统内部服务会话展示可读名（组件名开头），用户会话仍然展示 userId。
const conversationDisplayName = (u: AdminUserSummary) => (u.kind === 'system' && u.name ? u.name : u.userId);

type ApiErrorPayload = {
  error?: string;
  message?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

function getApiErrorMessage(error: unknown, fallback: string): string {
  if (!isRecord(error)) return fallback;
  const response = isRecord(error.response) ? error.response : null;
  const data = response && isRecord(response.data) ? response.data : null;
  const payload: ApiErrorPayload = {
    error: typeof data?.error === 'string' ? data.error : undefined,
    message: typeof data?.message === 'string' ? data.message : undefined,
  };

  if (payload.error) return payload.error;
  if (payload.message) return payload.message;
  return typeof error.message === 'string' ? error.message : fallback;
}

const LibreChatAdminPage: React.FC = () => {
  const { setNotification } = useNotification();
  const confirm = useConfirm();
  const { user } = useAuth();
  const canWrite = isSuperAdmin(user?.role);
  
  // Users list state
  const [kw, setKw] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const totalPages = useMemo(() => Math.max(1, Math.ceil(total / limit)), [total, limit]);
  // 是否显示已删除用户
  const [includeDeleted, setIncludeDeleted] = useState(false);
  // 会话范围：全部 / 仅用户会话 / 仅系统内部服务会话（按组件名分组展示）
  const [scope, setScope] = useState<AdminConversationScope>('all');

  // Selected user details
  const [selectedUser, setSelectedUser] = useState<AdminUserSummary | null>(null);
  const [hPage, setHPage] = useState(1);
  const [hLimit, setHLimit] = useState(20);
  const [history, setHistory] = useState<AdminUserHistoryItem[]>([]);
  const [hTotal, setHTotal] = useState(0);
  const [hLoading, setHLoading] = useState(false);

  // 批量操作状态
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [selectAll, setSelectAll] = useState(false);
  // 操作中（禁用关键按钮）
  const [actionLoading, setActionLoading] = useState(false);

  const fetchUsers = async (toPage = page, showTip = false) => {
    setLoading(true);
    try {
      const res = await listUsers({ kw, page: toPage, limit, includeDeleted, scope });
      setUsers(res.users || []);
      setTotal(res.total || 0);
      setPage(toPage);
      if (showTip) setNotification({ type: 'success', message: `已获取 ${res.users?.length || 0} 个用户` });
    } catch (error: unknown) {
      setNotification({ type: 'error', message: getApiErrorMessage(error, '加载用户列表失败') });
    } finally {
      setLoading(false);
    }
  };

  const fetchHistory = async (userId: string, toPage = 1, showTip = false) => {
    setHLoading(true);
    try {
      const res = await getUserHistory(userId, { page: toPage, limit: hLimit });
      setHistory(res.messages || []);
      setHTotal(res.total || 0);
      setHPage(toPage);
      if (showTip) setNotification({ type: 'success', message: `已获取 ${res.messages?.length || 0} 条历史记录` });
    } catch (error: unknown) {
      setNotification({ type: 'error', message: getApiErrorMessage(error, '加载用户历史失败') });
    } finally {
      setHLoading(false);
    }
  };

  useEffect(() => {
    fetchUsers(1, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [limit, includeDeleted, scope]);

  // 同步全选状态
  useEffect(() => {
    if (users.length > 0 && selectedUserIds.length === users.length) {
      setSelectAll(true);
    } else {
      setSelectAll(false);
    }
  }, [selectedUserIds, users.length]);

  const onSearch = () => fetchUsers(1, true);

  const onSelectUser = (u: AdminUserSummary) => {
    setSelectedUser(u);
    setHPage(1);
    fetchHistory(u.userId, 1, true);
  };

  const onDeleteUser = async (u: AdminUserSummary) => {
    const yes = await confirm({
      title: `删除用户 ${conversationDisplayName(u)} 的全部聊天历史？`,
      description: '该用户在所有会话里的消息都会被删除，不可恢复。',
      tone: 'danger',
      confirmLabel: '删除历史',
    });
    if (!yes) return;
    try {
      setActionLoading(true);
      await deleteUser(u.userId);
      // 如果在右侧被选中，清空
      if (selectedUser?.userId === u.userId) {
        setSelectedUser(null);
        setHistory([]);
        setHTotal(0);
      }
      await fetchUsers(page);
      setNotification({ type: 'success', message: '删除成功' });
    } catch (error: unknown) {
      setNotification({ type: 'error', message: getApiErrorMessage(error, '删除失败') });
    } finally {
      setActionLoading(false);
    }
  };

  const hTotalPages = useMemo(() => Math.max(1, Math.ceil(hTotal / hLimit)), [hTotal, hLimit]);

  // 批量操作功能
  const toggleSelectUser = (userId: string) => {
    setSelectedUserIds(prev => 
      prev.includes(userId) 
        ? prev.filter(id => id !== userId)
        : [...prev, userId]
    );
  };

  const toggleSelectAll = () => {
    if (selectAll) {
      setSelectedUserIds([]);
      setSelectAll(false);
    } else {
      setSelectedUserIds(users.map(u => u.userId));
      setSelectAll(true);
    }
  };

  const handleBatchDelete = async () => {
    if (selectedUserIds.length === 0) {
      setNotification({ type: 'warning', message: '请先选择要删除的用户' });
      return;
    }
    const yes = await confirm({
      title: `删除选中 ${selectedUserIds.length} 个用户的聊天历史？`,
      description: '这些用户在所有会话里的消息都会被删除，不可恢复。',
      tone: 'danger',
      confirmLabel: '批量删除',
    });
    if (!yes) return;
    try {
      setActionLoading(true);
      const res = await batchDeleteUsers(selectedUserIds);
      setSelectedUserIds([]);
      setSelectAll(false);
      // 如果当前选中的用户被删除，清空右侧详情
      if (selectedUser && selectedUserIds.includes(selectedUser.userId)) {
        setSelectedUser(null);
        setHistory([]);
        setHTotal(0);
      }
      await fetchUsers(page);
      setNotification({ type: 'success', message: res.message || `已删除 ${res.deleted} 个用户历史` });
    } catch (error: unknown) {
      setNotification({ type: 'error', message: getApiErrorMessage(error, '批量删除失败') });
    } finally {
      setActionLoading(false);
    }
  };

  const handleDeleteAll = async () => {
    // 两次确认合并成一个明确的两步对话框：比两个原生 confirm 更难误点（默认焦点在取消上）。
    const yes = await confirm({
      title: '删除所有用户的聊天历史？',
      description: '这是全库范围的危险操作：不区分用户、不可恢复。请确认已做过备份。',
      tone: 'danger',
      confirmLabel: '我已确认，继续',
    });
    if (!yes) return;
    const confirmAgain = await confirm({
      title: '再次确认：清空全部聊天历史',
      description: '第二次确认。继续后所有会话记录将被永久删除。',
      tone: 'danger',
      confirmLabel: '执行删除',
    });
    if (!confirmAgain) return;
    try {
      setActionLoading(true);
      const res = await deleteAllUsers();
      setSelectedUserIds([]);
      setSelectAll(false);
      setSelectedUser(null);
      setHistory([]);
      setHTotal(0);
      await fetchUsers(1);
      setNotification({ type: 'success', message: res.message || '已删除全部历史' });
    } catch (error: unknown) {
      setNotification({ type: 'error', message: getApiErrorMessage(error, '删除所有用户失败') });
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <motion.div
      className="space-y-6"
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.6 }}
    >
      {/* 标题和说明 */}
      <motion.div
        className={cn(studioModalCardClassName, "bg-slate-50/80")}
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6 }}
      >
        <h2 className="text-2xl font-bold text-slate-900 mb-3 flex items-center gap-2">
          <FaEnvelope className="text-slate-500" />
          LibreChat 管理
        </h2>
        <div className="text-slate-600 space-y-2">
          <p>管理 LibreChat 用户聊天历史，包括查看、搜索和删除用户对话记录。</p>
          <div className="flex items-start gap-2 text-sm">
            <div>
              <p className="font-semibold text-slate-900">功能说明：</p>
              <ul className="list-disc list-inside space-y-1 mt-1">
                <li>查看所有 LibreChat 用户列表</li>
                <li>搜索特定用户</li>
                <li>查看用户聊天历史</li>
                <li>删除用户全部聊天记录</li>
                <li>响应式设计，支持移动端</li>
              </ul>
            </div>
          </div>
        </div>
      </motion.div>

      <LibreChatGuestCleanup onChanged={() => void fetchUsers(1, false)} />

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Left: Users list */}
        <motion.div
          className={cn(studioModalCardClassName)}
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6 }}
        >
          {/* 危险操作提示 */}
          <div className="mb-4 p-3 rounded-2xl border border-rose-200 bg-rose-50 text-rose-700 text-sm">
            危险操作提示：点击 “删除全部” 将清空所有用户的聊天历史（无需选择）。
          </div>

          <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-semibold text-slate-800 flex items-center gap-2">
              <FaUsers className="text-lg text-blue-500" />
              用户列表
            </h3>
            <div className="flex flex-wrap items-center gap-3">
              <div className="text-sm text-slate-500">共 {total} 条</div>
              <motion.button
                className="px-3 py-1 bg-slate-100 hover:bg-slate-200 border rounded text-sm transition"
                onClick={() => { fetchUsers(page, true); setNotification({ type: 'info', message: '已刷新列表' }); }}
                disabled={loading || actionLoading}
                whileTap={{ scale: 0.95 }}
              >
                刷新
              </motion.button>
              {users.length > 0 && (
                <motion.button
                  className="inline-flex items-center gap-1 rounded-2xl bg-emerald-600 px-3 py-1 text-sm font-semibold text-white transition hover:bg-emerald-700"
                  onClick={async () => {
                    try {
                      const allUserIds = users.map(u => u.userId).join('\n');
                      await navigator.clipboard.writeText(allUserIds);
                      setNotification({ type: 'success', message: `已复制当前页面 ${users.length} 个用户ID` });
                    } catch (err) {
                      setNotification({ type: 'error', message: '复制失败' });
                    }
                  }}
                  disabled={actionLoading}
                  whileTap={{ scale: 0.95 }}
                  title="复制当前页面所有用户ID"
                >
                  <FaCopy className="text-xs" />
                  复制全部
                </motion.button>
              )}
              {canWrite && selectedUserIds.length > 0 && (
                <div className="flex items-center gap-2">
                  <span className="text-sm text-blue-600">已选择 {selectedUserIds.length} 个用户</span>
                  <motion.button
                    className="inline-flex items-center gap-1 rounded-2xl bg-rose-600 px-3 py-1 text-sm font-semibold text-white transition hover:bg-rose-700"
                    onClick={handleBatchDelete}
                    disabled={actionLoading}
                    whileTap={{ scale: 0.95 }}
                  >
                    <FaTrash className="text-xs" />
                    批量删除
                  </motion.button>
                </div>
              )}
            </div>
          </div>

          {/* 搜索和分页控制 */}
          <div className="space-y-4 mb-6">
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="flex-1">
                <div className="relative">
                  <input
                    className="w-full px-4 py-2 pl-10 pr-10 border-2 border-slate-200 rounded-2xl focus:outline-none focus:ring-2 focus:ring-blue-400 transition-all"
                    placeholder="搜索 userId / 系统内部服务组件名（支持前缀）"
                    value={kw}
                    onChange={(e) => setKw(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') onSearch(); }}
                    onBlur={() => kw.trim() && onSearch()}
                  />
                  <FaSearch className="absolute left-3 top-1/2 transform -translate-y-1/2 text-slate-400" />
                  {kw && (
                    <button
                      className="absolute right-3 top-1/2 transform -translate-y-1/2 text-slate-400 hover:text-blue-600 transition-colors"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(kw);
                          setNotification({ type: 'success', message: '搜索关键词已复制' });
                        } catch (err) {
                          setNotification({ type: 'error', message: '复制失败' });
                        }
                      }}
                      title="复制搜索关键词"
                    >
                      <FaCopy className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
              <motion.button
                className="px-6 py-2 bg-blue-500 text-white rounded-2xl hover:bg-blue-600 transition font-medium flex items-center gap-2"
                onClick={onSearch}
                disabled={loading || actionLoading}
                whileTap={{ scale: 0.95 }}
              >
                {loading ? '搜索中...' : '搜索'}
              </motion.button>
              <label className="flex items-center gap-2 text-sm text-slate-700 select-none">
                <input
                  type="checkbox"
                  className="w-4 h-4"
                  checked={includeDeleted}
                  onChange={(e) => setIncludeDeleted(e.target.checked)}
                  disabled={loading || actionLoading}
                />
                显示已删除
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-700 select-none">
                <span>会话范围</span>
                <select
                  className="border rounded px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400"
                  value={scope}
                  onChange={(e) => {
                    const next = e.target.value as AdminConversationScope;
                    setScope(next);
                    setSelectedUser(null);
                    setHistory([]);
                    setHTotal(0);
                    setNotification({ type: 'info', message: next === 'system' ? '已切换到系统内部服务会话' : next === 'user' ? '已切换到用户会话' : '已切换到全部会话' });
                  }}
                  disabled={loading || actionLoading}
                >
                  <option value="all">全部</option>
                  <option value="user">仅用户会话</option>
                  <option value="system">仅系统内部服务</option>
                </select>
              </label>
              {canWrite && (
              <motion.button
                className="inline-flex items-center gap-2 rounded-2xl bg-rose-600 px-6 py-2 font-semibold text-white transition hover:bg-rose-700"
                onClick={handleDeleteAll}
                disabled={loading || actionLoading}
                title="删除所有用户历史（无需选择）"
                whileTap={{ scale: 0.95 }}
              >
                <FaTrash className="text-xs" />
                {actionLoading ? '处理中...' : '删除全部'}
                <span className="text-[10px] opacity-80">(无需选择)</span>
              </motion.button>
              )}
            </div>
            
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-sm text-slate-500">每页</span>
                <select
                  className="border rounded px-3 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400"
                  value={limit}
                  onChange={(e) => { setLimit(parseInt(e.target.value)); setNotification({ type: 'info', message: `每页 ${e.target.value} 条` }); }}
                  disabled={loading || actionLoading}
                >
                  {PAGE_SIZES.map(ps => <option key={ps} value={ps}>{ps}</option>)}
                </select>
              </div>
              <div className="text-sm text-slate-500">
                第 {page}/{totalPages} 页
              </div>
            </div>
            {scope === 'system' && (
              <p className="text-xs text-slate-500">
                系统内部服务会话按「组件名:用途:标识」命名，同组件自动排在一起；每次言论审查都是独立会话，不复用上一轮对话。
              </p>
            )}
          </div>

          {/* 用户列表 */}
          {loading ? (
            <UnifiedLoadingSpinner 
              size="md" 
              text="正在加载用户列表..." 
              className="py-8"
            />
          ) : (
            <div className="space-y-3">
              {users.length === 0 ? (
                <div className="text-center py-8 text-slate-500">
                  <FaUsers className="w-12 h-12 mx-auto mb-4 text-slate-300" />
                  {scope === 'system' ? '暂无系统内部服务会话' : '暂无用户数据'}
                </div>
              ) : (
                <>
                  {/* 全选和批量删除 */}
                  {canWrite && (
                  <div className="flex items-center justify-between p-3 bg-slate-50/80 rounded-2xl border">
                    <div className="flex items-center gap-3">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          className="w-4 h-4"
                          checked={selectAll}
                          onChange={toggleSelectAll}
                          disabled={actionLoading}
                        />
                        <span className="text-sm font-medium text-slate-700">全选</span>
                      </label>
                      {selectedUserIds.length > 0 && (
                        <span className="text-sm text-blue-600">已选择 {selectedUserIds.length} 个用户</span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <motion.button
                        className="px-3 py-1 bg-blue-500 text-white rounded text-sm hover:bg-blue-600 transition flex items-center gap-1"
                        onClick={async () => {
                          try {
                            const userIdsText = selectedUserIds.join('\n');
                            await navigator.clipboard.writeText(userIdsText);
                            setNotification({ type: 'success', message: `已复制 ${selectedUserIds.length} 个用户ID` });
                          } catch (err) {
                            setNotification({ type: 'error', message: '复制失败' });
                          }
                        }}
                        disabled={selectedUserIds.length === 0 || actionLoading}
                        whileTap={{ scale: 0.95 }}
                        title="复制选中的用户ID列表"
                      >
                        <FaCopy className="text-xs" />
                        复制ID
                      </motion.button>
                      <motion.button
                        className="inline-flex items-center gap-1 rounded-2xl bg-rose-600 px-3 py-1 text-sm font-semibold text-white transition hover:bg-rose-700"
                        onClick={handleBatchDelete}
                        disabled={selectedUserIds.length === 0 || actionLoading}
                        whileTap={{ scale: 0.95 }}
                      >
                        <FaTrash className="text-xs" />
                        批量删除
                      </motion.button>
                    </div>
                  </div>
                  )}
                  {users.map((u, idx) => (
                    <motion.div
                      key={u.userId}
                      className="p-4 border border-slate-200 rounded-2xl hover:bg-slate-50/80 transition-colors"
                      initial={{ opacity: 0, x: -20 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ duration: 0.3, delay: 0.1 * idx }}
                      whileHover={{ backgroundColor: '#f0f9ff' }}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center gap-3 min-w-0">
                        <div className="flex items-center gap-3">
                          {canWrite && (
                          <input
                            type="checkbox"
                            className="w-4 h-4"
                            checked={selectedUserIds.includes(u.userId)}
                            onChange={() => toggleSelectUser(u.userId)}
                            disabled={actionLoading}
                          />
                          )}
                          <div className="flex-1 min-w-0 max-w-full">
                            <div className="flex items-center gap-2 mb-2 flex-wrap">
                              {u.kind === 'system' ? (
                                <FaCode className="text-slate-500 flex-shrink-0" aria-hidden />
                              ) : (
                                <FaUser className="text-blue-500 flex-shrink-0" />
                              )}
                              {u.kind === 'system' ? (
                                <span className="font-medium text-slate-800 truncate max-w-64" title={u.name || u.userId}>
                                  {conversationDisplayName(u)}
                                </span>
                              ) : (
                                <span className="font-medium text-slate-800 truncate max-w-32" title={u.userId}>
                                  {u.userId.length > 24 ? `${u.userId.slice(0, 20)}...${u.userId.slice(-4)}` : u.userId}
                                </span>
                              )}
                              {u.kind === 'system' && u.componentLabel && (
                                <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs text-slate-700">
                                  {u.componentLabel}
                                </span>
                              )}
                              <button
                                className="p-1 text-slate-400 hover:text-blue-600 transition-colors"
                                onClick={async () => {
                                  try {
                                    await navigator.clipboard.writeText(u.userId);
                                    setNotification({ type: 'success', message: '用户ID已复制' });
                                  } catch (err) {
                                    setNotification({ type: 'error', message: '复制失败' });
                                  }
                                }}
                                title="复制用户ID"
                              >
                                <FaCopy className="w-3 h-3" />
                              </button>
                            </div>
                            <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-sm text-slate-600">
                              <div className="flex items-center gap-1">
                                <FaComments className="text-emerald-500" aria-hidden />
                                <span>{u.total} 条消息</span>
                              </div>
                              <div className="flex items-center gap-1">
                                <FaClock className="text-orange-500" />
                                <span>{formatTs(u.updatedAt)}</span>
                              </div>
                            </div>
                          </div>
                        </div>
                        <div className="flex gap-2 flex-shrink-0">
                          <motion.button
                            className="px-3 py-1 bg-sky-500 text-white rounded text-sm hover:bg-sky-600 transition flex items-center gap-1"
                            onClick={() => onSelectUser(u)}
                            disabled={actionLoading}
                            whileTap={{ scale: 0.95 }}
                          >
                            <FaEye className="text-xs" />
                            查看
                          </motion.button>
                          {canWrite && (
                          <motion.button
                            className="inline-flex items-center gap-1 rounded-2xl bg-rose-600 px-3 py-1 text-sm font-semibold text-white transition hover:bg-rose-700"
                            onClick={() => onDeleteUser(u)}
                            disabled={actionLoading}
                            whileTap={{ scale: 0.95 }}
                          >
                            <FaTrash className="text-xs" />
                            删除
                          </motion.button>
                          )}
                        </div>
                      </div>
                    </motion.div>
                  ))}
                </>
              )}
            </div>
          )}

          {/* 分页控制 */}
          {users.length > 0 && (
            <div className="flex items-center justify-between mt-6 pt-4 border-t border-slate-200">
              <motion.button
                className="px-4 py-2 border border-slate-300 rounded-2xl disabled:opacity-50 disabled:cursor-not-allowed hover:bg-slate-50/80 transition flex items-center gap-2"
                disabled={page <= 1 || actionLoading}
                onClick={async () => { await fetchUsers(page - 1); setNotification({ type: 'info', message: `已切换到第 ${page - 1} 页` }); }}
                whileTap={{ scale: 0.95 }}
              >
                <FaChevronLeft className="text-xs" />
                上一页
              </motion.button>
              <motion.button
                className="px-4 py-2 border border-slate-300 rounded-2xl disabled:opacity-50 disabled:cursor-not-allowed hover:bg-slate-50/80 transition flex items-center gap-2"
                disabled={page >= totalPages || actionLoading}
                onClick={async () => { await fetchUsers(page + 1); setNotification({ type: 'info', message: `已切换到第 ${page + 1} 页` }); }}
                whileTap={{ scale: 0.95 }}
              >
                下一页
                <FaChevronRight className="text-xs" />
              </motion.button>
            </div>
          )}
        </motion.div>

        {/* Right: Selected user's history */}
        <motion.div
          className={cn(studioModalCardClassName)}
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, delay: 0.2 }}
        >
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-semibold text-slate-800 flex items-center gap-2">
              <FaHistory className="text-lg text-blue-500" />
              用户历史
            </h3>
            {history.length > 0 && (
              <motion.button
                className="inline-flex items-center gap-1 rounded-2xl bg-emerald-600 px-3 py-1 text-sm font-semibold text-white transition hover:bg-emerald-700"
                onClick={async () => {
                  try {
                    const allMessages = history.map(m => 
                      `[${m.role === 'user' ? '用户' : '助手'}] ${formatTs(m.timestamp)}\n${m.message}\n`
                    ).join('\n---\n\n');
                    await navigator.clipboard.writeText(allMessages);
                    setNotification({ type: 'success', message: `已复制 ${history.length} 条消息内容` });
                  } catch (err) {
                    setNotification({ type: 'error', message: '复制失败' });
                  }
                }}
                disabled={actionLoading}
                whileTap={{ scale: 0.95 }}
                title="复制所有消息内容"
              >
                <FaCopy className="text-xs" />
                复制全部
              </motion.button>
            )}
            {selectedUser && (
              <div className="flex items-center gap-2 text-sm text-slate-500 truncate max-w-48">
                <span title={selectedUser.userId} className="truncate">
                  {conversationDisplayName(selectedUser).length > 32 ? `${conversationDisplayName(selectedUser).slice(0, 28)}...` : conversationDisplayName(selectedUser)} · 共 {hTotal} 条
                </span>
                <button
                  className="p-1 text-slate-400 hover:text-blue-600 transition-colors flex-shrink-0"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(selectedUser.userId);
                      setNotification({ type: 'success', message: '用户ID已复制' });
                    } catch (err) {
                      setNotification({ type: 'error', message: '复制失败' });
                    }
                  }}
                  title="复制用户ID"
                >
                  <FaCopy className="w-3 h-3" />
                </button>
              </div>
            )}
          </div>

          {!selectedUser ? (
            <div className="text-center py-12 text-slate-500">
              <FaHistory className="w-12 h-12 mx-auto mb-4 text-slate-300" />
              <p>请选择左侧用户以查看详情</p>
            </div>
          ) : (
            <>
              {/* 分页控制 */}
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <span className="text-sm text-slate-500">每页</span>
                  <select
                    className="border rounded px-3 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400"
                    value={hLimit}
                    onChange={(e) => { setHLimit(parseInt(e.target.value)); fetchHistory(selectedUser.userId, 1, true); }}
                    disabled={actionLoading}
                  >
                    {PAGE_SIZES.map(ps => <option key={ps} value={ps}>{ps}</option>)}
                  </select>
                </div>
                <div className="text-sm text-slate-500">
                  第 {hPage}/{hTotalPages} 页
                </div>
              </div>

              {/* 历史记录列表 */}
              <div className="space-y-3 max-h-[60vh] overflow-y-auto">
                {hLoading ? (
                  <UnifiedLoadingSpinner 
                    size="sm" 
                    text="正在加载历史记录..." 
                    className="py-4"
                  />
                ) : history.length === 0 ? (
                  <div className="text-center py-8 text-slate-500">
                    <FaComments className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                    暂无消息
                  </div>
                ) : (
                  history.map((m, idx) => (
                    <motion.div
                      key={m.id}
                      className={cn(studioSubPanelClassName, "border")}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.3, delay: 0.05 * idx }}
                    >
                      <div className="flex items-center justify-between text-xs text-slate-500 mb-2">
                        <div className="flex items-center gap-2 min-w-0 flex-1 max-w-full">
                          <span className={`px-2 py-1 rounded-full text-xs font-medium flex-shrink-0 ${
                            m.role === 'user' 
                              ? 'bg-blue-100 text-blue-800' 
                              : 'bg-emerald-100 text-emerald-800'
                          }`}>
                            {m.role === 'user' ? '用户' : '助手'}
                          </span>
                          <span className="truncate max-w-32">{formatTs(m.timestamp)}</span>
                        </div>
                        <div className="flex items-center gap-1 ml-2 flex-shrink-0">
                          <span className="font-mono text-[10px] text-slate-400 truncate max-w-28" title={m.id}>
                            {m.id.length > 16 ? `${m.id.slice(0, 12)}...${m.id.slice(-4)}` : m.id}
                          </span>
                          <button
                            className="p-1 text-slate-400 hover:text-blue-600 transition-colors"
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(m.id);
                                setNotification({ type: 'success', message: '消息ID已复制' });
                              } catch (err) {
                                setNotification({ type: 'error', message: '复制失败' });
                              }
                            }}
                            title="复制消息ID"
                          >
                            <FaCopy className="w-2 h-2" />
                          </button>
                        </div>
                      </div>
                      <div className="relative overflow-x-hidden">
                        <MarkdownRenderer 
                          content={m.message} 
                          density="compact"
                          controls={{
                            showCopy: true,
                            showSourceToggle: true,
                            showExpandToggle: true,
                            defaultExpanded: false,
                            collapsedHeight: 300,
                          }}
                          className="bg-slate-50/80 p-3 rounded-2xl border"
                          onContentCopy={(success) => {
                            setNotification({ type: success ? 'success' : 'error', message: success ? '消息内容已复制' : '复制失败' });
                          }}
                          onCodeCopy={(success) => {
                            if (success) {
                              setNotification({ type: 'success', message: '代码已复制' });
                            } else {
                              setNotification({ type: 'error', message: '复制失败' });
                            }
                          }}
                        />
                        {m.role === 'assistant' && m.aiErrorDetails && (
                          <AiErrorDetailsPanel diagnostics={m.aiErrorDetails} />
                        )}
                      </div>
                    </motion.div>
                  ))
                )}
              </div>

              {/* 历史记录分页控制 */}
              {history.length > 0 && (
                <div className="flex items-center justify-between mt-4 pt-4 border-t border-slate-200">
                  <motion.button
                    className="px-4 py-2 border border-slate-300 rounded-2xl disabled:opacity-50 disabled:cursor-not-allowed hover:bg-slate-50/80 transition flex items-center gap-2"
                    disabled={hPage <= 1 || actionLoading}
                    onClick={async () => { await fetchHistory(selectedUser.userId, hPage - 1); setNotification({ type: 'info', message: `已切换到第 ${hPage - 1} 页` }); }}
                    whileTap={{ scale: 0.95 }}
                  >
                    <FaChevronLeft className="text-xs" />
                    上一页
                  </motion.button>
                  <motion.button
                    className="px-4 py-2 border border-slate-300 rounded-2xl disabled:opacity-50 disabled:cursor-not-allowed hover:bg-slate-50/80 transition flex items-center gap-2"
                    disabled={hPage >= hTotalPages || actionLoading}
                    onClick={async () => { await fetchHistory(selectedUser.userId, hPage + 1); setNotification({ type: 'info', message: `已切换到第 ${hPage + 1} 页` }); }}
                    whileTap={{ scale: 0.95 }}
                  >
                    下一页
                    <FaChevronRight className="text-xs" />
                  </motion.button>
                </div>
              )}
            </>
          )}
        </motion.div>
      </div>
    </motion.div>
  );
};

export default LibreChatAdminPage;

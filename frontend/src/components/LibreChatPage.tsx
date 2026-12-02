import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { motion } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import {
  FaPaperPlane,
  FaDownload,
  FaTrash,
  FaEdit,
  FaRedo,
  FaHistory,
  FaUser,
  FaRobot,
  FaInfoCircle,
  FaEnvelope,
  FaChevronLeft,
  FaChevronRight,
  FaEye,
  FaEyeSlash
} from 'react-icons/fa';
import MarkdownRenderer from './MarkdownRenderer';
import getApiBaseUrl from '../api';
import { useAuth } from '../hooks/useAuth';
import { isAdminRole } from '../utils/rbac';
import type { AiErrorDetails } from '../types/aiDiagnostics';
import { parseAiErrorDetails } from '../utils/aiDiagnostics';
import { AiErrorDetailsPanel } from './AiErrorDetailsPanel';
import { useNotification } from './Notification';
import AlertModal from './AlertModal';
import ConfirmModal from './ConfirmModal';
import PromptModal from './PromptModal';
import { UnifiedLoadingSpinner } from './LoadingSpinner';
import { LibreChatContext, LibreChatContextValue } from './LibreChatContext';
import { LibreChatRealtimeDialog } from './LibreChatRealtimeDialog';
import { LibreChatQuotaBadge, LibreChatQuotaPanel } from './LibreChatQuotaIndicator';
import { StudioEmptyState, StudioErrorState } from './studioFeedback';
import { parseLibreChatQuota, type LibreChatQuotaView } from '../api/librechatQuota';
import { useLibreChatQuota } from '../hooks/useLibreChatQuota';
import { getBackendErrorMessage } from '../utils/backendError';
import {
  InfoBadge,
  InfoPanel,
  InfoQueryHero,
  InfoQueryShell,
  InfoSectionTitle,
  studioFieldClassName,
  studioPrimaryButtonClassName,
  studioSecondaryButtonClassName,
  studioSurfaceClassName,
  studioTileClassName,
} from './studioTheme';

const librePanelClass = studioSurfaceClassName;
const libreTileClass = studioTileClassName;
const libreInputClass = studioFieldClassName;
const librePrimaryButtonClass = studioPrimaryButtonClassName;
const libreGhostButtonClass = studioSecondaryButtonClassName;

// 将英文标点符号替换为中文标点符号
function convertToChinesePunctuation(text: string): string {
  if (!text) return text;
  return text
    .replace(/\.\.\./g, '…')
    .replace(/,/g, '，')
    .replace(/!/g, '！')
    .replace(/\?/g, '？')
    .replace(/:/g, '：')
    .replace(/;/g, '；')
    .replace(/\[/g, '【')
    .replace(/\]/g, '】')
    .replace(/\{/g, '｛')
    .replace(/\}/g, '｝')
    .replace(/'/g, '’')
    .replace(/\./g, '。');
}

// 兼容部分模型返回的 <think> 思考内容与孤立 </think> 标签
function sanitizeAssistantText(text: string): string {
  if (!text) return text;
  try {
    // 保护数学公式，避免处理其中的换行符
    let processedText = text;

    // 临时替换数学公式，避免被后续处理影响
    const mathBlocks: string[] = [];
    processedText = processedText.replace(/\$\$([\s\S]*?)\$\$/g, (match, content) => {
      mathBlocks.push(match);
      return `__MATH_BLOCK_${mathBlocks.length - 1}__`;
    });

    processedText = processedText.replace(/\$([^$\n]*?)\$/g, (match, content) => {
      mathBlocks.push(match);
      return `__MATH_INLINE_${mathBlocks.length - 1}__`;
    });

    // 处理非数学公式部分
    processedText = processedText
      // 移除完整的 <think ...>...</think> 段落（允许属性，跨行）
      .replace(/<think\b[^>]*>[\s\S]*?<\/?think>/gi, '')
      // 兜底：去掉可能残留的起止标签（含空白）
      .replace(/<\/?\s*think\b[^>]*>/gi, '')
      // 去除常见的可视化标记行（如"已深度思考"/"深度思考"/"Deep Thinking"开头的行）
      .replace(/^\s*(已深度思考|深度思考|Deep\s*Thinking)\b.*$/gmi, '')
      // 折叠多余空行（仅在非数学公式部分）
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    // 恢复数学公式
    mathBlocks.forEach((block, index) => {
      processedText = processedText.replace(`__MATH_BLOCK_${index}__`, block);
      processedText = processedText.replace(`__MATH_INLINE_${index}__`, block);
    });

    return processedText;
  } catch {
    return text;
  }
}

// React 19: TypeScript 类型定义
interface RequestBody {
  message?: string;
  messageId?: string;
}

interface HistoryMessage {
  id?: string;
  role?: string;
  message?: string;
  content?: string;
  timestamp?: string;
  createdAt?: string;
}

// 导出当前页为 TXT
function downloadTextFile(filename: string, content: string) {
  // Ensure UTF-8 with BOM so Windows Notepad detects encoding correctly
  const utf8Content = content.startsWith('\uFEFF') ? content : '\uFEFF' + content;
  const blob = new Blob([utf8Content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

interface LatestRecord {
  update_time?: string;
  image_url?: string;
  update_time_shanghai?: string;
}

interface HistoryItem {
  id?: string; // 可选：后端如返回则支持按消息删除
  role: 'user' | 'assistant' | string;
  content: string;
  message?: string;
  timestamp?: string;
  createdAt?: string;
  aiErrorDetails?: AiErrorDetails;
}

interface HistoryResponse {
  history: HistoryItem[];
  total: number;
  currentPage: number;
  totalPages: number;
  limit?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function readNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function normalizeHistoryItem(value: unknown): HistoryItem | null {
  if (!isRecord(value)) return null;

  const message = readString(value.message);
  const content = readString(value.content);
  return {
    id: readString(value.id),
    role: readString(value.role) || 'user',
    message,
    content: message || content || '',
    timestamp: readString(value.timestamp),
    createdAt: readString(value.timestamp) || readString(value.createdAt),
    aiErrorDetails: parseAiErrorDetails(value.aiErrorDetails),
  };
}

function parseHistoryResponse(data: unknown, fallbackPage: number): HistoryResponse {
  const payload = isRecord(data) ? data : {};
  const history = Array.isArray(payload.history)
    ? payload.history.map(normalizeHistoryItem).filter((item): item is HistoryItem => Boolean(item))
    : [];

  return {
    history,
    total: readNumber(payload.total) || 0,
    currentPage: readNumber(payload.currentPage) || fallbackPage,
    totalPages: readNumber(payload.totalPages) || 1,
  };
}

interface LibreChatFailure {
  message: string;
  quota: LibreChatQuotaView | null;
}

/**
 * 读一次失败响应：既拿用户文案，也把后端内联的额度视图带走（超额/暂停的 403 会带 quota）。
 * 响应体只能读一次，所以需要额度的调用方一律走这里，不要再调 readLibreChatError。
 */
async function readLibreChatFailure(response: Response, fallback: string): Promise<LibreChatFailure> {
  try {
    const data = await response.clone().json();
    const quota = parseLibreChatQuota(data?.quota);
    if (typeof data?.error === 'string' && data.error.trim()) return { message: data.error, quota };
    if (typeof data?.message === 'string' && data.message.trim()) return { message: data.message, quota };
    return { message: fallback, quota };
  } catch {
    try {
      const text = await response.text();
      if (text.trim()) return { message: text.trim(), quota: null };
    } catch {
      // Ignore unreadable response bodies and use the fallback below.
    }
  }
  return { message: fallback, quota: null };
}

async function readLibreChatError(response: Response, fallback: string): Promise<string> {
  return (await readLibreChatFailure(response, fallback)).message;
}

function getErrorMessage(error: unknown, fallback: string): string {
  return getBackendErrorMessage(error, fallback);
}

const LibreChatPage: React.FC = () => {
  const { user, isAuthenticated, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const isAdmin = isAdminRole(user?.role);
  const { setNotification } = useNotification();

  // 为 LibreChat 页面添加豁免标记，避免完整性检查器误报
  useEffect(() => {
    // 在页面根元素添加豁免标记
    const rootElement = document.querySelector('#root') || document.body;
    if (rootElement) {
      rootElement.setAttribute('data-component', 'LibreChatPage');
      rootElement.setAttribute('data-page', 'librechat');
    }

    // 清理函数
    return () => {
      if (rootElement) {
        rootElement.removeAttribute('data-component');
        rootElement.removeAttribute('data-page');
      }
    };
  }, []);

  // 与后端 /api/libre-chat 上限一致（4096 字符）；真正的 token 计数在模型端完成（此处仅做输入侧保护）。
  const MAX_MESSAGE_LEN = 4096;
  const [message, setMessage] = useState('');

  // 站内其它页面（如「天时」知识卡）跳过来时带 `?ask=`：只预填输入框，不自动发送。
  // 自动发送会替用户做决定、也会绕过用户对本次提问的确认；预填把最后一步留给用户。
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const preset = new URLSearchParams(window.location.search).get('ask');
    if (!preset) return;
    const trimmed = preset.trim().slice(0, MAX_MESSAGE_LEN);
    if (trimmed) setMessage((current) => (current ? current : trimmed));
    // 只消费一次：避免刷新后反复覆盖用户自己输入的内容。
    const url = new URL(window.location.href);
    url.searchParams.delete('ask');
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');

  const [latest, setLatest] = useState<LatestRecord | null>(null);
  const [loadingLatest, setLoadingLatest] = useState(false);
  // F5-25 同源：镜像信息加载失败不能渲染成「暂无数据」，否则用户会把故障当成「本来就没有」。
  const [latestError, setLatestError] = useState<string | null>(null);
  const [initializing, setInitializing] = useState(false);

  const [history, setHistory] = useState<HistoryResponse | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  // F5-25：加载失败不能把已有历史清空（那会被渲染成「暂无历史记录」）
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [limit] = useState(20);
  const [historyView, setHistoryView] = useState<'rendered' | 'source'>('rendered');
  const [streaming, setStreaming] = useState(false);
  const [streamContent, setStreamContent] = useState('');
  // 批量操作：选中的消息ID
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // 单次实时对话框状态（与 WebhookEventsManager 模态对齐样式）
  const [rtOpen, setRtOpen] = useState(false);
  const [rtMessage, setRtMessage] = useState('');
  const [rtSending, setRtSending] = useState(false);
  const [rtStreaming, setRtStreaming] = useState(false);
  const [rtStreamContent, setRtStreamContent] = useState('');
  const [rtError, setRtError] = useState('');
  const [rtHistory, setRtHistory] = useState<HistoryItem[]>([]);
  // 持有实时对话的本地流式 interval，便于关闭对话框或卸载时清理
  const rtIntervalRef = useRef<number | null>(null);
  // F5-03：实时对话的在途请求，关闭对话框时用它中止（发送中即「取消生成」）
  const rtAbortRef = useRef<AbortController | null>(null);
  // 组件挂载追踪，避免在卸载后设置状态
  const isMountedRef = useRef(true);
  // 初始化状态追踪，使用ref避免useCallback依赖项循环
  const initializingRef = useRef(false);

  // G12-16：主路径假流式打字机的 interval 句柄（SSE 完成 / 卸载 / catch 统一清理）
  const streamTimerRef = useRef<number | null>(null);
  // G12-17：历史兜底轮询（慢速 setTimeout 链 + AbortController 串行化）
  const historyPollAbortRef = useRef<AbortController | null>(null);
  const historyPollTimeoutRef = useRef<number | null>(null);
  // G12-18：SSE 重连退避（3s → 6s → … 封顶 60s，超过上限后停止自动重连）
  const sseRetryDelayRef = useRef(3000);
  const sseRetryCountRef = useRef(0);
  const sseRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 自定义弹窗状态
  const [alertModal, setAlertModal] = useState<{ open: boolean; title?: string; message: string; type?: 'warning' | 'danger' | 'info' | 'success' }>({ open: false, message: '' });
  const [confirmModal, setConfirmModal] = useState<{ open: boolean; title?: string; message: string; onConfirm: () => void; type?: 'warning' | 'danger' | 'info' }>({ open: false, message: '', onConfirm: () => { } });
  const [promptModal, setPromptModal] = useState<{ open: boolean; title?: string; message?: string; placeholder?: string; defaultValue?: string; codeEditor?: boolean; language?: string; maxLength?: number; onConfirm: (value: string) => void }>({ open: false, message: '', onConfirm: () => { } });

  const apiBase = useMemo(() => getApiBaseUrl(), []);

  // 今日额度：登录态就绪后读一次，之后由发送/重试响应与 SSE 完成事件更新（见 useLibreChatQuota）。
  const {
    quota,
    loading: quotaLoading,
    error: quotaError,
    refresh: refreshQuota,
    applyQuota,
  } = useLibreChatQuota(!authLoading && isAuthenticated);

  // 统一的页面初始化函数，避免竞态条件
  const initializePage = useCallback(async () => {
    // 防止重复初始化（使用ref避免依赖项循环）
    if (initializingRef.current) {
      return;
    }

    try {
      initializingRef.current = true;
      setInitializing(true);

      // 并行获取数据，但等待完成后再更新状态
      const results = await Promise.allSettled([
        fetchLatest(),
        fetchHistory(1)
      ]);

      // 只在组件仍然挂载时设置通知
      if (!isMountedRef.current) return;

      // 根据结果设置通知
      const failures = results.filter(r => r.status === 'rejected');
      if (failures.length === 0) {
        setNotification({ type: 'success', message: '数据加载成功' });
      } else {
        setNotification({ type: 'warning', message: '部分数据加载失败，请刷新重试' });
      }
    } catch {
      if (isMountedRef.current) {
        setNotification({ type: 'error', message: '初始化失败，请刷新页面' });
      }
    } finally {
      if (isMountedRef.current) {
        initializingRef.current = false;
        setInitializing(false);
      }
    }
  }, []);

  const fetchLatest = async () => {
    try {
      setLoadingLatest(true);
      setLatestError(null);
      // 登录态唯一数据源 /api/librechat/lc（返回 update_time + image_url）；无记录为 null。
      const res = await fetch(`${apiBase}/api/librechat/lc`, { credentials: 'include' });
      if (!res.ok) {
        setLatest(null);
        setLatestError('版本信息加载失败，请稍后重试。');
        return;
      }
      setLatest((await res.json()) as LatestRecord);
    } catch {
      setLatest(null);
      setLatestError('版本信息加载失败，请检查网络后重试。');
    } finally {
      setLoadingLatest(false);
    }
  };

  // 受控输入：限制长度
  const onChangeMessage = (val: string) => {
    const next = val.length > MAX_MESSAGE_LEN ? val.slice(0, MAX_MESSAGE_LEN) : val;
    setMessage(next);
    if (next.length >= MAX_MESSAGE_LEN) setSendError(`已达到上限，将自动截断发送（${MAX_MESSAGE_LEN} 字符）`);
    else if (sendError) setSendError('');
  };
  const onChangeRtMessage = (val: string) => {
    const next = val.length > MAX_MESSAGE_LEN ? val.slice(0, MAX_MESSAGE_LEN) : val;
    setRtMessage(next);
    if (next.length >= MAX_MESSAGE_LEN) setRtError(`已达到上限，将自动截断发送（${MAX_MESSAGE_LEN} 字符）`);
    else if (rtError) setRtError('');
  };

  // 勾选切换
  const toggleSelect = (id?: string) => {
    if (!id) {
      setNotification({ type: 'warning', message: '无法选择此消息' });
      return;
    }
    setSelectedIds((prev) => {
      const newIds = prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id];
      if (newIds.length > prev.length) {
        setNotification({ type: 'info', message: '已选择消息' });
      } else {
        setNotification({ type: 'info', message: '已取消选择消息' });
      }
      return newIds;
    });
  };

  // 批量删除
  const handleBatchDelete = async () => {
    if (selectedIds.length === 0) {
      setNotification({ type: 'warning', message: '请先选择要删除的消息' });
      return;
    }
    setConfirmModal({
      open: true,
      title: '确认批量删除',
      message: `确定批量删除选中的 ${selectedIds.length} 条消息吗？`,
      type: 'danger',
      onConfirm: async () => {
        try {
          setNotification({ type: 'info', message: '正在批量删除消息...' });
          const res = await fetch(`${apiBase}/api/librechat/messages`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ messageIds: selectedIds })
          });
          if (res.ok) {
            setSelectedIds([]);
            setNotification({ type: 'success', message: `已删除 ${selectedIds.length} 条消息` });
            await fetchHistory(page);
          } else {
            setNotification({ type: 'error', message: '批量删除失败' });
          }
        } catch (e: unknown) {
          const errorMessage = e instanceof Error ? e.message : '批量删除失败';
          setNotification({ type: 'error', message: errorMessage });
        }
      }
    });
  };

  // 编辑消息
  const handleEdit = async (id?: string, current?: string) => {
    if (!id) {
      setNotification({ type: 'warning', message: '无法编辑此消息' });
      return;
    }
    setPromptModal({
      open: true,
      title: '编辑消息',
      message: '请输入新的消息内容：',
      placeholder: '请输入消息内容',
      defaultValue: current || '',
      codeEditor: true,
      language: 'auto',
      maxLength: MAX_MESSAGE_LEN,
      onConfirm: async (content: string) => {
        if (!content.trim()) {
          setNotification({ type: 'warning', message: '消息内容不能为空' });
          return;
        }
        try {
          setNotification({ type: 'info', message: '正在修改消息...' });
          const res = await fetch(`${apiBase}/api/librechat/message`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ messageId: id, content })
          });
          if (res.ok) {
            setNotification({ type: 'success', message: '消息修改成功' });
            await fetchHistory(page);
          } else {
            setNotification({ type: 'error', message: '修改失败' });
          }
        } catch (e: unknown) {
          const errorMessage = e instanceof Error ? e.message : '修改失败';
          setNotification({ type: 'error', message: errorMessage });
        }
      }
    });
  };

  // 重试助手消息（携带上下文，覆盖原消息）
  const handleRetry = async (id?: string) => {
    if (!id) {
      setNotification({ type: 'warning', message: '无法重试此消息' });
      return;
    }
    try {
      setNotification({ type: 'info', message: '正在重试AI回复...' });
      const requestBody: RequestBody = { messageId: id };

      const res = await fetch(`${apiBase}/api/librechat/retry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(requestBody)
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        applyQuota(parseLibreChatQuota(data?.quota));
        setNotification({ type: 'success', message: 'AI回复重试成功' });
        await fetchHistory(page);
      } else {
        const failure = await readLibreChatFailure(res, '重试失败');
        applyQuota(failure.quota);
        setNotification({ type: 'error', message: failure.message });
      }
    } catch (e: unknown) {
      const errorMessage = getErrorMessage(e, '重试失败');
      setNotification({ type: 'error', message: errorMessage });
    }
  };

  const refreshHistory = () => {
    setNotification({ type: 'info', message: '正在刷新历史记录...' });
    fetchHistory(page);
  };

  const exportCurrentPage = async () => {
    if (!history || !history.history || history.history.length === 0) {
      setNotification({ type: 'warning', message: '当前页无历史记录可导出' });
      return;
    }
    try {
      setNotification({ type: 'info', message: '正在导出当前页历史记录...' });
      const now = new Date();
      const dateStr = now.toISOString().slice(0, 10);
      const header = `LibreChat 历史导出（当前页）\n导出时间：${now.toLocaleString()}\n总条数：${history.history.length}\n\n`;
      const lines = history.history.map((m, idx) => {
        const role = m.role === 'user' ? '用户' : '助手';
        const content = m.role === 'user' ? m.content : sanitizeAssistantText(m.content);
        const ts = m.createdAt ? ` @ ${m.createdAt}` : '';
        return `#${idx + 1} 【${role}${ts}】\n${content}\n`;
      });
      const txt = header + lines.join('\n');
      downloadTextFile(`LibreChat_聊天历史_第${page}页_${dateStr}.txt`, txt);
      setNotification({ type: 'success', message: `已导出 ${history.history.length} 条历史记录` });
    } catch (e) {
      setNotification({ type: 'error', message: '导出历史记录失败' });
    }
  };

  // 导出全部历史（后端生成并返回TXT文件）
  const exportAll = async () => {
    try {
      setNotification({ type: 'info', message: '正在导出全部历史记录...' });
      const res = await fetch(`${apiBase}/api/librechat/export`, {
        method: 'GET',
        credentials: 'include',
      });
      if (!res.ok) {
        setNotification({ type: 'error', message: '导出失败，请稍后再试' });
        return;
      }
      // Try to normalize to UTF-8 with BOM for broad editor compatibility
      const originalBlob = await res.blob();
      let blob: Blob;
      try {
        const text = await originalBlob.text();
        const utf8Text = text.startsWith('\uFEFF') ? text : '\uFEFF' + text;
        blob = new Blob([utf8Text], { type: 'text/plain;charset=utf-8' });
      } catch {
        // Fallback: if not readable as text, keep original
        blob = originalBlob;
      }
      // 从响应头尝试获取文件名
      const cd = res.headers.get('Content-Disposition') || '';
      const match = /filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i.exec(cd || '');
      let filename = '';
      if (match) {
        filename = decodeURIComponent(match[1] || match[2] || '');
      }
      if (!filename) {
        const date = new Date().toISOString().slice(0, 10);
        filename = `LibreChat_历史_${date}.txt`;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setNotification({ type: 'success', message: '全部历史记录导出成功' });
    } catch (e) {
      setNotification({ type: 'error', message: '导出全部历史记录失败' });
    }
  };

  // 删除单条消息（需要后端返回 id）
  const handleDelete = async (id?: string) => {
    if (!id) {
      setNotification({ type: 'warning', message: '无法删除此消息' });
      return;
    }
    setConfirmModal({
      open: true,
      title: '确认删除',
      message: '确定删除该消息吗？',
      type: 'danger',
      onConfirm: async () => {
        try {
          setNotification({ type: 'info', message: '正在删除消息...' });
          const res = await fetch(`${apiBase}/api/librechat/messages`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ messageIds: [id] })
          });
          if (res.ok) {
            setNotification({ type: 'success', message: '消息删除成功' });
            await fetchHistory(page);
          } else {
            setNotification({ type: 'error', message: '删除失败，请稍后再试' });
          }
        } catch {
          setNotification({ type: 'error', message: '删除失败，请稍后再试' });
        }
      }
    });
  };

  const renderChatContent = (
    content: string,
    role: HistoryItem['role'],
    interactive = true,
  ) => {
    const normalized = role === 'user' ? content : sanitizeAssistantText(content);

    if (!interactive) {
      return (
        <MarkdownRenderer
          content={normalized}
          density="compact"
          onCodeCopy={(success) => {
            setNotification({ type: success ? 'success' : 'error', message: success ? '代码已复制' : '复制失败' });
          }}
        />
      );
    }

    return (
      <MarkdownRenderer
        content={normalized}
        density="compact"
        controls={{
          showCopy: true,
          showSourceToggle: true,
          showExpandToggle: true,
          defaultMode: historyView === 'source' ? 'source' : 'rendered',
          defaultExpanded: false,
          collapsedHeight: 520,
        }}
        onContentCopy={(success) => {
          setNotification({ type: success ? 'success' : 'error', message: success ? 'Markdown内容已复制到剪贴板' : '复制失败' });
        }}
        onCodeCopy={(success) => {
          setNotification({ type: success ? 'success' : 'error', message: success ? '代码已复制' : '复制失败' });
        }}
      />
    );
  };

  const fetchHistory = async (toPage = 1) => {
    try {
      setLoadingHistory(true);
      const params = new URLSearchParams({ page: String(toPage), limit: String(limit) });
      const url = `${apiBase}/api/librechat/history?${params.toString()}`;
      const res = await fetch(url, {
        credentials: 'include',
      });
      if (res.ok) {
        const data: unknown = await res.json();
        const mapped = parseHistoryResponse(data, toPage);
        setHistory(mapped);
        setHistoryError(null);
        setPage(toPage);
        if (mapped.history.length > 0) {
          setNotification({ type: 'success', message: `已加载 ${mapped.history.length} 条历史记录` });
        } else {
          setNotification({ type: 'info', message: '暂无历史记录' });
        }
      } else {
        const errorMessage = await readLibreChatError(res, '加载历史记录失败');
        setHistoryError(errorMessage);
        setNotification({ type: 'error', message: errorMessage });
      }
    } catch {
      setHistoryError('加载历史记录失败，请稍后再试');
      setNotification({ type: 'error', message: '加载历史记录失败，请稍后再试' });
    } finally {
      setLoadingHistory(false);
    }
  };

  // G12-16：清理假流式打字机计时器
  const stopStreamTimer = useCallback(() => {
    if (streamTimerRef.current !== null) {
      window.clearInterval(streamTimerRef.current);
      streamTimerRef.current = null;
    }
  }, []);

  // G12-17：取消历史兜底轮询（中断 in-flight 请求并清除调度）
  const cancelHistoryPoll = useCallback(() => {
    if (historyPollAbortRef.current) {
      historyPollAbortRef.current.abort();
      historyPollAbortRef.current = null;
    }
    if (historyPollTimeoutRef.current !== null) {
      window.clearTimeout(historyPollTimeoutRef.current);
      historyPollTimeoutRef.current = null;
    }
  }, []);

  const stopStreamingSession = useCallback(() => {
    stopStreamTimer();
    cancelHistoryPoll();
  }, [stopStreamTimer, cancelHistoryPoll]);

  // G12-17：独立的慢速兜底轮询（间隔 2s、最多 3 次、AbortController 串行化），
  // 用于检测后端是否已落库 assistant 回复；SSE message_completed 才是主路径。
  const runFallbackHistoryCheck = useCallback(() => {
    cancelHistoryPoll();
    let attempts = 0;
    const attemptOnce = () => {
      if (attempts >= 3) return;
      attempts++;
      const controller = new AbortController();
      historyPollAbortRef.current = controller;
      const params = new URLSearchParams({ page: '1', limit: '10' });
      fetch(`${apiBase}/api/librechat/history?${params.toString()}`, {
        credentials: 'include',
        signal: controller.signal,
      })
        .then(async (checkRes) => {
          if (historyPollAbortRef.current !== controller) return;
          let hasAssistantResponse = false;
          if (checkRes.ok) {
            const checkData: unknown = await checkRes.json();
            const historyArr = isRecord(checkData) && Array.isArray(checkData.history) ? checkData.history : [];
            hasAssistantResponse = historyArr.slice(0, 5).some((msg: HistoryMessage) => {
              const role = msg.role || 'user';
              const content = msg.message || msg.content || '';
              return role === 'assistant' && content.trim().length > 0;
            });
          }
          if (hasAssistantResponse) {
            historyPollAbortRef.current = null;
            stopStreamTimer();
            setStreaming(false);
            setStreamContent('');
            setNotification({ type: 'info', message: '检测到已有回复，正在刷新历史记录...' });
            fetchHistory(1);
            return;
          }
          historyPollAbortRef.current = null;
          historyPollTimeoutRef.current = window.setTimeout(attemptOnce, 2000);
        })
        .catch(() => {
          if (historyPollAbortRef.current === controller) historyPollAbortRef.current = null;
          historyPollTimeoutRef.current = window.setTimeout(attemptOnce, 2000);
        });
    };
    historyPollTimeoutRef.current = window.setTimeout(attemptOnce, 2000);
  }, [apiBase, cancelHistoryPoll, stopStreamTimer, setStreaming, setStreamContent, setNotification, fetchHistory]);

  const handleSend = async () => {
    setSendError('');
    if (sending || streaming) {
      setNotification({ type: 'warning', message: '正在处理中，请稍候...' });
      return;
    }
    const trimmedMessage = message.trim();
    if (!trimmedMessage) {
      setSendError('请输入消息内容');
      return;
    }

    // 自动截断超长消息
    let toSend = trimmedMessage;
    if (toSend.length > MAX_MESSAGE_LEN) {
      toSend = toSend.slice(0, MAX_MESSAGE_LEN);
      setSendError(`超出部分已自动截断（最大 ${MAX_MESSAGE_LEN} 字符）`);
      setNotification({ type: 'warning', message: `消息过长，已自动截断（最大 ${MAX_MESSAGE_LEN} 字符）` });
    }

    try {
      setSending(true);
      setStreaming(true);
      setStreamContent('');
      setNotification({ type: 'info', message: '正在发送消息...' });

      // 构建请求体
      const requestBody: RequestBody = { message: toSend };

      const res = await fetch(`${apiBase}/api/librechat/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(requestBody)
      });
      if (!res.ok) {
        const failure = await readLibreChatFailure(res, '发送消息失败');
        applyQuota(failure.quota);
        throw new Error(failure.message);
      }
      const data = await res.json();
      applyQuota(parseLibreChatQuota(data?.quota));
      const txtRaw: string = (data && typeof data.response === 'string') ? data.response : '';
      const txt = txtRaw;
      setMessage('');

      if (txt) {
        setNotification({ type: 'success', message: 'AI回复已收到，正在生成...' });
      }

      // 智能流式展示：按字符逐步显示，但避免渲染不完整的 Mermaid 代码
      if (txt) {
        let i = 0;
        stopStreamTimer();
        cancelHistoryPoll();
        const interval = window.setInterval(() => {
          i = i + Math.max(1, Math.floor(txt.length / 80)); // 自适应步长
          if (i >= txt.length) {
            setStreamContent(txt);
            stopStreamTimer();
            setStreaming(false);
            // 完成后刷新历史，确保刷新第一页
            setNotification({ type: 'success', message: '对话完成，正在刷新历史记录...' });
            setTimeout(() => {
              fetchHistory(1);
            }, 2000); // 增加延迟到2秒确保后端数据已保存
          } else {
            const partialContent = txt.slice(0, i);

            // 检查是否包含不完整的 Mermaid 代码块
            const mermaidBlocks = partialContent.match(/```mermaid[\s\S]*?```/g) || [];
            const hasIncompleteMermaid = mermaidBlocks.some(block => {
              const code = block.replace(/```mermaid\n?/, '').replace(/```$/, '');
              const trimmed = code.trim();

              // 检查是否包含基本的 Mermaid 语法结构
              const hasGraphKeyword = /^(graph|flowchart|sequenceDiagram|classDiagram|stateDiagram|erDiagram|journey|gantt|pie|gitgraph|mindmap|timeline|zenuml|sankey)/i.test(trimmed);
              const hasEndMarker = /end\s*$/i.test(trimmed) || /}\s*$/i.test(trimmed) || /\)\s*$/i.test(trimmed);
              const hasBalancedBraces = (trimmed.match(/\{/g) || []).length === (trimmed.match(/\}/g) || []).length;
              const hasBalancedParens = (trimmed.match(/\(/g) || []).length === (trimmed.match(/\)/g) || []).length;

              // 对于简单的图表，不要求必须有结束标记
              const isSimpleChart = /^(pie|gantt|gitgraph|mindmap|timeline)/i.test(trimmed);

              return hasGraphKeyword && !(isSimpleChart || hasBalancedBraces || hasBalancedParens);
            });

            // 如果包含不完整的 Mermaid 代码，显示提示而不是渲染
            if (hasIncompleteMermaid) {
              const processedContent = partialContent.replace(/```mermaid[\s\S]*?```/g, (match) => {
                return match.replace(/```mermaid\n?/, '```mermaid\n[等待图表完成...]\n');
              });
              setStreamContent(processedContent);
            } else {
              setStreamContent(partialContent);
            }
          }
        }, 30);
        streamTimerRef.current = interval;
        // G12-17：删除 150ms/次 的高频历史轮询，改为独立的慢速兜底（2s 间隔、最多 3 次）
        runFallbackHistoryCheck();
      } else {
        setStreaming(false);
        setNotification({ type: 'warning', message: 'AI未返回有效回复，正在刷新历史记录...' });
        // 即使没有回复内容，也要刷新历史记录
        setTimeout(() => {
          fetchHistory(1);
        }, 500);
      }
    } catch (error) {
      const errorMessage = getErrorMessage(error, '发送失败，请稍后再试');
      stopStreamingSession();
      setSendError(errorMessage);
      setStreaming(false);
      setNotification({ type: 'error', message: errorMessage });
    } finally {
      setSending(false);
    }
  };

  const handleClear = async () => {
    try {
      setNotification({ type: 'info', message: '正在清除历史记录...' });

      const res = await fetch(`${apiBase}/api/librechat/clear`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({})
      });

      if (res.ok) {
        await res.json().catch(() => ({}));
        setNotification({ type: 'success', message: '历史记录已清除' });

        // 清除本地状态
        setHistory(null);
        setSelectedIds([]);

        // 重新获取历史记录（应该为空）
        await fetchHistory(1);
      } else {
        const errorData = await res.json().catch(() => ({}));
        setNotification({ type: 'error', message: errorData.error || '清除历史记录失败' });
      }
    } catch {
      setNotification({ type: 'error', message: '清除历史记录失败，请稍后再试' });
    }
  };

  // 移除重复的初始化逻辑，避免与下面的初始化 useEffect 产生冲突

  // 组件卸载时，确保清理实时流式 interval 和 SSE 连接，避免遗留计时器导致状态异常
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      // G12-16：清理主路径假流式计时器与历史兜底轮询
      stopStreamingSession();
      if (rtIntervalRef.current) {
        clearInterval(rtIntervalRef.current);
        rtIntervalRef.current = null;
      }
      // G12-18：清理 SSE 重连计时器
      if (sseRetryTimerRef.current !== null) {
        clearTimeout(sseRetryTimerRef.current);
        sseRetryTimerRef.current = null;
      }
      // 清理SSE连接
      if (sseRef.current) {
        sseRef.current.close();
        sseRef.current = null;
      }
    };
  }, []);

  // 登录态就绪后统一初始化，避免竞态条件
  useEffect(() => {
    if (authLoading || !isAuthenticated) return;
    initializePage();
  }, [authLoading, isAuthenticated, initializePage]);

  // 打开/关闭单次实时对话框
  const openRealtimeDialog = () => {
    // 清理可能遗留的 interval
    if (rtIntervalRef.current) {
      clearInterval(rtIntervalRef.current);
      rtIntervalRef.current = null;
    }
    setRtError('');
    setRtMessage('');
    setRtStreamContent('');
    setRtStreaming(false); setRtSending(false);
    setRtHistory([]);
    setRtOpen(true);
  };
  const closeRealtimeDialog = () => {
    rtAbortRef.current?.abort();
    rtAbortRef.current = null;
    if (rtIntervalRef.current) { clearInterval(rtIntervalRef.current); rtIntervalRef.current = null; }
    setRtStreaming(false); setRtSending(false);
    setRtOpen(false);
  };

  // 对话框内发送（实时，支持上下文）
  const handleRealtimeSend = async () => {
    setRtError('');
    if (rtSending || rtStreaming) {
      setNotification({ type: 'warning', message: '正在处理中，请稍候...' });
      return; // 避免并发发送
    }
    if (!rtMessage.trim()) {
      setNotification({ type: 'warning', message: '请输入消息内容' });
      return;
    }

    // 自动截断超长消息
    let toSend = rtMessage.trim();
    if (toSend.length > MAX_MESSAGE_LEN) {
      toSend = toSend.slice(0, MAX_MESSAGE_LEN);
      setRtError(`超出部分已自动截断（最大 ${MAX_MESSAGE_LEN} 字符）`);
      setNotification({ type: 'warning', message: `消息过长，已自动截断（最大 ${MAX_MESSAGE_LEN} 字符）` });
    }
    const controller = (rtAbortRef.current = new AbortController());
    try {
      setRtSending(true);
      setRtStreaming(true);
      setRtStreamContent('');
      setNotification({ type: 'info', message: '正在发送消息...' });
      // 先把用户消息加入对话框内的本地上下文
      const userEntry: HistoryItem = { role: 'user', content: toSend };
      setRtHistory((prev) => [...prev, userEntry]);
      setRtMessage('');
      // 构建请求体
      const requestBody: RequestBody = { message: toSend };

      const res = await fetch(`${apiBase}/api/librechat/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(requestBody),
        signal: controller.signal
      });
      if (!res.ok) {
        const failure = await readLibreChatFailure(res, '实时对话发送失败');
        applyQuota(failure.quota);
        throw new Error(failure.message);
      }
      const data = await res.json();
      applyQuota(parseLibreChatQuota(data?.quota));
      // 客户端模拟流式展示（后端字段为 response）
      const txtRaw: string = (data && typeof data.response === 'string') ? data.response : '';
      const txt = txtRaw;
      // 当后端按"模型身份"规则返回空字符串时，避免渲染空的助手消息
      if (!txt) {
        setRtStreaming(false);
        setRtSending(false);
        // F5-26：空回复不能静默失败——撤回刚加入的本地用户消息并恢复输入，便于重发
        setRtHistory((prev) => (prev[prev.length - 1] === userEntry ? prev.slice(0, -1) : prev));
        setRtMessage(toSend);
        setRtError('模型没有返回任何内容，请稍后重试，或换一种问法再发一次。');
        setNotification({ type: 'warning', message: '模型没有返回内容，输入已还原' });
        return;
      }

      // 放入一个助手占位项，随着流式更新
      let assistantIndex = -1;
      setRtHistory((prev) => {
        const assistantEntry: HistoryItem = { role: 'assistant', content: '' };
        const next = [...prev, assistantEntry];
        assistantIndex = next.length - 1;
        return next;
      });
      // 启动前若已有旧计时器，先行清理
      if (rtIntervalRef.current) {
        clearInterval(rtIntervalRef.current);
        rtIntervalRef.current = null;
      }
      let i = 0;
      const interval = window.setInterval(() => {
        try {
          i = i + Math.max(1, Math.floor(txt.length / 80));
          if (i >= txt.length) {
            setRtStreamContent(txt); // 兼容旧显示区域
            // 最终写回完整助手内容
            setRtHistory((prev) => {
              const next = [...prev];
              const current = next[assistantIndex];
              if (current) {
                next[assistantIndex] = { ...current, content: txt };
              }
              return next;
            });
            if (rtIntervalRef.current) {
              clearInterval(rtIntervalRef.current);
              rtIntervalRef.current = null;
            }
            setRtStreaming(false);
            setRtSending(false);

            // 实时对话框发送完成后也刷新历史记录
            setNotification({ type: 'success', message: '实时对话完成，正在刷新历史记录...' });
            setTimeout(() => {
              fetchHistory(1);
            }, 500);
          } else {
            const partial = txt.slice(0, i);

            // 检查是否包含不完整的 Mermaid 代码块
            const mermaidBlocks = partial.match(/```mermaid[\s\S]*?```/g) || [];
            const hasIncompleteMermaid = mermaidBlocks.some(block => {
              const code = block.replace(/```mermaid\n?/, '').replace(/```$/, '');
              const trimmed = code.trim();

              // 检查是否包含基本的 Mermaid 语法结构
              const hasGraphKeyword = /^(graph|flowchart|sequenceDiagram|classDiagram|stateDiagram|erDiagram|journey|gantt|pie|gitgraph|mindmap|timeline|zenuml|sankey)/i.test(trimmed);
              const hasEndMarker = /end\s*$/i.test(trimmed) || /}\s*$/i.test(trimmed) || /\)\s*$/i.test(trimmed);
              const hasBalancedBraces = (trimmed.match(/\{/g) || []).length === (trimmed.match(/\}/g) || []).length;
              const hasBalancedParens = (trimmed.match(/\(/g) || []).length === (trimmed.match(/\)/g) || []).length;

              // 对于简单的图表，不要求必须有结束标记
              const isSimpleChart = /^(pie|gantt|gitgraph|mindmap|timeline)/i.test(trimmed);

              return hasGraphKeyword && !(isSimpleChart || hasBalancedBraces || hasBalancedParens);
            });

            // 如果包含不完整的 Mermaid 代码，显示提示而不是渲染
            let processedPartial = partial;
            if (hasIncompleteMermaid) {
              processedPartial = partial.replace(/```mermaid[\s\S]*?```/g, (match) => {
                return match.replace(/```mermaid\n?/, '```mermaid\n[等待图表完成...]\n');
              });
            }

            setRtStreamContent(processedPartial);
            setRtHistory((prev) => {
              const next = [...prev];
              const current = next[assistantIndex];
              if (current) {
                next[assistantIndex] = { ...current, content: processedPartial };
              }
              return next;
            });
          }
        } catch {
          if (rtIntervalRef.current) {
            clearInterval(rtIntervalRef.current);
            rtIntervalRef.current = null;
          }
          setRtStreaming(false);
          setRtSending(false);
          setRtError('生成中发生错误，已停止');
          setNotification({ type: 'error', message: '实时对话生成过程中出现错误，已停止' });
        }
      }, 30);
      rtIntervalRef.current = interval;
    } catch (e) {
      if (controller.signal.aborted) return; // 用户主动取消，不报错（F5-03）
      const errorMessage = getErrorMessage(e, '发送失败，请稍后再试');
      setRtError(errorMessage);
      setRtStreaming(false); setRtSending(false);
      setNotification({ type: 'error', message: errorMessage });
    }
  };

  // 新增：SSE 连接管理
  const [sseConnected, setSseConnected] = useState(false);
  const [sseRetryExhausted, setSseRetryExhausted] = useState(false);
  const sseRef = useRef<EventSource | null>(null);

  // 建立SSE连接
  const connectSSE = useCallback(() => {
    if (sseRef.current) {
      sseRef.current.close();
    }

    try {
      const sseUrl = `${apiBase}/api/librechat/sse`;

      const eventSource = new EventSource(sseUrl, { withCredentials: true });
      sseRef.current = eventSource;

      eventSource.onopen = () => {
        setSseConnected(true);
        // G12-18：成功连接后重置退避与尝试计数
        sseRetryDelayRef.current = 3000;
        sseRetryCountRef.current = 0;
        setSseRetryExhausted(false);
      };

      eventSource.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);

          switch (data.type) {
            case 'connected':
              break;

            case 'ping':
              // 心跳包，保持连接活跃
              break;

            case 'message_completed':
              // G12-16：立即停止假流式打字机与历史兜底轮询，避免完成事件后打字机把面板重新点亮
              stopStreamingSession();
              if (rtIntervalRef.current) {
                clearInterval(rtIntervalRef.current);
                rtIntervalRef.current = null;
              }
              setStreaming(false);
              setStreamContent('');
              setSending(false);
              setRtStreaming(false);
              setRtStreamContent('');
              setRtSending(false);

              // 立即刷新历史记录；额度也一并重读——别的标签页发出的对话会在这里被看到
              setNotification({ type: 'success', message: 'AI回复已完成，正在刷新历史记录...' });
              fetchHistory(1);
              void refreshQuota();
              break;

            case 'retry_completed':
              // G12-16：同上，清理假流式计时器
              stopStreamingSession();
              if (rtIntervalRef.current) {
                clearInterval(rtIntervalRef.current);
                rtIntervalRef.current = null;
              }
              setStreaming(false);
              setStreamContent('');
              setSending(false);
              setRtStreaming(false);
              setRtStreamContent('');
              setRtSending(false);

              // 立即刷新历史记录；额度也一并重读（同上）
              setNotification({ type: 'success', message: 'AI重试已完成，正在刷新历史记录...' });
              fetchHistory(1);
              void refreshQuota();
              break;

            default:
              break;
          }
        } catch {
          // Ignore malformed SSE payloads and keep the connection alive.
        }
      };

      eventSource.onerror = () => {
        setSseConnected(false);

        // G12-18：EventSource 会自行重连瞬时断连；只有连接彻底关闭（CLOSED）才手工重连，
        // 且采用指数退避（3s→6s→…封顶 60s）+ 尝试上限，避免对后端点形成 1/3s 的重连风暴。
        if (eventSource.readyState !== EventSource.CLOSED) return;
        if (sseRef.current === eventSource) {
          sseRef.current = null;
        }
        if (sseRetryCountRef.current >= 8) {
          setSseRetryExhausted(true);
          return;
        }
        sseRetryCountRef.current++;
        const delay = Math.min(sseRetryDelayRef.current, 60000);
        sseRetryDelayRef.current = Math.min(sseRetryDelayRef.current * 2, 60000);
        if (sseRetryTimerRef.current !== null) {
          clearTimeout(sseRetryTimerRef.current);
        }
        sseRetryTimerRef.current = setTimeout(() => {
          sseRetryTimerRef.current = null;
          connectSSE();
        }, delay);
      };

    } catch {
      setSseConnected(false);
    }
  }, [apiBase, refreshQuota]);

  // 断开SSE连接
  const disconnectSSE = useCallback(() => {
    if (sseRetryTimerRef.current !== null) {
      clearTimeout(sseRetryTimerRef.current);
      sseRetryTimerRef.current = null;
    }
    sseRetryDelayRef.current = 3000;
    sseRetryCountRef.current = 0;
    setSseRetryExhausted(false);
    if (sseRef.current) {
      sseRef.current.close();
      sseRef.current = null;
      setSseConnected(false);
    }
  }, []);

  // 登录用户通过 HttpOnly Cookie 会话使用 SSE 实时通道
  useEffect(() => {
    if (authLoading || !isAuthenticated) {
      disconnectSSE();
      return;
    }

    connectSSE();

    // 组件卸载时清理连接
    return () => {
      disconnectSSE();
    };
  }, [authLoading, isAuthenticated, connectSSE, disconnectSSE]);

  // 认证加载中：不发起任何聊天/历史/SSE 请求
  if (authLoading) {
    return (
      <InfoQueryShell maxWidthClassName="max-w-xl">
        <InfoPanel className="text-center">
          <UnifiedLoadingSpinner size="lg" />
          <p className="mt-4 text-sm text-slate-600">正在加载登录状态...</p>
        </InfoPanel>
      </InfoQueryShell>
    );
  }

  // 未登录：展示登录引导空态，不调用 LibreChat API、不连接 SSE
  if (!isAuthenticated) {
    return (
      <InfoQueryShell maxWidthClassName="max-w-xl">
        <InfoPanel className="text-center">
          <InfoSectionTitle title="需要登录" icon={FaUser} tone="sky" />
          <p className="mt-2 text-sm text-slate-600">请先登录后再使用 LibreChat。</p>
          <motion.button type="button"
            onClick={() => navigate('/welcome')}
            className={`${librePrimaryButtonClass} mt-4`}
            whileTap={{ scale: 0.95 }}
          >
            <FaUser className="w-4 h-4" />
            前往登录
          </motion.button>
        </InfoPanel>
      </InfoQueryShell>
    );
  }

  // 初始化加载指示器
  if (initializing && !latest && !history) {
    return (
      <InfoQueryShell maxWidthClassName="max-w-xl">
        <InfoPanel className="text-center">
          <UnifiedLoadingSpinner size="lg" />
          <p className="mt-4 text-sm text-slate-600">正在初始化页面...</p>
        </InfoPanel>
      </InfoQueryShell>
    );
  }

  const canSend = !sending && !streaming && message.trim().length > 0;
  const rtCanSend = !rtSending && !rtStreaming && rtMessage.trim().length > 0;

  const contextValue: LibreChatContextValue = {
    state: {
      rtOpen, rtMessage, rtSending, rtStreaming, rtError,
      rtCanSend,
      rtHistory, rtStreamContent, MAX_MESSAGE_LEN
    },
    actions: {
      closeRealtimeDialog, onChangeRtMessage, handleRealtimeSend,
      setNotification, sanitizeAssistantText
    },
    meta: {}
  };

  return (
    <LibreChatContext.Provider value={contextValue}>
      <InfoQueryShell>
      <motion.div
        className="space-y-6"
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6 }}
      >
        <InfoQueryHero
          eyebrow="Entertainment"
          title="LibreChat 聊天"
          description="与 LibreChat 进行智能对话，支持历史记录管理、消息编辑、批量删除、导出和实时通知。"
          icon={FaEnvelope}
          tone="sky"
          meta={
            <>
              <InfoBadge tone="sky">当前账号：{user?.username || user?.email || user?.id || ''}</InfoBadge>
              <LibreChatQuotaBadge quota={quota} loading={quotaLoading} isAdmin={isAdmin} />
              {sseRetryExhausted ? (
                <button
                  type="button"
                  onClick={() => {
                    setSseRetryExhausted(false);
                    sseRetryDelayRef.current = 3000;
                    sseRetryCountRef.current = 0;
                    connectSSE();
                  }}
                  className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700 transition hover:bg-rose-100"
                >
                  <FaRedo className="w-3 h-3" />
                  实时连接已断开，点击重连
                </button>
              ) : (
                <InfoBadge tone={sseConnected ? 'emerald' : 'rose'}>{sseConnected ? '实时连接已建立' : '实时连接已断开'}</InfoBadge>
              )}
              <InfoBadge tone="violet">历史记录管理</InfoBadge>
            </>
          }
        />

        {/* 最新镜像信息 */}
        <motion.div
          className={`${librePanelClass} p-5 sm:p-6`}
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6 }}
        >
          <InfoSectionTitle title="对话服务版本" icon={FaDownload} tone="sky" />
          {loadingLatest ? (
            <UnifiedLoadingSpinner
              size="md"
              text="正在获取最新版本信息..."
              className="py-8"
            />
          ) : latestError ? (
            <StudioErrorState
              message={latestError}
              onRetry={() => {
                void fetchLatest();
              }}
            />
          ) : latest ? (
            <div className="space-y-3 text-slate-700">
              {latest.update_time && (
                <div className={`${libreTileClass} flex items-center gap-2 p-3 text-sm`}>
                  <FaInfoCircle className="text-slate-500" />
                  <span>更新时间：{latest.update_time}</span>
                </div>
              )}
              {latest.image_url && (
                <div className={`${libreTileClass} flex items-center gap-2 p-3 text-sm`}>
                  <FaDownload className="text-slate-500" />
                  <span className="break-all">版本标识：{latest.image_url.split("/").pop()}</span>
                </div>
              )}
            </div>
          ) : (
            <StudioEmptyState message="暂无版本信息，稍后刷新即可看到更新。" />
          )}
        </motion.div>

        {/* 发送消息 */}
        <motion.div
          className={`${librePanelClass} p-5 sm:p-6`}
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6 }}
        >
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <InfoSectionTitle
              title="发送消息"
              description="登录后即可发送消息，支持单次实时对话与历史记录管理。"
              icon={FaPaperPlane}
              tone="sky"
            />
          </div>

          <div className="space-y-4">
            <LibreChatQuotaPanel quota={quota} loading={quotaLoading} error={quotaError} isAdmin={isAdmin} />
            <textarea
              className={`${libreInputClass} min-h-[96px] resize-y leading-6`}
              aria-label="聊天消息"
              placeholder="请输入消息"
              value={message}
              maxLength={MAX_MESSAGE_LEN}
              onChange={(e) => onChangeMessage(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void handleSend();
                }
              }}
            />

            <div className="text-xs text-slate-400">{message.length}/{MAX_MESSAGE_LEN}</div>

            {sendError && (
              <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-600">
                {sendError}
              </div>
            )}

            <div className="flex flex-wrap gap-3">
              <motion.button type="button"
                onClick={handleSend}
                disabled={!canSend}
                className={`${librePrimaryButtonClass} disabled:cursor-not-allowed disabled:opacity-50`}
                whileTap={{ scale: 0.95 }}
              >
                <FaPaperPlane className="w-4 h-4" />
                {sending ? '发送中...' : '发送'}
              </motion.button>
              <motion.button type="button"
                onClick={() => {
                  setConfirmModal({
                    open: true,
                    title: '确认清除历史',
                    message: '确定要清除所有聊天历史记录吗？此操作不可恢复。',
                    type: 'danger',
                    onConfirm: handleClear
                  });
                }}
                className={libreGhostButtonClass}
                whileTap={{ scale: 0.95 }}
              >
                清除历史
              </motion.button>
              <motion.button type="button"
                onClick={openRealtimeDialog}
                className={libreGhostButtonClass}
                title="打开单次实时对话框"
                whileTap={{ scale: 0.95 }}
              >
                <FaPaperPlane className="w-4 h-4" />
                单次对话
              </motion.button>
            </div>
          </div>
        </motion.div>

        {/* 聊天历史 */}
        <motion.div
          className={`${librePanelClass} p-5 sm:p-6`}
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6 }}
        >
          {/* 工具栏 */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-4 gap-3">
            <InfoSectionTitle
              title="聊天历史"
              description={history ? `共 ${history.total} 条记录` : '查看、编辑、导出和删除历史消息。'}
              icon={FaHistory}
              tone="violet"
            />
            <div className="flex flex-wrap items-center gap-2 text-sm text-slate-500">
              <span>第 {page} / {history?.totalPages || 1} 页，共 {history?.total || 0} 条</span>
              <div className="inline-flex rounded-2xl border border-slate-200 bg-white/80 p-1">
                <button
                  type="button"
                  onClick={() => setHistoryView('rendered')}
                  className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                    historyView === 'rendered' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'
                  }`}
                  aria-pressed={historyView === 'rendered'}
                >
                  <FaEye className="w-3 h-3" />
                  渲染
                </button>
                <button
                  type="button"
                  onClick={() => setHistoryView('source')}
                  className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                    historyView === 'source' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'
                  }`}
                  aria-pressed={historyView === 'source'}
                >
                  <FaEyeSlash className="w-3 h-3" />
                  原文
                </button>
              </div>
              <motion.button type="button"
                onClick={refreshHistory}
                className={libreGhostButtonClass}
                title="刷新"
                whileTap={{ scale: 0.95 }}
              >
                <FaRedo className="w-3 h-3" />
                刷新
              </motion.button>
              <motion.button type="button"
                onClick={exportCurrentPage}
                className={libreGhostButtonClass}
                title="导出本页"
                whileTap={{ scale: 0.95 }}
              >
                <FaDownload className="w-3 h-3" />
                导出本页
              </motion.button>
              <motion.button type="button"
                onClick={exportAll}
                className={libreGhostButtonClass}
                title="导出全部"
                whileTap={{ scale: 0.95 }}
              >
                <FaDownload className="w-3 h-3" />
                导出全部
              </motion.button>
              <motion.button type="button"
                onClick={handleBatchDelete}
                disabled={selectedIds.length === 0}
                className={`${libreGhostButtonClass} ${selectedIds.length === 0
                  ? 'text-slate-300'
                  : 'border-rose-200 text-rose-600 hover:bg-rose-50'
                  }`}
                title="批量删除所选"
                whileTap={{ scale: 0.95 }}
              >
                <FaTrash className="w-3 h-3" />
                批量删除
              </motion.button>
            </div>
          </div>

          {/* 聊天记录内容区域 */}
          <div className="border-t border-slate-200 pt-4">
            {loadingHistory ? (
              <UnifiedLoadingSpinner
                size="md"
                text="正在加载聊天历史..."
                className="py-8"
              />
            ) : (
              <div className="max-h-[60vh] overflow-auto pr-1 min-w-0">
                {streaming && (
                  <motion.div
                    className="mb-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                  >
                    <div className="flex items-center gap-3 mb-3">
                      <div className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-slate-50">
                        <FaRobot className="h-4 w-4 text-slate-500" />
                      </div>
                      <div className="flex flex-col">
                        <span className="text-sm font-medium text-slate-700">助手</span>
                        <span className="text-xs text-slate-500">生成中...</span>
                      </div>
                    </div>
                    {renderChatContent(streamContent || '...', 'assistant', false)}
                  </motion.div>
                )}
                {history && history.history.length > 0 ? (
                  <div className="space-y-5">
                    {history.history.map((m: HistoryItem, idx: number) => (
                      <motion.div
                        key={idx}
                        className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.3, delay: 0.05 * idx }}
                      >
                        <div className={`rounded-2xl border p-4 shadow-sm ${
                          m.role === 'user'
                            ? 'max-w-[min(92%,_720px)] border-slate-200 bg-slate-50'
                            : 'w-full max-w-[980px] border-slate-200 bg-white'
                        }`}>
                          <div className="mb-3 flex items-center justify-between gap-3">
                            <div className="flex items-center gap-3">
                              <div className="flex items-center gap-2">
                                <div className={`flex h-8 w-8 items-center justify-center rounded-full border ${
                                  m.role === 'user'
                                    ? 'border-slate-300 bg-white text-slate-600'
                                    : 'border-slate-200 bg-slate-50 text-slate-500'
                                  }`}>
                                  {m.role === 'user' ? (
                                    <FaUser className="h-4 w-4" />
                                  ) : (
                                    <FaRobot className="h-4 w-4" />
                                  )}
                                </div>
                                <div className="flex flex-col">
                                  <span className="text-sm font-medium text-slate-700">
                                    {m.role === 'user' ? '用户' : '助手'}
                                  </span>
                                  {m.createdAt && (
                                    <span className="text-xs text-slate-500">{m.createdAt}</span>
                                  )}
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              {m.id && (
                                <input
                                  type="checkbox"
                                  className="w-4 h-4"
                                  checked={selectedIds.includes(m.id)}
                                  onChange={() => toggleSelect(m.id)}
                                  title="选择此消息"
                                  aria-label="选择此消息"
                                />
                              )}
                            </div>
                          </div>
                          {renderChatContent(m.content, m.role)}
                          {isAdmin && m.role !== 'user' && m.aiErrorDetails && (
                            <AiErrorDetailsPanel diagnostics={m.aiErrorDetails} />
                          )}
                          {m.id && (
                            <div className="mt-3 flex justify-end gap-2">
                              <motion.button type="button"
                                onClick={() => handleEdit(m.id, m.content)}
                                className="inline-flex items-center gap-1 rounded-2xl border border-slate-200 bg-white/80 px-3 py-1 text-xs text-slate-700 transition hover:bg-white"
                                whileTap={{ scale: 0.95 }}
                              >
                                <FaEdit className="w-3 h-3" />
                                编辑
                              </motion.button>
                              {m.role !== 'user' && (
                                <motion.button type="button"
                                  onClick={() => handleRetry(m.id)}
                                  className="inline-flex items-center gap-1 rounded-2xl border border-slate-200 bg-white/80 px-3 py-1 text-xs text-slate-700 transition hover:bg-white"
                                  whileTap={{ scale: 0.95 }}
                                >
                                  <FaRedo className="w-3 h-3" />
                                  重试
                                </motion.button>
                              )}
                              <motion.button type="button"
                                onClick={() => handleDelete(m.id)}
                                className="inline-flex items-center gap-1 rounded-2xl border border-rose-200 bg-rose-50/70 px-3 py-1 text-xs text-rose-700 transition hover:bg-rose-50"
                                whileTap={{ scale: 0.95 }}
                              >
                                <FaTrash className="w-3 h-3" />
                                删除
                              </motion.button>
                            </div>
                          )}
                        </div>
                      </motion.div>
                    ))}
                  </div>
                ) : (
                  <div className="py-12 text-center text-slate-500">
                    {historyError ? (
                      <>
                        <FaHistory className="mx-auto mb-4 h-12 w-12 text-rose-300" />
                        <div className="text-rose-700">{historyError}</div>
                        <div className="mt-1 text-xs text-slate-500">
                          这次请求失败了，页面上的历史没有被清空。
                        </div>
                        <motion.button type="button"
                          onClick={() => { void fetchHistory(page); }}
                          className={`${libreGhostButtonClass} mx-auto mt-4`}
                          whileTap={{ scale: 0.95 }}
                        >
                          <FaRedo className="mr-1" />
                          重试
                        </motion.button>
                      </>
                    ) : (
                      <>
                        <FaHistory className="mx-auto mb-4 h-12 w-12 text-slate-300" />
                        {loadingHistory ? '加载中...' : '暂无历史记录'}
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
            {/* 分页控制 */}
            {history && history.history.length > 0 && (
              <div className="mt-6 flex flex-col items-center gap-2 sm:flex-row sm:justify-between border-t border-slate-200 pt-4">
                <motion.button type="button"
                  className={libreGhostButtonClass}
                  disabled={page <= 1}
                  onClick={() => {
                    setNotification({ type: 'info', message: '正在加载上一页...' });
                    fetchHistory(Math.max(1, page - 1));
                  }}
                  whileTap={{ scale: 0.95 }}
                >
                  <FaChevronLeft className="text-xs" />
                  上一页
                </motion.button>
                <motion.button type="button"
                  className={libreGhostButtonClass}
                  disabled={history ? page >= history.totalPages : true}
                  onClick={() => {
                    setNotification({ type: 'info', message: '正在加载下一页...' });
                    fetchHistory(page + 1);
                  }}
                  whileTap={{ scale: 0.95 }}
                >
                  下一页
                  <FaChevronRight className="text-xs" />
                </motion.button>
              </div>
            )}
          </div>
        </motion.div>

        {/* 单次实时对话框 */}
        <LibreChatRealtimeDialog />

        {/* 自定义弹窗组件 */}
        <AlertModal
          open={alertModal.open}
          onClose={() => setAlertModal({ open: false, message: '' })}
          title={alertModal.title}
          message={alertModal.message}
          type={alertModal.type}
        />

        <ConfirmModal
          open={confirmModal.open}
          onClose={() => setConfirmModal({ open: false, message: '', onConfirm: () => { } })}
          onConfirm={confirmModal.onConfirm}
          title={confirmModal.title}
          message={confirmModal.message}
          type={confirmModal.type}
        />

        <PromptModal
          open={promptModal.open}
          onClose={() => setPromptModal({ open: false, message: '', onConfirm: () => { } })}
          onConfirm={promptModal.onConfirm}
          title={promptModal.title}
          message={promptModal.message}
          placeholder={promptModal.placeholder}
          defaultValue={promptModal.defaultValue}
          codeEditor={promptModal.codeEditor}
          language={promptModal.language}
          maxLength={promptModal.maxLength}
        />
      </motion.div>
      </InfoQueryShell>
    </LibreChatContext.Provider>
  );
};

export default LibreChatPage;

import type { AiErrorDetails } from '../../types/aiDiagnostics';
import { parseAiErrorDetails } from '../../utils/aiDiagnostics';
import { parseLibreChatQuota, type LibreChatQuotaView } from '../../api/librechatQuota';
import { getBackendErrorMessage } from '../../utils/backendError';

// 将英文标点符号替换为中文标点符号
export function convertToChinesePunctuation(text: string): string {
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
export function sanitizeAssistantText(text: string): string {
  if (!text) return text;
  try {
    // 保护数学公式，避免处理其中的换行符
    let processedText = text;

    // 临时替换数学公式，避免被后续处理影响
    const mathBlocks: string[] = [];
    processedText = processedText.replace(/\$\$([\s\S]*?)\$\$/g, (match) => {
      mathBlocks.push(match);
      return `__MATH_BLOCK_${mathBlocks.length - 1}__`;
    });

    processedText = processedText.replace(/\$([^$\n]*?)\$/g, (match) => {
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
export interface RequestBody {
  message?: string;
  messageId?: string;
}

export interface HistoryMessage {
  id?: string;
  role?: string;
  message?: string;
  content?: string;
  timestamp?: string;
  createdAt?: string;
}

// 导出当前页为 TXT
export function downloadTextFile(filename: string, content: string) {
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

export interface LatestRecord {
  update_time?: string;
  image_url?: string;
  update_time_shanghai?: string;
}

export interface HistoryItem {
  id?: string; // 可选：后端如返回则支持按消息删除
  role: 'user' | 'assistant' | string;
  content: string;
  message?: string;
  timestamp?: string;
  createdAt?: string;
  aiErrorDetails?: AiErrorDetails;
}

export interface HistoryResponse {
  history: HistoryItem[];
  total: number;
  currentPage: number;
  totalPages: number;
  limit?: number;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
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

export function parseHistoryResponse(data: unknown, fallbackPage: number): HistoryResponse {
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

export interface LibreChatFailure {
  message: string;
  quota: LibreChatQuotaView | null;
}

/**
 * 读一次失败响应：既拿用户文案，也把后端内联的额度视图带走（超额/暂停的 403 会带 quota）。
 * 响应体只能读一次，所以需要额度的调用方一律走这里，不要再调 readLibreChatError。
 */
export async function readLibreChatFailure(response: Response, fallback: string): Promise<LibreChatFailure> {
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

export async function readLibreChatError(response: Response, fallback: string): Promise<string> {
  return (await readLibreChatFailure(response, fallback)).message;
}

export function getErrorMessage(error: unknown, fallback: string): string {
  return getBackendErrorMessage(error, fallback);
}

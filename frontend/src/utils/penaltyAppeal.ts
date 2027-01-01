import type { PenaltyAppealKind } from '../components/auth/PenaltyAppealActions';
import { SUPPORT_EMAIL } from '../components/auth/PenaltyAppealActions';

export const PENALTY_APPEAL_EVENT = 'synapse:penalty-appeal-required';

export interface PenaltyAppealPayload {
  kind: PenaltyAppealKind;
  reason?: string;
  details?: string;
  remainingText?: string;
  title?: string;
  ticketChannelEnabled?: boolean;
  supportEmail?: string;
  source?: string;
}

type PenaltyLikeData = Record<string, unknown> | null | undefined;

function asText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function joinDetails(...parts: Array<string | undefined>): string | undefined {
  const lines = parts.map((part) => (part || '').trim()).filter(Boolean);
  return lines.length > 0 ? lines.join('\n') : undefined;
}

export function isIpBanError(data: PenaltyLikeData, errorText = ''): boolean {
  const error =
    errorText || asText(data?.error) || asText(data?.message) || asText(data?.errorMessage);
  const code = asText(data?.code) || asText(data?.errorCode);
  return (
    code === 'IP_BANNED' ||
    data?.banned === true ||
    error === 'IP已被封禁' ||
    error.includes('IP地址已被封禁')
  );
}

/** 封禁到期时间 → 可读文本；非法值返回 undefined。 */
function formatExpiresAt(value: unknown): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toLocaleString();
}

export function isTicketPermissionBanError(data: PenaltyLikeData, errorText = ''): boolean {
  const error = errorText || asText(data?.error) || asText(data?.message);
  const punishment = asText(data?.punishment);
  const code = asText(data?.code) || asText(data?.errorCode);
  const haystack = `${error}\n${punishment}\n${code}`;
  return (
    code === 'TICKET_PERMISSION_BANNED' ||
    error.includes('工单权限已被封禁') ||
    error.includes('工单权限被封禁') ||
    haystack.includes('工单访问权限已封禁') ||
    (error.includes('封禁') && (error.includes('工单') || punishment.includes('封禁')))
  );
}

export function isAccountSuspendedError(data: PenaltyLikeData, errorText = '', status?: number): boolean {
  const error = errorText || asText(data?.error) || asText(data?.message);
  const code = asText(data?.code) || asText(data?.errorCode);
  if (code === 'ACCOUNT_SUSPENDED' || code === 'TTS_ACCOUNT_SUSPENDED') return true;
  if (error.includes('账户已被封停') || error.includes('账户已暂停') || error.includes('账户已被暂停')) return true;
  if (status === 403 && error.includes('封停')) return true;
  return false;
}

export function classifyPenaltyAppeal(
  data: PenaltyLikeData,
  options: { status?: number; errorText?: string; source?: string } = {},
): PenaltyAppealPayload | null {
  const status = options.status;
  const errorText = options.errorText || asText(data?.error) || asText(data?.message);
  if (status != null && status !== 403 && !isAccountSuspendedError(data, errorText, status)) {
    // Still allow explicit suspended text without 403.
    if (!isAccountSuspendedError(data, errorText) && !isTicketPermissionBanError(data, errorText)) {
      return null;
    }
  }

  // IP 封禁必须先判：它跟「工单权限被封」共用「封禁」二字，而 isTicketPermissionBanError
  // 的兵底条件很宽（含封禁 + punishment 含封禁），放到后面会被误判成工单权限问题，
  // 于是又给出一条提交不了的工单入口。
  if (isIpBanError(data, errorText)) {
    const expires = formatExpiresAt(data?.expiresAt);
    return {
      kind: 'ip_ban',
      title: 'IP 访问受限',
      reason: asText(data?.reason) || errorText || '当前 IP 已被临时限制访问。',
      details: joinDetails(expires ? `解封时间: ${expires}` : undefined, `申诉邮箱: ${SUPPORT_EMAIL}`),
      remainingText: expires,
      // 被拦期间工单接口同样过不了 ipBanCheck，提交了也送不到，只保留邮件通道。
      ticketChannelEnabled: false,
      supportEmail: asText(data?.supportEmail) || SUPPORT_EMAIL,
      source: options.source,
    };
  }

  if (isTicketPermissionBanError(data, errorText)) {
    return {
      kind: 'ticket_permission_ban',
      title: errorText || '您的工单权限已被封禁',
      reason: asText(data?.punishment) || errorText || '工单权限当前不可用',
      details: joinDetails(asText(data?.details), `申诉邮箱: ${SUPPORT_EMAIL}`),
      remainingText: asText(data?.details).includes('剩余') ? asText(data?.details) : undefined,
      ticketChannelEnabled: false,
      supportEmail: asText(data?.supportEmail) || SUPPORT_EMAIL,
      source: options.source,
    };
  }

  if (isAccountSuspendedError(data, errorText, status)) {
    return {
      kind: 'account_suspended',
      title: errorText || '账户已被封停',
      reason: asText(data?.punishment) || errorText || '当前账户状态为已暂停/封停，部分功能不可用。',
      details: joinDetails(asText(data?.details), `申诉邮箱: ${SUPPORT_EMAIL}`),
      ticketChannelEnabled: true,
      supportEmail: asText(data?.supportEmail) || SUPPORT_EMAIL,
      source: options.source,
    };
  }

  return null;
}

export function emitPenaltyAppealRequired(payload: PenaltyAppealPayload): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(PENALTY_APPEAL_EVENT, { detail: payload }));
}

export function onPenaltyAppealRequired(
  handler: (payload: PenaltyAppealPayload) => void,
): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const wrapped = (event: Event) => {
    const custom = event as CustomEvent<PenaltyAppealPayload>;
    if (custom?.detail?.kind) handler(custom.detail);
  };
  window.addEventListener(PENALTY_APPEAL_EVENT, wrapped);
  return () => window.removeEventListener(PENALTY_APPEAL_EVENT, wrapped);
}

/**
 * 把一次 raw `fetch` 的失败响应交给申诉分类器并派发事件。
 *
 * 走 axios 的调用点由 `api.ts` 的响应拦截器统一处理（仅 403 时调
 * `maybeEmitPenaltyAppealFromError`）；而第三方登录/绑定有几个前端调用点是 raw fetch，
 * 拦截器看不见它们 —— 封停账户的 403 也就弹不出申诉入口。这些调用点在解析完
 * 响应体、抛出错误之前调本函数。
 *
 * 对非 403 的普通业务错误是空操作（分类器会在拿不到封停/封禁特征时返回 null）。
 */
export function maybeEmitPenaltyAppealFromResponse(
  payload: unknown,
  status: number,
  source = 'fetch',
): PenaltyAppealPayload | null {
  const data = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
  const errorText =
    asText(data?.error) || asText(data?.message) || asText(data?.errorMessage);
  const result = classifyPenaltyAppeal(data, { status, errorText, source });
  if (result) emitPenaltyAppealRequired(result);
  return result;
}

/**
 * 给「错误经 URL 参数回传」的场景用（OAuth 回调只能 302 回前端，带不了 HTTP 状态码）。
 * 只按文案/`code` 判定，拿不到封停特征时返回 null。
 */
export function maybeEmitPenaltyAppealFromMessage(
  message: string,
  source = 'redirect',
  code?: string,
): PenaltyAppealPayload | null {
  const text = asText(message);
  const result = classifyPenaltyAppeal(code ? { error: text, code } : { error: text }, {
    errorText: text,
    source,
  });
  if (result) emitPenaltyAppealRequired(result);
  return result;
}

export function maybeEmitPenaltyAppealFromError(
  error: unknown,
  source = 'api',
): PenaltyAppealPayload | null {
  const response =
    error && typeof error === 'object' && 'response' in error
      ? (error as { response?: { status?: number; data?: Record<string, unknown> } }).response
      : undefined;
  const message =
    error && typeof error === 'object' && 'message' in error
      ? asText((error as { message?: unknown }).message)
      : '';
  const payload = classifyPenaltyAppeal(response?.data, {
    status: response?.status,
    errorText: asText(response?.data?.error) || message,
    source,
  });
  if (payload) emitPenaltyAppealRequired(payload);
  return payload;
}

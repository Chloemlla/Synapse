import type { ITicket } from '../../api/ticketApi';
import { TICKET_SLA_HOURS } from './ticketConstants';

export type TicketProcessStep =
  | 'audit_start'
  | 'audit_passed'
  | 'ai_start'
  | 'ai_complete'
  | 'saving'
  | 'audit_failed'
  | 'error';

export type ApiErrorResponse = {
  status?: number;
  data?: {
    error?: string;
    punishment?: string;
    details?: string;
    code?: string;
  };
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

/** 仅用于列表内的键盘移动：输入框/可选区里按 j/k 仍然是在打字。 */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/** 详情头部的 SLA 判定：最后一条公开消息来自用户且超过 SLA，且工单未关闭。 */
export function isDetailSlaBreached(ticket: ITicket | null): boolean {
  if (!ticket || ticket.status === 'closed') return false;
  const visible = (ticket.messages ?? []).filter(
    (message) => (message as { visibility?: string }).visibility !== 'internal',
  );
  const tail = visible[visible.length - 1];
  if (!tail || tail.senderRole !== 'user') return false;
  const at = new Date(tail.createdAt).getTime();
  return Number.isFinite(at) && Date.now() - at > TICKET_SLA_HOURS * 3_600_000;
}

export function getApiErrorResponse(error: unknown): ApiErrorResponse | null {
  if (!isRecord(error) || !isRecord(error.response)) return null;
  const { response } = error;
  const data = isRecord(response.data) ? response.data : {};
  return {
    status: typeof response.status === 'number' ? response.status : undefined,
    data: {
      error: typeof data.error === 'string' ? data.error : undefined,
      punishment: typeof data.punishment === 'string' ? data.punishment : undefined,
      details: typeof data.details === 'string' ? data.details : undefined,
      code: typeof data.code === 'string' ? data.code : undefined,
    },
  };
}

// 列表按 updatedAt 倒序：WS 到达的最新更新应沉到列表顶部，而不是呆在原位
export function compareTicketsByUpdatedDesc<T extends { updatedAt: string }>(a: T, b: T): number {
  return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
}

// 「专注模式」：桌面端收起顶部说明区，把整块纵向空间让给工单列表与会话。
// 存 localStorage 是因为这是纯展示偏好，刷新/切页后应当保持一致；写入失败（隐私模式）只影响本次记忆。
const FOCUS_MODE_STORAGE_KEY = 'synapse.ticket.focusMode';

export function readFocusModePreference(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(FOCUS_MODE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeFocusModePreference(value: boolean): void {
  try {
    window.localStorage.setItem(FOCUS_MODE_STORAGE_KEY, value ? '1' : '0');
  } catch {
    // 忽略：偏好写不进去时只影响下次访问的默认展开状态。
  }
}

/**
 * 手机端切换「列表 ↔ 详情」后把外层滚动容器拉回顶部：移动端滚动在文档或
 * #app-main-content 上，不复位会直接停在对话中段。
 */
export function scrollTicketPaneToTop(): void {
  if (typeof window === 'undefined') return;
  try {
    document.getElementById('app-main-content')?.scrollTo({ top: 0 });
    window.scrollTo({ top: 0 });
  } catch {
    // 滚动失败不影响功能
  }
}

/**
 * 写操作返回的工单视图不带 `attachments`（只有详情接口带）。
 *
 * 回复 / 改状态 / 认领 / 编辑消息 / 改附件链接成功后都会用它覆盖当前详情；
 * 直接替换会把已加载的附件列表从界面上抹掉，直到用户重新打开工单。
 * 附件元数据不会因这些操作而过期，所以保留上一份；其余字段仍以服务端最新值为准。
 */
export function mergeTicketDetail(current: ITicket | null, updated: ITicket): ITicket {
  if (!current || current._id !== updated._id) return updated;
  return {
    ...updated,
    attachments: updated.attachments ?? current.attachments,
    // WebSocket 的局部视图（例如批量更新的广播）可能不带 messages：
    // 直接用它会清空已打开的会话，所以缺字段时保留上一份。
    messages: updated.messages ?? current.messages,
  };
}

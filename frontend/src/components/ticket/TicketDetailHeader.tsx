import React from 'react';
import {
  FiAlertCircle,
  FiChevronLeft,
  FiChevronRight,
  FiClock,
  FiLink,
  FiUser,
} from 'react-icons/fi';
import type { ITicket, ITicketSummary } from '../../api/ticketApi';
import { cn } from '../../utils/cn';
import { studioFieldClassName } from '../studioTheme';
import { ticketPriorityBadge, ticketStatusBadge } from './ticketBadges';
import {
  TICKET_CATEGORY_META,
  TICKET_CATEGORY_ORDER,
  TICKET_PRIORITY_META,
  TICKET_STATUS_META,
  TICKET_STATUS_ORDER,
} from './ticketConstants';

export interface TicketDetailHeaderProps {
  ticket: ITicket;
  currentUserId?: string;
  canWrite: boolean;
  detailSlaBreached: boolean;
  previousTicket: ITicketSummary | null;
  nextTicket: ITicketSummary | null;
  onOpenTicket: (summary: ITicketSummary) => void;
  onUpdateStatus: (id: string, status: string) => void;
  onUpdateFields: (id: string, fields: { priority?: string; category?: string; assignee?: string | null }) => void;
  onCloseTicket: () => void;
  onCopyLink: () => void;
}

export const TicketDetailHeader: React.FC<TicketDetailHeaderProps> = ({
  ticket,
  currentUserId,
  canWrite,
  detailSlaBreached,
  previousTicket,
  nextTicket,
  onOpenTicket,
  onUpdateStatus,
  onUpdateFields,
  onCloseTicket,
  onCopyLink,
}) => {
  return (
    <div className="flex flex-col gap-3 border-b border-slate-200/80 bg-slate-50/40 p-4 sm:p-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="space-y-2 min-w-0">
        <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
          <h3 className="min-w-0 truncate font-semibold text-slate-900 text-sm sm:text-base">{ticket.title}</h3>
          {ticketPriorityBadge(ticket.priority)}
          {detailSlaBreached ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700">
              <FiAlertCircle size={10} aria-hidden /> 逾期未回复
            </span>
          ) : null}
          {typeof ticket.csatRating === 'number' ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600">
              满意度 {ticket.csatRating}/5
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-4 text-[10px] sm:text-[11px] text-slate-500 font-mono flex-wrap">
          <span className="flex min-w-0 items-center gap-1">
            <FiUser className="text-slate-400" aria-hidden /> {ticket.username}
          </span>
          <span className="flex items-center gap-1">
            <FiClock className="text-slate-400" aria-hidden /> {new Date(ticket.createdAt).toLocaleString()}
          </span>
          {ticket.firstResponseAt ? (
            <span title="首次响应时间">
              首响 {new Date(ticket.firstResponseAt).toLocaleString()}
            </span>
          ) : null}
        </div>
      </div>
      <div className="flex w-full items-center gap-2 overflow-x-auto pb-1 sm:w-auto sm:flex-wrap sm:justify-end sm:overflow-visible sm:pb-0">
        {/* 上一条 / 下一条：只在当前筛选结果内移动 */}
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => previousTicket && onOpenTicket(previousTicket)}
            disabled={!previousTicket}
            aria-label="上一条工单"
            title="上一条（k）"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 transition hover:border-slate-300 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <FiChevronLeft size={14} aria-hidden />
          </button>
          <button
            type="button"
            onClick={() => nextTicket && onOpenTicket(nextTicket)}
            disabled={!nextTicket}
            aria-label="下一条工单"
            title="下一条（j）"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 transition hover:border-slate-300 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <FiChevronRight size={14} aria-hidden />
          </button>
        </div>
        {canWrite ? (
          <>
            <select
              aria-label="工单状态"
              className={cn(studioFieldClassName, 'shrink-0 py-2 text-xs sm:w-auto')}
              value={ticket.status}
              onChange={(e) => onUpdateStatus(ticket._id, e.target.value)}
            >
              {TICKET_STATUS_ORDER.map((status) => (
                <option key={status} value={status}>
                  设为{TICKET_STATUS_META[status].label}
                </option>
              ))}
            </select>
            <select
              aria-label="优先级"
              className={cn(studioFieldClassName, 'shrink-0 py-2 text-xs sm:w-auto')}
              value={ticket.priority}
              onChange={(e) => onUpdateFields(ticket._id, { priority: e.target.value })}
            >
              {Object.entries(TICKET_PRIORITY_META).map(([key, meta]) => (
                <option key={key} value={key}>
                  {meta.label}优先
                </option>
              ))}
            </select>
            <select
              aria-label="工单分类"
              className={cn(studioFieldClassName, 'shrink-0 py-2 text-xs sm:w-auto')}
              value={ticket.category || 'other'}
              onChange={(e) => onUpdateFields(ticket._id, { category: e.target.value })}
            >
              {TICKET_CATEGORY_ORDER.map((category) => (
                <option key={category} value={category}>
                  {TICKET_CATEGORY_META[category].label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() =>
                onUpdateFields(ticket._id, {
                  assignee: ticket.assigneeId === currentUserId ? null : 'me',
                })
              }
              className={cn(
                'shrink-0 rounded-full border px-3 py-2 text-[11px] font-semibold transition',
                ticket.assigneeId === currentUserId
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                  : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900',
              )}
              title={ticket.assigneeName ? `当前受理：${ticket.assigneeName}` : '尚未分配受理人'}
            >
              {ticket.assigneeId === currentUserId ? '已认领 · 退回' : '认领工单'}
            </button>
          </>
        ) : (
          <>
            {ticketStatusBadge(ticket.status)}
            {ticket.status !== 'closed' && (
              <button
                type="button"
                onClick={onCloseTicket}
                className="shrink-0 rounded-full border border-slate-200 bg-white px-3 py-2 text-[11px] font-semibold text-slate-600 transition hover:border-rose-200 hover:text-rose-600"
              >
                关闭工单
              </button>
            )}
          </>
        )}
        <button
          type="button"
          onClick={onCopyLink}
          className="shrink-0 rounded-full border border-slate-200 bg-white px-3 py-2 text-[11px] font-semibold text-slate-600 transition hover:border-slate-300 hover:text-slate-900"
          title="复制可直达该工单的链接"
        >
          <FiLink className="inline" size={11} aria-hidden /> 复制链接
        </button>
      </div>
    </div>
  );
};

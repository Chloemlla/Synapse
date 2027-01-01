import React from 'react';
import { FiInfo, FiX } from 'react-icons/fi';
import type { ITicket, ITicketAttachment, TicketCapabilities, TicketContentFormat } from '../../api/ticketApi';
import { TicketAttachmentLinks, TicketAttachmentList } from './TicketAttachments';
import TicketComposer from './TicketComposer';
import TicketSatisfactionCard from './TicketSatisfactionCard';

export interface TicketDetailBottomProps {
  ticket: ITicket;
  currentUserId?: string;
  isAdmin: boolean;
  canWrite: boolean;
  canWriteInternal: boolean;
  isSubmitting: boolean;
  capabilities: TicketCapabilities | null;
  onAttachmentLinksChange: (links: Array<{ url: string; label?: string | null }>) => void;
  onAttachmentUploaded: (payload: { attachment: ITicketAttachment; attachmentCount: number }) => void;
  onAttachmentDeleted: (attachmentId: string, attachmentCount: number) => void;
  onCsatSubmit: (rating: number, comment: string) => Promise<boolean>;
  onReply: (content: string, internal: boolean, format: TicketContentFormat) => Promise<boolean>;
  onError: (message: string) => void;
}

export const TicketDetailBottom: React.FC<TicketDetailBottomProps> = ({
  ticket,
  currentUserId,
  isAdmin,
  canWrite,
  canWriteInternal,
  isSubmitting,
  capabilities,
  onAttachmentLinksChange,
  onAttachmentUploaded,
  onAttachmentDeleted,
  onCsatSubmit,
  onReply,
  onError,
}) => {
  return (
    <>
      {/*
        附件区（链接 + 文件）。
        链接输入框在「上传开关关闭」时是提交截图的主通道，打开后也保留；
        文件上传入口仅在 capabilities.canUploadAttachments 为真时渲染（超管或已开启）。
      */}
      <div className="shrink-0 space-y-4 border-t border-slate-200/80 bg-slate-50/40 p-4 sm:p-5">
        <TicketAttachmentLinks
          links={ticket.attachmentLinks ?? []}
          canEdit={ticket.status !== 'closed' && (ticket.userId === currentUserId || canWrite)}
          policyHint={capabilities?.canUploadAttachments ? null : capabilities?.attachmentUploadPolicy ?? null}
          onError={onError}
          onChange={onAttachmentLinksChange}
        />
        {/*
          即使上传开关关闭（capabilities=false），已存在的附件也必须能下载/删除：
          「关闭上传」只阻止新增，不是把历史附件从界面上藏起来。
          因此列表在「可上传」或「已有附件」时都渲染，只是隐藏上传入口。
        */}
        {(capabilities?.canUploadAttachments || (ticket.attachments?.length ?? 0) > 0) && (
          <TicketAttachmentList
            ticketId={ticket._id}
            attachments={ticket.attachments ?? []}
            canUpload={
              Boolean(capabilities?.canUploadAttachments) &&
              ticket.status !== 'closed' &&
              (ticket.userId === currentUserId || canWrite)
            }
            uploadDisabledReason={
              !capabilities?.canUploadAttachments
                ? capabilities?.attachmentUploadPolicy ?? '附件上传暂未开放；已存在的附件仍可下载与删除'
                : ticket.status === 'closed'
                  ? '此工单已关闭，无法继续添加附件'
                  : '你不是该工单的属主，无法添加上传附件'
            }
            // 删除权限与后端一致：工单属主 / 上传者 / 超管。
            // 刻意不因工单关闭或上传开关关闭而禁止 —— 删除已有数据属于用户权利。
            canDelete={(attachment) =>
              ticket.userId === currentUserId || attachment.uploadedById === currentUserId || canWrite
            }
            onUploaded={onAttachmentUploaded}
            onDeleted={onAttachmentDeleted}
            onError={onError}
          />
        )}
      </div>

      {/*
        满意度：属主在 resolved/closed 后可填写与修改；客服（超管）只读查看
        用户写了什么（星级 + 补充说明 + 提交时间）。
        组件自身也会判权限，这里先判一次，避免给无权用户留一条空边框。
      */}
      {((!isAdmin &&
        ticket.userId === currentUserId &&
        (ticket.status === 'resolved' || ticket.status === 'closed')) ||
        (isAdmin && typeof ticket.csatRating === 'number')) ? (
        <div className="shrink-0 border-t border-slate-200/80 bg-slate-50/40 px-4 pt-4 sm:px-5">
          <TicketSatisfactionCard
            ticket={ticket}
            currentUserId={currentUserId}
            isAdmin={isAdmin}
            onSubmit={onCsatSubmit}
          />
        </div>
      ) : null}

      {/* Reply form */}
      {ticket.status === 'closed' ? (
        <div className="border-t border-slate-200/80 bg-slate-50 p-4 sm:p-6 text-center shrink-0">
          <p className="text-xs sm:text-sm text-slate-500 font-medium flex items-center justify-center gap-2">
            <FiX className="shrink-0" aria-hidden />{' '}
            {canWrite
              ? '此工单已关闭，可通过上方状态下拉重新开启'
              : '此工单已关闭，如需继续咨询请发起新工单'}
          </p>
        </div>
      ) : isAdmin && !canWrite ? (
        <div className="border-t border-slate-200/80 bg-slate-50 p-4 sm:p-6 text-center shrink-0">
          <p className="text-xs sm:text-sm text-slate-500 font-medium flex items-center justify-center gap-2">
            <FiInfo className="shrink-0" aria-hidden /> 只读管理员无回复权限，处理工单请使用超级管理员账号
          </p>
        </div>
      ) : (
        <TicketComposer
          draftKey={ticket._id}
          disabled={isSubmitting}
          isAdmin={isAdmin}
          canWriteInternal={canWriteInternal}
          onSend={onReply}
        />
      )}
    </>
  );
};

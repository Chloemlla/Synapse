import type { Request, Response } from "express";
import { isAdminRole } from "../../middleware/auth";
import { TicketAttachmentModel } from "../../models/ticketAttachmentModel";
import { TicketModel } from "../../models/ticketModel";
import { ModerationService } from "../../services/risk/moderationService";
import { mongoose } from "../../services/infra/mongoService";
import { SUPPORT_EMAIL, sendViolationPunishmentEmail } from "../../services/ticket/ticketNotificationService";
import {
  canUserUploadAttachmentFiles,
  describeAttachmentUploadPolicy,
} from "../../services/ticket/ticketWorkflowService";
import { wsService } from "../../services/ws/wsService";
import { firstString } from "../../utils/httpParam";
import logger from "../../utils/logger";
import {
  MAX_TICKET_ATTACHMENTS,
  normalizeTicketAttachmentLinks,
  toTicketAttachmentView,
  validateTicketAttachmentUpload,
} from "../../utils/ticketAttachments";
import { toTicketView } from "../../utils/ticketView";
import { UserStorage } from "../../utils/userStorage";

// ── 附件（票面「附件」：白名单 / 1MB / 单工单 ≤5 / 仅 ASCII 文件名）──

/**
 * 上传附件。
 *
 * 权限与回复一致：工单属主或 superadmin；已关闭的工单不允许再添加（与「终态工单不再对话」一致）。
 * 附件按工单维度挂载，不限某一条消息 —— 回复里补一张截图是常见用法，绑定到消息反而要额外
 * 处理“消息还没发出去”的中间态。
 */
export async function uploadTicketAttachment(req: Request, res: Response) {
  try {
    const id = firstString(req.params.id);
    const user = (req as any).user;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return res.status(400).json({ error: "无效的工单ID" });

    const ticket = await TicketModel.findById(id);
    if (!ticket) return res.status(404).json({ error: "工单不存在" });

    const isOwner = ticket.userId === String(user.id);
    const isSuperadmin = user.role === "superadmin";
    if (!isOwner && !isSuperadmin) return res.status(403).json({ error: "无权上传此工单的附件" });
    // 站点级开关：默认关闭时普通用户只能提交附件链接（票面约定）。
    if (!canUserUploadAttachmentFiles(user)) {
      return res.status(403).json({
        error: describeAttachmentUploadPolicy(user),
        code: "ATTACHMENT_UPLOAD_DISABLED",
        supportEmail: SUPPORT_EMAIL,
      });
    }
    if (ticket.status === "closed") {
      return res.status(409).json({ error: "此工单已关闭，无法继续添加附件。如需继续咨询，请发起新工单。" });
    }
    if (!req.file) return res.status(400).json({ error: "未收到附件文件" });

    const validation = validateTicketAttachmentUpload({
      fileName: req.file.originalname,
      mimeType: req.file.mimetype,
      size: req.file.size,
      buffer: req.file.buffer,
    });
    if (!validation.ok) return res.status(400).json({ error: validation.error, code: validation.code });

    const existingCount = await TicketAttachmentModel.countDocuments({ ticketId: id });
    if (existingCount >= MAX_TICKET_ATTACHMENTS) {
      return res.status(400).json({
        error: `单个工单最多上传 ${MAX_TICKET_ATTACHMENTS} 个附件，请先删除不需要的附件`,
        code: "TOO_MANY_ATTACHMENTS",
      });
    }

    // 文本附件是唯一能廉价审核的类型：属主上传时过同一套 AI 审查，避免附件成为绕过审查的直通车。
    // 图片 / PDF 不做内容审核（没有廉价通道），靠白名单 + 体积上限 + 仅属主/超管可见兜底。
    if (validation.value.ext === "txt" && isOwner && !isAdminRole(user.role)) {
      const banStatus = ModerationService.isUserBanned(user);
      if (banStatus.isBanned) {
        return res.status(403).json({
          error: "您的工单权限已被封禁",
          code: "TICKET_PERMISSION_BANNED",
          details: `封禁剩余时间: ${banStatus.remainingTime}`,
          supportEmail: SUPPORT_EMAIL,
        });
      }
      const textContent = req.file.buffer.toString("utf8").slice(0, 4000);
      wsService.notifyTicketProcess(user.id, id, "audit_start");
      const isViolated = await ModerationService.checkContentWithAi(textContent, user.id, user.username);
      if (isViolated) {
        wsService.notifyTicketProcess(user.id, id, "audit_failed");
        const reason = await ModerationService.getAiViolationReason(textContent);
        const freshUser = (await UserStorage.getUserById(user.id)) || user;
        const punishment = await ModerationService.handleViolation(freshUser);
        void sendViolationPunishmentEmail(user.id, textContent, reason);
        return res.status(403).json({ error: "AI 审查判定违规", details: reason, punishment });
      }
      wsService.notifyTicketProcess(user.id, id, "audit_passed");
    }

    const created = await TicketAttachmentModel.create({
      ticketId: id,
      userId: String(user.id),
      username: user.username,
      fileName: validation.value.fileName,
      ext: validation.value.ext,
      mimeType: validation.value.mimeType,
      size: validation.value.size,
      sha256: validation.value.sha256,
      data: req.file.buffer,
    });

    // 用重新计数而不是 $inc：$inc 一旦因为失败漏掉一次，计数会永远偏一（列表徽标就对不上了）。
    const attachmentCount = await TicketAttachmentModel.countDocuments({ ticketId: id });
    const updated = await TicketModel.findByIdAndUpdate(
      id,
      { $set: { attachmentCount } },
      { returnDocument: "after" },
    );
    if (updated) wsService.notifyTicketUpdate(updated.userId, updated);

    res.status(201).json({
      attachment: toTicketAttachmentView(created),
      attachmentCount,
    });
  } catch (error) {
    logger.error("上传工单附件失败:", error);
    res.status(500).json({ error: "服务器内部错误" });
  }
}

/**
 * 更新附件链接（属主或 superadmin）。
 *
 * 附件上传默认关闭时它就是用户提交截图的通道；开关打开后仍保留这个入口
 * （票面要求「打开也要有输入框」）：链接不占本站存储，也不需要先把文件传上来。
 */
export async function updateTicketAttachmentLinks(req: Request, res: Response) {
  try {
    const id = firstString(req.params.id);
    const user = (req as any).user;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return res.status(400).json({ error: "无效的工单ID" });

    const parsed = normalizeTicketAttachmentLinks(req.body?.links ?? req.body?.attachmentLinks);
    if (!parsed.ok) return res.status(400).json({ error: parsed.error });

    const ticket = await TicketModel.findById(id);
    if (!ticket) return res.status(404).json({ error: "工单不存在" });

    const isOwner = ticket.userId === String(user.id);
    const isSuperadmin = user.role === "superadmin";
    if (!isOwner && !isSuperadmin) return res.status(403).json({ error: "无权修改此工单的附件链接" });
    if (ticket.status === "closed") {
      return res.status(409).json({ error: "此工单已关闭，无法继续修改附件。如需继续咨询，请发起新工单。" });
    }

    const updated = await TicketModel.findByIdAndUpdate(
      id,
      { $set: { attachmentLinks: parsed.links } },
      { returnDocument: "after", runValidators: true },
    );
    if (!updated) return res.status(404).json({ error: "工单不存在" });
    wsService.notifyTicketUpdate(updated.userId, updated);
    res.json(toTicketView(updated, isSuperadmin, { includeInternal: isSuperadmin }));
  } catch (error) {
    logger.error("更新工单附件链接失败:", error);
    res.status(500).json({ error: "服务器内部错误" });
  }
}

/** 下载附件：属主或 superadmin；正文不进任何 JSON 响应。 */
export async function downloadTicketAttachment(req: Request, res: Response) {
  try {
    const id = firstString(req.params.id);
    const attachmentId = firstString(req.params.attachmentId);
    const user = (req as any).user;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return res.status(400).json({ error: "无效的工单ID" });
    if (!attachmentId || !mongoose.Types.ObjectId.isValid(attachmentId)) {
      return res.status(400).json({ error: "无效的附件ID" });
    }

    const ticket = await TicketModel.findById(id).select("userId").lean<any>();
    if (!ticket) return res.status(404).json({ error: "工单不存在" });
    const isOwner = String(ticket.userId) === String(user.id);
    if (!isOwner && user.role !== "superadmin") return res.status(403).json({ error: "无权下载此附件" });

    const attachment = await TicketAttachmentModel.findOne({ _id: attachmentId, ticketId: id });
    if (!attachment) return res.status(404).json({ error: "附件不存在" });

    // 文件名已在上传时限定为 ASCII，可以安全地放进双引号形式；nosniff 防止浏览器
    // 把「扩展名说是 txt、内容其实是 HTML」的附件当页面渲染。
    res.setHeader("Content-Type", attachment.mimeType);
    res.setHeader("Content-Length", String(attachment.size));
    res.setHeader("Content-Disposition", `attachment; filename="${attachment.fileName}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    res.send(attachment.data);
  } catch (error) {
    logger.error("下载工单附件失败:", error);
    res.status(500).json({ error: "服务器内部错误" });
  }
}

/** 删除附件：工单属主、上传者或 superadmin。 */
export async function deleteTicketAttachment(req: Request, res: Response) {
  try {
    const id = firstString(req.params.id);
    const attachmentId = firstString(req.params.attachmentId);
    const user = (req as any).user;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return res.status(400).json({ error: "无效的工单ID" });
    if (!attachmentId || !mongoose.Types.ObjectId.isValid(attachmentId)) {
      return res.status(400).json({ error: "无效的附件ID" });
    }

    const ticket = await TicketModel.findById(id).select("userId status").lean<any>();
    if (!ticket) return res.status(404).json({ error: "工单不存在" });
    const isOwner = String(ticket.userId) === String(user.id);
    const isSuperadmin = user.role === "superadmin";

    const attachment = await TicketAttachmentModel.findOne({ _id: attachmentId, ticketId: id })
      .select("userId")
      .lean<any>();
    if (!attachment) return res.status(404).json({ error: "附件不存在" });
    const isUploader = String(attachment.userId) === String(user.id);
    if (!isOwner && !isUploader && !isSuperadmin) return res.status(403).json({ error: "无权删除此附件" });

    // 这里刻意不软删除（治理闸门 check-slicing-and-softdelete 的显式豁免）：
    // 附件正文是用户自己上传的文件，删除是用户的显式请求，而隐私契约
    // （privacy-data-map 的 ticket-attachments）已声明「删除附件后正文立即从服务器移除」；
    // 软删除会让二进制正文继续留库，与这句承诺直接矛盾。附件也不承担风控取证职责
    // （审核记录另有落处），且单工单 ≤5 / 单个 ≤1MB 已限住体量。
    // 注：闸门只识别与调用同行（或注释行）的标记，所以豁免注释放到调用那一行。
    await TicketAttachmentModel.deleteOne({ _id: attachmentId, ticketId: id }); // soft-delete-exempt: 用户删除自己上传的附件，隐私契约声明正文立即移除
    const attachmentCount = await TicketAttachmentModel.countDocuments({ ticketId: id });
    const updated = await TicketModel.findByIdAndUpdate(
      id,
      { $set: { attachmentCount } },
      { returnDocument: "after" },
    );
    if (updated) wsService.notifyTicketUpdate(updated.userId, updated);

    res.json({ success: true, attachmentCount });
  } catch (error) {
    logger.error("删除工单附件失败:", error);
    res.status(500).json({ error: "服务器内部错误" });
  }
}

export const ticketAttachmentController = {
  uploadTicketAttachment,
  updateTicketAttachmentLinks,
  downloadTicketAttachment,
  deleteTicketAttachment,
};

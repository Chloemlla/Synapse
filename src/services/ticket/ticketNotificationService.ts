import { EmailService, getDefaultEmailFrom } from "../email/emailService";
import { ModerationService } from "../risk/moderationService";
import { resolveTicketNotifyEmail } from "./ticketWorkflowService";
import * as emailTemplates from "../../templates/emailTemplates";
import logger from "../../utils/logger";
import { UserStorage } from "../../utils/userStorage";

/** 面向用户的官方联系邮箱：封禁/审核/超长内容等 off-channel 兜底统一指向这里 */
export const SUPPORT_EMAIL = "support@chloemlla.com";

/**
 * 状态变更邮件通知：单条与批量共用，避免两处文案/模板漂移。
 */
export async function notifyTicketStatusChanged(ticket: {
  userId: string;
  title: string;
  status?: string;
  contactEmail?: string | null;
}): Promise<void> {
  try {
    const ticketUser = await UserStorage.getUserById(ticket.userId);
    const recipient = resolveTicketNotifyEmail(ticketUser?.email, ticket.contactEmail);
    if (!recipient) return;
    const html = emailTemplates.generateTicketStatusChangedEmailHtml(
      ticketUser?.username || "用户",
      ticket.title,
      String(ticket.status),
      new Date().toLocaleString(),
    );
    await EmailService.sendEmail({
      from: getDefaultEmailFrom(),
      to: [recipient],
      subject: `[状态更新] 您的工单「${ticket.title}」已更新为 ${ticket.status}`,
      html,
    });
  } catch (err) {
    logger.error("发送工单状态变更邮件通知失败:", err);
  }
}

/** 违规处罚邮件（警告 / 封禁共用），创建与回复两条路径共用，避免模板语义漂移 */
export async function sendViolationPunishmentEmail(userId: string, contentText: string, violationReason: string) {
  try {
    const user = await UserStorage.getUserById(userId);
    if (!user?.email) return;
    const time = new Date().toLocaleString();
    const bStat = ModerationService.isUserBanned(user);
    const subject = bStat.isBanned ? "🚫 工单访问权限已封禁" : "⚠️ 工单言论违规警告";
    const html = bStat.isBanned
      ? emailTemplates.generateTicketBannedEmailHtml(
          user.username,
          user.ticketViolationCount || 0,
          violationReason,
          bStat.remainingTime || "未知",
          time,
        )
      : emailTemplates.generateTicketViolationWarningEmailHtml(user.username, contentText, violationReason, time);
    await EmailService.sendEmail({ from: getDefaultEmailFrom(), to: [user.email], subject, html });
  } catch (err) {
    logger.error("发送违规通知邮件失败:", err);
  }
}

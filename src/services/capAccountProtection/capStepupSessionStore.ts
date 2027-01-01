import crypto from "node:crypto";
import logger from "../../utils/logger";
import { sendEmail } from "../email/emailSender";
import { sharedStateStore } from "../infra/sharedStateStore";

export const CAP_STEPUP_TTL_MS = 15 * 60 * 1000;

const STEPUP_SESSION_PREFIX = "cap:stepup:session:";
const PENDING_2FA_PREFIX = "cap:2fa:token:";

export interface PendingCapStepupSession {
  pendingToken: string;
  userId: string;
  username: string;
  email: string;
  identifier: string;
  stepupId: string;
  channel: "email" | "sms";
  capToken: string;
  siteverifyAt: number;
  from?: string;
  ip: string;
  userAgent: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function getFrontendBaseUrl(): string {
  return (process.env.FRONTEND_URL || "https://chloemlla.com").replace(/\/+$/, "");
}

export function maskEmailAddress(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return "***";
  if (local.length <= 2) return `${local[0] || "*"}***@${domain}`;
  return `${local.slice(0, 2)}***@${domain}`;
}

export async function createPendingCapStepupSession(
  input: Omit<PendingCapStepupSession, "pendingToken">,
): Promise<PendingCapStepupSession> {
  const pendingToken = crypto.randomBytes(24).toString("base64url");
  const session: PendingCapStepupSession = { ...input, pendingToken };
  await sharedStateStore.set(`${STEPUP_SESSION_PREFIX}${pendingToken}`, session, CAP_STEPUP_TTL_MS);
  return session;
}

export async function getPendingCapStepupSession(pendingToken: string): Promise<PendingCapStepupSession | null> {
  if (!pendingToken || typeof pendingToken !== "string") return null;
  return await sharedStateStore.get<PendingCapStepupSession>(`${STEPUP_SESSION_PREFIX}${pendingToken}`);
}

export async function updatePendingCapStepupSession(
  pendingToken: string,
  patch: Partial<Pick<PendingCapStepupSession, "stepupId" | "from" | "channel">>,
): Promise<PendingCapStepupSession | null> {
  const existing = await getPendingCapStepupSession(pendingToken);
  if (!existing) return null;
  const updated: PendingCapStepupSession = { ...existing, ...patch };
  await sharedStateStore.set(`${STEPUP_SESSION_PREFIX}${pendingToken}`, updated, CAP_STEPUP_TTL_MS);
  return updated;
}

export async function consumePendingCapStepupSession(pendingToken: string): Promise<PendingCapStepupSession | null> {
  const session = await getPendingCapStepupSession(pendingToken);
  if (!session) return null;
  await sharedStateStore.delete(`${STEPUP_SESSION_PREFIX}${pendingToken}`);
  return session;
}

export async function savePendingCap2FAToken(userId: string, capToken: string): Promise<void> {
  if (!userId || !capToken) return;
  await sharedStateStore.set(`${PENDING_2FA_PREFIX}${userId}`, capToken, CAP_STEPUP_TTL_MS);
}

export async function peekPendingCap2FAToken(userId: string): Promise<string | null> {
  if (!userId) return null;
  return await sharedStateStore.get<string>(`${PENDING_2FA_PREFIX}${userId}`);
}

export async function consumePendingCap2FAToken(userId: string): Promise<string | null> {
  if (!userId) return null;
  const key = `${PENDING_2FA_PREFIX}${userId}`;
  const token = await sharedStateStore.get<string>(key);
  if (token) {
    await sharedStateStore.delete(key);
  }
  return token;
}

export async function sendCapStepupEmail(params: {
  to: string;
  username: string;
  code?: string;
  link?: string;
  from?: string;
}): Promise<{ success: boolean; error?: string }> {
  const safeUsername = escapeHtml(params.username || "用户");
  const safeFrom = params.from ? escapeHtml(params.from) : "";
  const safeCode = params.code ? escapeHtml(params.code) : "";
  const verifyUrl = params.link
    ? `${getFrontendBaseUrl()}/cap-stepup?link=${encodeURIComponent(params.link)}`
    : "";
  const safeVerifyUrl = verifyUrl ? escapeHtml(verifyUrl) : "";

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; color: #18181b;">
      <h2 style="margin: 0 0 12px; font-size: 20px;">登录安全验证</h2>
      <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.6;">您好，${safeUsername}：我们检测到一次需要额外确认的登录请求${safeFrom ? `（来源：<strong>${safeFrom}</strong>）` : ""}。</p>
      ${safeCode ? `<div style="margin: 16px 0; padding: 14px 18px; background: #f4f4f5; border-radius: 8px; text-align: center; font-size: 24px; font-weight: 700; letter-spacing: 6px;">${safeCode}</div>` : ""}
      ${safeVerifyUrl ? `<p style="margin: 16px 0; font-size: 14px; line-height: 1.6;">您也可以在发起登录的同一浏览器中点击以下链接完成验证：</p><p style="margin: 12px 0;"><a href="${safeVerifyUrl}" style="display: inline-block; padding: 10px 18px; background: #18181b; color: #ffffff; text-decoration: none; border-radius: 6px; font-size: 14px;">确认本次登录</a></p>` : ""}
      <p style="margin: 20px 0 0; font-size: 12px; color: #71717a;">如非本人操作，请忽略此邮件并尽快修改密码。</p>
    </div>
  `.trim();

  const result = await sendEmail({
    to: params.to,
    subject: "Synapse 登录安全验证",
    html,
    logTag: "Cap Step-Up 登录验证",
    checkQuota: false,
    purpose: "transactional",
  });

  if (!result.success) {
    logger.warn("[CapAccount] 发送 step-up 邮件失败", { to: params.to, error: result.error });
  }
  return result;
}

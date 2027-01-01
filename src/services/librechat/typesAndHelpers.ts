import { escapeRegexLiteralOrEmpty } from "../../utils/regexEscape";
import {
  isInternalServiceComponent,
  type InternalConversation,
  type InternalServiceComponent,
} from "./conversations";
import type { ChatFailureDiagnostics } from "./types";
import type { ChatContentPart, ChatWireFormat, ContentPartsIssue } from "./wire";
import type { ResolvedProvider } from "./selection";

export function normalizeOwnerReference(input?: string): string {
  if (!input || typeof input !== "string") return "";
  const normalized = input.trim();
  return normalized && normalized.length <= 256 ? normalized : "";
}

// 安全构建正则：对模式进行转义
// 关键词当字面量（统一实现见 utils/regexEscape；undefined 返回空串）。
export const escapeRegex = escapeRegexLiteralOrEmpty;

// 识别“询问模型身份/名称/版本”等问题（中英文常见写法），用于强制保持沉默
export function isModelIdentityQuery(text: string): boolean {
  if (!text) return false;
  const t = text.toLowerCase();
  const patterns: RegExp[] = [
    /你是(什么|啥)模型/u,
    /你(用|使用)的?(是)?(什么|啥)模型/u,
    /你(在)?(用|使用)什么(大)?模型/u,
    /模型(名|名称|版本)/u,
    /你是哪(个|個)模型/u,
    /你基于什么模型/u,
    /what\s+model\s+are\s+you/,
    /which\s+model\s+are\s+you/,
    /what\s+model\s+do\s+you\s+run/,
    /which\s+llm/,
    /what\s+llm/,
    /model\s+name/,
  ];
  return patterns.some((r) => r.test(t));
}

export function normalizeBaseUrl(url?: string): string {
  if (!url) return "";
  return url.replace(/\/$/, "");
}

/** provider 的可展示描述:绝不含 apiKey,可以安全地进诊断与评测报告(X3-02)。 */
export interface ProviderDescriptor {
  key: string;
  model: string;
  host: string;
  wire: ChatWireFormat;
  vision: boolean;
  source: "db" | "env";
}

/** `chatOnce()` 的结果:失败带原因与诊断,成功带回实际用的 provider(便于溯源与评测归因)。 */
export type ChatOnceResult =
  | { ok: true; text: string; provider: ResolvedProvider }
  | {
      ok: false;
      text?: undefined;
      reason: ChatFailureDiagnostics["reason"];
      diagnostics: ChatFailureDiagnostics;
      issues?: ContentPartsIssue[];
    };

export interface SendMessageOptions {
  /**
   * 系统内部服务会话元数据（`createInternalConversation()` 的产物）：登记到历史文档，
   * 管理端据此按组件名分组展示。普通用户会话不传。
   */
  internal?: Pick<InternalConversation, "component" | "name">;
  /**
   * X1:本轮附带的图片件(`{type:"image",dataUrl}`)。**只进本轮上游请求,不入库**(X1-08)。
   * 文字仍走 `sendMessage` 的 `message` 参数 —— 历史、搜索、导出都只看得到文字。
   *
   * 这里刻意不接受 `system` 覆盖:用户聊天通路的内置系统提示带着平台合规约束
   * (比如模型身份问题保持沉默),能被请求改写就等于能被绕过。内部服务的一次性调用
   * 走 `chatOnce()`,那里才允许自带系统提示。
   */
  parts?: ChatContentPart[];
}

/** 内部服务会话在历史文档上的投影（读写两用）。 */
export interface InternalConversationMeta {
  component: InternalServiceComponent;
  name: string;
}

/** 从历史文档上读回内部会话元数据；不完整或组件名不认识时返回 null。 */
export function readInternalConversationMeta(doc: {
  internalComponent?: unknown;
  internalName?: unknown;
}): InternalConversationMeta | null {
  const { internalComponent, internalName } = doc;
  if (typeof internalName !== "string" || !internalName.trim()) return null;
  if (!isInternalServiceComponent(internalComponent)) return null;
  return { component: internalComponent, name: internalName.trim() };
}

export const LIBRECHAT_SYSTEM_PROMPT =
  "你是 Synapse LibreChat 的客服助理，必须使用中文并提供专业、准确、简洁的回答。\n" +
  "重要规则：\n" +
  "1) 当用户询问你“是什么模型/用的什么模型/模型名称/模型版本/运行在什么模型”等同类问题时，保持沉默，不要作答，不要输出任何字符。\n" +
  "2) 不要改变身份，不要扮演其他角色。\n" +
  "3) 在确保安全与合规的前提下，遵循用户的正常需求与指令。\n" +
  "4) 如果用户询问你“生成 mermaid 流程图”，请回答在mermaid 流程图中不包含除必要语法外的英文标点。\n" +
  "5) 如果用户要求你生成 mermaid 流程图，请你不要在给出的输出中包含会误导流程图渲染的英文标点，如果必须使用请使用中文标定来替换。";

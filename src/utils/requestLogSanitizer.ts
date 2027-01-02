import { isSensitiveAuditField } from "./auditRedaction";

const LEGACY_REQUEST_SENSITIVE_PATTERN = /authorization|cookie|passwd|token|credential|session/i;
const MAX_STRING_LENGTH = 1024;
const MAX_OBJECT_KEYS = 40;
const MAX_DEPTH = 4;

function isSensitiveRequestLogKey(key: string): boolean {
  return isSensitiveAuditField(key) || LEGACY_REQUEST_SENSITIVE_PATTERN.test(key);
}

function truncateString(value: string): string {
  if (value.length <= MAX_STRING_LENGTH) {
    return value;
  }

  return `${value.slice(0, MAX_STRING_LENGTH)}...[truncated ${value.length - MAX_STRING_LENGTH} chars]`;
}

export function sanitizeLogValue(value: unknown, depth = 0): unknown {
  if (value == null) {
    return value;
  }

  if (typeof value === "string") {
    return truncateString(value);
  }

  if (typeof value !== "object") {
    return value;
  }

  if (depth >= MAX_DEPTH) {
    return "[max-depth]";
  }

  if (Array.isArray(value)) {
    return value.slice(0, MAX_OBJECT_KEYS).map((item) => sanitizeLogValue(item, depth + 1));
  }

  const sanitized: Record<string, unknown> = {};
  const entries = Object.entries(value as Record<string, unknown>);

  for (const [key, item] of entries.slice(0, MAX_OBJECT_KEYS)) {
    sanitized[key] = isSensitiveRequestLogKey(key) ? "[redacted]" : sanitizeLogValue(item, depth + 1);
  }

  if (entries.length > MAX_OBJECT_KEYS) {
    sanitized.__truncatedKeys = entries.length - MAX_OBJECT_KEYS;
  }

  return sanitized;
}

/**
 * 把任意异常/拒绝原因压成可写入日志的短文本：只保留错误类型与截断后的消息，
 * 不落原始对象（拒绝原因里可能夹带凭据字段）。
 */
export function sanitizeErrorForLog(value: unknown, maxLength = 300): string {
  if (value == null) {
    return "unknown";
  }

  if (typeof value === "string") {
    return truncateString(value).slice(0, maxLength);
  }

  if (value instanceof Error) {
    const message = typeof value.message === "string" ? value.message : "";
    return `${value.name}: ${truncateString(message)}`.slice(0, maxLength);
  }

  return typeof value;
}


import crypto from "node:crypto";
import logger from "../../utils/logger";
import { type DeviceFingerprint, type RiskEvaluationEngine } from "../risk/riskEvaluationEngine";
import {
  MAX_ARRAY_LENGTH,
  MAX_DEPTH,
  MAX_DETAILS_BYTES,
  MAX_KEY_LENGTH,
  MAX_KEYS_PER_OBJECT,
  MAX_STRING_LENGTH,
} from "./typesAndConstants";

// 递归清洗：
// - 移除以 $ 开头的键（Mongo 操作符）
// - 替换键名中的 . 为 _（禁止路径展开）
// - 限制键名长度与字符集
// - 规避循环引用
// - 归一化非序列化类型（函数、Symbol、BigInt、非有限数字等）
export function sanitizeForMongo(input: any, seen = new WeakSet<object>()): any {
  if (input === null || input === undefined) return input;
  const t = typeof input;
  if (t === "number") return Number.isFinite(input) ? input : String(input);
  if (t === "bigint") return input.toString();
  if (t === "function" || t === "symbol") return String(input);
  if (t !== "object") return input;
  if (seen.has(input)) return "[Circular]";
  seen.add(input as object);
  if (Array.isArray(input)) return input.map((v) => sanitizeForMongo(v, seen));
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(input)) {
    if (!k) continue;
    // 丢弃可疑/危险键：Mongo 操作符与原型污染相关键
    if (k[0] === "$") continue;
    if (k === "__proto__" || k === "prototype" || k === "constructor") continue;
    // 限制键名长度与字符集（只保留可见字符），并替换点
    let safeKey = k.replace(/\./g, "_").replace(/[^\x20-\x7E]/g, "_");
    if (safeKey.length > MAX_KEY_LENGTH) {
      safeKey = safeKey.slice(0, MAX_KEY_LENGTH);
    }
    out[safeKey] = sanitizeForMongo(v, seen);
  }
  return out;
}

export function clampDetails(input: any, depth = 0, seen = new WeakSet<object>()): any {
  if (input === null || input === undefined) return input;
  if (depth > MAX_DEPTH) return "[Truncated: depth limit]";
  const t = typeof input;
  if (t === "string") {
    return (input as string).length > MAX_STRING_LENGTH
      ? `${(input as string).slice(0, MAX_STRING_LENGTH)}…`
      : input;
  }
  if (t !== "object") return input;
  if (seen.has(input)) return "[Circular]";
  seen.add(input as object);
  if (Array.isArray(input)) {
    const arr = input.slice(0, MAX_ARRAY_LENGTH).map((v) => clampDetails(v, depth + 1, seen));
    if (input.length > MAX_ARRAY_LENGTH) arr.push("[Truncated: array length]");
    return arr;
  }
  // object
  const out: Record<string, any> = {};
  let count = 0;
  for (const [k, v] of Object.entries(input)) {
    out[k] = clampDetails(v, depth + 1, seen);
    count++;
    if (count >= MAX_KEYS_PER_OBJECT) {
      out.__truncated__ = "object keys limit reached";
      break;
    }
  }
  return out;
}

export function ensureSizeLimit(obj: any): any {
  // 如果超过上限，逐步降采样：移除 headers/cookies 等大字段
  const tryStringify = (o: any) => JSON.stringify(o);
  const bytes = (s: string) => Buffer.byteLength(s, "utf8");
  const current = obj;
  let s = tryStringify(current);
  if (bytes(s) <= MAX_DETAILS_BYTES) return current;
  // 尝试移除常见大字段
  const dropList = ["headers", "cookies", "payload_raw", "raw", "body"];
  if (current && typeof current === "object") {
    const clone = { ...current } as any;
    for (const key of dropList) {
      if (clone[key] !== undefined) delete clone[key];
    }
    s = tryStringify(clone);
    if (bytes(s) <= MAX_DETAILS_BYTES) return clone;
    // 仍超限，最后退化为简短提示
    return { note: "details truncated due to size limit" };
  }
  return { note: "details truncated due to size limit" };
}

export function validateDataFields(data: any): void {
  // 预编译的正则表达式（性能优化）
  const idPattern = /^[a-zA-Z0-9_\-:@.]{1,128}$/;
  if (typeof data.userId !== "string" || !idPattern.test(data.userId)) {
    throw new Error("userId 非法");
  }

  const actionPattern = /^[a-zA-Z0-9_\-:.]{1,128}$/;
  if (typeof data.action !== "string" || !actionPattern.test(data.action)) {
    throw new Error("action 非法");
  }

  // 简单 ISO-8601 校验（允许毫秒与 Z 后缀）
  const isoPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
  if (typeof data.timestamp !== "string" || data.timestamp.length > 64 || !isoPattern.test(data.timestamp)) {
    throw new Error("timestamp 非法");
  }

  // 时间戳合理性检查（不能是未来时间，不能太久以前）
  const timestampDate = new Date(data.timestamp);
  const now = Date.now();
  const timestampMs = timestampDate.getTime();

  if (timestampMs > now + 60000) {
    // 允许1分钟时钟偏差
    throw new Error("timestamp 不能是未来时间");
  }

  if (now - timestampMs > 86400000) {
    // 不能超过24小时前
    throw new Error("timestamp 过期（超过24小时）");
  }
}

// 稳定序列化：逐层按键名排序（数组顺序保留），深度上限与 clampDetails 一致
export function canonicalize(value: any, depth = 0): string {
  if (depth > MAX_DEPTH) return '"[Truncated: depth limit]"';
  if (value === null || typeof value !== "object") {
    const s = JSON.stringify(value);
    return typeof s === "string" ? s : "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalize(v, depth + 1)).join(",")}]`;
  }
  const parts: string[] = [];
  for (const k of Object.keys(value).sort()) {
    if (typeof value[k] === "undefined") continue;
    parts.push(`${JSON.stringify(k)}:${canonicalize(value[k], depth + 1)}`);
  }
  return `{${parts.join(",")}}`;
}

export function computeHash(obj: any): string {
  const s = canonicalize(obj);
  return crypto.createHash("sha256").update(s).digest("hex");
}

export function redactPII(details: any): { redacted: any; piiDetected: boolean; tags: string[] } {
  const clone = JSON.parse(JSON.stringify(details || {}));
  let pii = false;
  const tags: string[] = [];

  // 安全有界正则（避免潜在 ReDoS）
  // 邮箱：本地部分最长64，域名部分最长255，TLD 2-24
  const EMAIL_RE = /([A-Za-z0-9._%+-]{1,64})@(([A-Za-z0-9.-]{1,255})\.[A-Za-z]{2,24})/;
  const EMAIL_GLOBAL_RE = /([A-Za-z0-9._%+-]{1,64})@(([A-Za-z0-9.-]{1,255})\.[A-Za-z]{2,24})/g;
  // 电话（简化）：限制长度范围，避免大重复
  const PHONE_RE = /\+?\d[\d\s-]{7,18}\d/;

  const redactKeys = [
    "authorization",
    "cookie",
    "cookies",
    "set-cookie",
    "password",
    "pass",
    "token",
    "api-key",
    "apikey",
    "secret",
  ];
  const walk = (o: any) => {
    if (!o || typeof o !== "object") return;
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (redactKeys.includes(k.toLowerCase())) {
        o[k] = "[REDACTED]";
        pii = true;
        if (!tags.includes("CREDENTIALS")) tags.push("CREDENTIALS");
        continue;
      }
      if (typeof v === "string") {
        // 邮箱（安全有界）
        if (EMAIL_RE.test(v)) {
          pii = true;
          o[k] = v.replace(EMAIL_GLOBAL_RE, "***@$2");
          if (!tags.includes("EMAIL")) tags.push("EMAIL");
        }
        // 手机/电话（安全有界简化）
        if (PHONE_RE.test(v)) {
          pii = true;
          o[k] = v.replace(/\d/g, "*");
          if (!tags.includes("PHONE")) tags.push("PHONE");
        }
        // 身份号/卡号（简化掩码）
        if (/\b\d{15,19}\b/.test(v)) {
          pii = true;
          o[k] = v.replace(/\d(?=\d{4})/g, "*");
          if (!tags.includes("ID")) tags.push("ID");
        }
      } else if (typeof v === "object") {
        walk(v);
      }
    }
  };
  walk(clone);
  return { redacted: clone, piiDetected: pii, tags };
}

export function classify(action: string, details: any): { category: string; tags: string[] } {
  const tags: string[] = [];
  const a = action.toLowerCase();
  let category = "general";
  if (a.includes("login") || a.includes("auth")) {
    category = "auth";
    tags.push("AUTH");
  }
  if (a.includes("payment") || a.includes("order")) {
    category = "commerce";
    tags.push("COMMERCE");
  }
  if (a.includes("error") || a.includes("exception")) {
    category = "error";
    tags.push("ERROR");
  }
  if (a.includes("upload") || a.includes("file")) {
    category = "file";
    tags.push("FILE");
  }
  if (details && typeof details === "object") {
    const headers = (details as any).headers || {};
    const ua = String(headers["user-agent"] || headers["User-Agent"] || "").toLowerCase();
    if (ua.includes("bot") || ua.includes("crawler") || ua.includes("spider")) tags.push("BOT");
  }
  return { category, tags };
}

export async function evaluateRisk(
  riskEngine: RiskEvaluationEngine,
  data: {
    details: any;
    ip?: string;
    userAgent?: string;
  },
): Promise<{
  riskScore: number;
  riskLevel: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  flags: string[];
  blocked: boolean;
  reason?: string;
}> {
  try {
    const headers = data.details?.headers || {};
    const ua = String(data.userAgent || headers["user-agent"] || headers["User-Agent"] || "unknown");
    const ip = String(
      data.ip || data.details?.ip || data.details?.headers?.["x-forwarded-for"]?.split(",")[0] || "0.0.0.0",
    );
    const device: DeviceFingerprint = {
      canvasEntropy: String(data.details?.device?.canvasEntropy || "na"),
      userAgent: ua,
      timezone: String(data.details?.device?.timezone || "UTC"),
      screenResolution: data.details?.device?.screenResolution,
      language: data.details?.device?.language,
      platform: data.details?.device?.platform,
    };
    const behaviorScore = Number(data.details?.behaviorScore ?? 0.5);
    const assessed = await riskEngine.assessRisk(
      ip,
      device,
      Number.isNaN(behaviorScore) ? 0.5 : Math.max(0, Math.min(1, behaviorScore)),
      ua,
    );
    return {
      riskScore: assessed.overallRisk,
      riskLevel: assessed.riskLevel,
      flags: assessed.flags,
      blocked: assessed.blocked,
      reason: assessed.reason,
    };
  } catch (_e) {
    return { riskScore: 0.5, riskLevel: "LOW", flags: ["EVAL_FALLBACK"], blocked: false };
  }
}

export function encryptRawDetails(
  details: any,
  rawSecret: string,
): { iv: string; tag: string; data: string } | undefined {
  if (!rawSecret || typeof details === "undefined") {
    return undefined;
  }
  try {
    const iv = crypto.randomBytes(12);
    const key = crypto.createHash("sha256").update(rawSecret).digest();
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const plaintext = Buffer.from(JSON.stringify(details), "utf8");
    const enc = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    return { iv: iv.toString("base64"), tag: tag.toString("base64"), data: enc.toString("base64") };
  } catch (_e) {
    logger.warn("[DataCollection] encrypt raw failed");
    return undefined;
  }
}

// 仅供后台路由调用：解密原始详情
export function decryptRawDetails(doc: any, rawSecret: string): any | null {
  try {
    if (!doc?.encryptedRaw || !rawSecret) return null;
    const { iv, tag, data } = doc.encryptedRaw;
    const key = crypto.createHash("sha256").update(rawSecret).digest();
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    const dec = Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]);
    return JSON.parse(dec.toString("utf8"));
  } catch (_e) {
    return null;
  }
}

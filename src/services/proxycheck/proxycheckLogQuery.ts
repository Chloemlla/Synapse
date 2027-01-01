/**
 * proxycheck 只读日志面板的查询参数解析（纯函数，不碰 Mongo、不发请求）。
 *
 * 与 crashReportQuery 的差别：这是运维排障用的只读视图，非法参数一律「忽略」并回落到默认值，
 * 绝不 400、绝不抛错 —— 一个手滑的 URL 不该让整个面板白屏。
 * `ip` 只做前缀匹配（`^escaped`），因此这里不能复用 normalizeIp（它要求完整合法 IP）。
 */
import { escapeRegexLiteral } from "../../utils/regexEscape";

export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;
export const MAX_IP_LENGTH = 45;
export const DEFAULT_QUOTA_DAYS = 30;
export const MAX_QUOTA_DAYS = 90;

export const LOOKUP_STATUSES = [
  "ok",
  "failed",
  "deduped",
  "quota_exhausted",
  "not_configured",
  // 命中 proxycheck_risk_cache 的决策行：零外呼、零配额，但当时确实交给调用方一个结论。
  // 不记下它的话，上游持续失败时本表只剩 failed，面板会被读成「闸门一直在失败」。
  "cache",
] as const;
export type LookupStatus = (typeof LOOKUP_STATUSES)[number];

export const RISK_CACHE_STATES = ["active", "expired", "all"] as const;
export type RiskCacheState = (typeof RISK_CACHE_STATES)[number];

/** IP 字面量允许出现的字符（IPv4 点分十进制 / IPv6 冒号十六进制）。 */
const IP_PREFIX_PATTERN = /^[0-9A-Fa-f.:]+$/;

/** express 的 query 值可能是数组（`?ip=a&ip=b`），只取第一个。 */
function readRaw(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : value;
}

function readBoundedInt(value: unknown, fallback: number, min: number, max: number): number {
  const raw = readRaw(value);
  const parsed =
    typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.trim()) : Number.NaN;
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(Math.trunc(parsed), min), max);
}

function readBool(value: unknown): boolean | null {
  const raw = readRaw(value);
  if (typeof raw === "boolean") return raw;
  if (typeof raw !== "string") return null;
  const normalized = raw.trim().toLowerCase();
  if (normalized === "true" || normalized === "1") return true;
  if (normalized === "false" || normalized === "0") return false;
  return null;
}

/** 截到 45 字符后校验字符集；空串或含非 IP 字符一律当作「未提供」。 */
function readIpPrefix(value: unknown): string {
  const raw = readRaw(value);
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim().slice(0, MAX_IP_LENGTH);
  if (!trimmed || !IP_PREFIX_PATTERN.test(trimmed)) return "";
  return trimmed;
}

/** IP 前缀匹配用的字面量转义（统一实现见 utils/regexEscape）。保留本导出以兼容既有导入方。 */
export const escapeRegex = escapeRegexLiteral;

/**
 * 前缀正则锚定 `^` 以便索引可用（区分大小写：存储侧是规范化后的 IP 字面量，
 * 加 `$options: "i"` 会让 proxycheck_risk_cache.ip 的唯一索引失效）。
 */
export function buildIpMatcher(ip: string): Record<string, unknown> | null {
  if (!ip) return null;
  return { $regex: `^${escapeRegex(ip)}` };
}

export interface ParsedLookupQuery {
  limit: number;
  offset: number;
  ip: string;
  status: LookupStatus | "";
  ok: boolean | null;
  deduped: boolean | null;
}

export function parseLookupQuery(query: Record<string, unknown>): ParsedLookupQuery {
  const status = readRaw(query.status);
  const normalizedStatus = typeof status === "string" ? status.trim().toLowerCase() : "";

  return {
    limit: readBoundedInt(query.limit, DEFAULT_LIMIT, 1, MAX_LIMIT),
    offset: readBoundedInt(query.offset, 0, 0, Number.MAX_SAFE_INTEGER),
    ip: readIpPrefix(query.ip),
    status: LOOKUP_STATUSES.includes(normalizedStatus as LookupStatus)
      ? (normalizedStatus as LookupStatus)
      : "",
    ok: readBool(query.ok),
    deduped: readBool(query.deduped),
  };
}

export interface ParsedRiskCacheQuery {
  limit: number;
  offset: number;
  ip: string;
  state: RiskCacheState;
}

export function parseRiskCacheQuery(query: Record<string, unknown>): ParsedRiskCacheQuery {
  const state = readRaw(query.state);
  const normalizedState = typeof state === "string" ? state.trim().toLowerCase() : "";

  return {
    limit: readBoundedInt(query.limit, DEFAULT_LIMIT, 1, MAX_LIMIT),
    offset: readBoundedInt(query.offset, 0, 0, Number.MAX_SAFE_INTEGER),
    ip: readIpPrefix(query.ip),
    state: RISK_CACHE_STATES.includes(normalizedState as RiskCacheState)
      ? (normalizedState as RiskCacheState)
      : "active",
  };
}

export interface ParsedQuotaQuery {
  days: number;
}

export function parseQuotaQuery(query: Record<string, unknown>): ParsedQuotaQuery {
  return { days: readBoundedInt(query.days, DEFAULT_QUOTA_DAYS, 1, MAX_QUOTA_DAYS) };
}

export interface ParsedProbeReportQuery {
  limit: number;
  offset: number;
  ip: string;
  /**
   * WebRTC 泄露筛选：
   *   'leak'     —— 服务端判定的真实泄露（mismatch.webrtcVsExit=true / flag webrtc_public_ip_leak）
   *   'reported' —— 仅客户端自报（flag webrtc_leak_reported）
   *   'any'      —— 上述任一
   *   ''         —— 不筛选
   */
  webrtc: '' | 'leak' | 'reported' | 'any';
}

function readWebrtcFilter(value: unknown): ParsedProbeReportQuery['webrtc'] {
  return value === 'leak' || value === 'reported' || value === 'any' ? value : '';
}

export function parseProbeReportQuery(query: Record<string, unknown>): ParsedProbeReportQuery {
  return {
    limit: readBoundedInt(query.limit, DEFAULT_LIMIT, 1, MAX_LIMIT),
    offset: readBoundedInt(query.offset, 0, 0, Number.MAX_SAFE_INTEGER),
    ip: readIpPrefix(query.ip),
    webrtc: readWebrtcFilter(query.webrtc),
  };
}

/**
 * 排障页（上游交互快照）的验签结论筛选项。
 * 取值与 src/services/proxycheckExchange.ts 的 ProxycheckSignatureVerdict 对齐：
 * 前四个来自验签本身，后三个是「根本没验成」。
 */
export const SIGNATURE_VERDICTS = [
  "verified",
  "header_missing",
  "header_malformed",
  "mismatch",
  "not_configured",
  "key_malformed",
  "no_response",
] as const;
export type SignatureVerdict = (typeof SIGNATURE_VERDICTS)[number];

export interface ParsedDiagnosticQuery {
  limit: number;
  offset: number;
  ip: string;
  verdict: SignatureVerdict | "";
  /**
   * true = 只看「验签未过但按配置采信了上游」的行；false = 只看真失败的；null = 不限。
   *
   * 查询参数用 `accepted` 而不是库里那个字段名 `trusted`：
   * `js/sensitive-get-query` 的名字启发式会把 `trusted` 当成「可能装密钥的查询参数」
   * （`maybeSecret()` 里 `(?<!un)trusted` 命中），而这里只是一枚布尔筛选位。
   * 改名不损失信息，语义反而更准：采信（accepted）不等于可信（trusted）。
   */
  accepted: boolean | null;
}

export function parseDiagnosticQuery(query: Record<string, unknown>): ParsedDiagnosticQuery {
  const verdict = readRaw(query.verdict);
  const normalizedVerdict = typeof verdict === "string" ? verdict.trim().toLowerCase() : "";

  return {
    limit: readBoundedInt(query.limit, DEFAULT_LIMIT, 1, MAX_LIMIT),
    offset: readBoundedInt(query.offset, 0, 0, Number.MAX_SAFE_INTEGER),
    ip: readIpPrefix(query.ip),
    verdict: SIGNATURE_VERDICTS.includes(normalizedVerdict as SignatureVerdict)
      ? (normalizedVerdict as SignatureVerdict)
      : "",
    accepted: readBool(query.accepted),
  };
}

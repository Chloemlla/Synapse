/**
 * 「排除某个请求」筛选的解析（审计日志与客户端遥测共用）。
 *
 * 为什么需要它：管理端列表最常被两类噪音淹没——探活/状态轮询（`GET /api/admin/user/fingerprint/status`）
 * 与遥测自身的上报（`POST /api/client-telemetry/report`）。只靠「看什么」的筛选，用户只能
 * 反复修改路径条件来躲开它们；这里提供的是**否选**：一次性列出不要看的那几类请求。
 *
 * 语法（逗号分隔，单个条目内允许空格分隔方法与路径）：
 *   exclude=GET /api/admin/user/fingerprint/status,POST /api/client-telemetry/report
 *   exclude=/api/admin/user/fingerprint/status     // 不限方法
 *
 * 解析失败的条目直接丢弃而不是报错：排除条件写歪不该把整页变成 400。
 */

const MAX_ENTRIES = 20;
const MAX_PATH_LENGTH = 300;
const ALLOWED_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

export interface PathExclusion {
  /** 大写 HTTP 方法；`null` 表示不限方法。 */
  method: string | null;
  /** 路径前缀（去掉 query/hash）。 */
  path: string;
}

function normalizePath(value: string): string {
  const withoutQuery = value.split(/[?#]/)[0] || "";
  const collapsed = withoutQuery.replace(/\/{2,}/g, "/").slice(0, MAX_PATH_LENGTH).trim();
  if (!collapsed) return "";
  return collapsed.startsWith("/") ? collapsed : `/${collapsed}`;
}

/** 只保留可打印 ASCII 的路径字符集：排除条件不进正则拼接，但也不接受奇怪字符。 */
function isSafePath(value: string): boolean {
  return /^[A-Za-z0-9/_.~:%+-]+$/.test(value);
}

export function parsePathExclusions(raw: unknown): PathExclusion[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  const result: PathExclusion[] = [];
  const seen = new Set<string>();
  for (const chunk of raw.split(",")) {
    const entry = chunk.trim();
    if (!entry) continue;

    let method: string | null = null;
    let pathPart = entry;
    const withMethod = /^([A-Za-z]+)\s+(.+)$/.exec(entry);
    if (withMethod) {
      const candidate = withMethod[1].toUpperCase();
      if (ALLOWED_METHODS.has(candidate)) {
        method = candidate;
        pathPart = withMethod[2];
      }
    }

    const path = normalizePath(pathPart);
    if (!path || !isSafePath(path)) continue;
    const key = `${method ?? "*"} ${path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ method, path });
    if (result.length >= MAX_ENTRIES) break;
  }
  return result;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 路径前缀匹配（`/api/x` 命中 `/api/x/1`，不命中 `/api/xyz`）。 */
export function pathPrefixRegex(path: string): RegExp {
  return new RegExp(`^${escapeRegex(path)}(?:[/?#]|$)`);
}

/**
 * 审计日志的排除条件。审计行自带 `method` 与 `path`，所以按「方法 + 路径前缀」精确匹配；
 * 不限方法的条目只按路径前缀。
 */
export function buildAuditExclusionClauses(exclusions: readonly PathExclusion[]): Record<string, unknown>[] {
  return exclusions.map((entry) =>
    entry.method
      ? { method: entry.method, path: pathPrefixRegex(entry.path) }
      : { path: pathPrefixRegex(entry.path) },
  );
}

/**
 * 客户端遥测的排除条件。遥测里有两处「路径」：
 *  - 顶层 `path`：出错时用户所在的**页面**路径；
 *  - `context.path` + `context.method`：接口失败事件里的**请求**目标（见前端 reportClientNetworkFailure）。
 * 带方法的条目按 context 匹配；不限方法的条目两处都算。
 */
export function buildTelemetryExclusionClauses(exclusions: readonly PathExclusion[]): Record<string, unknown>[] {
  return exclusions.map((entry) => {
    const regex = pathPrefixRegex(entry.path);
    if (entry.method) {
      return { $and: [{ "context.method": entry.method }, { "context.path": regex }] };
    }
    return { $or: [{ path: regex }, { "context.path": regex }] };
  });
}

import type { NextFunction, Request, Response } from "express";
import {
  earlyRouteModules,
  getModuleScopes,
  postTamperRouteModules,
  preDocsRouteModules,
  preParserRouteModules,
  preTamperRouteModules,
  routeLimiterModules,
} from "../routes";
import { securityBypassPolicy } from "../security/securityPolicy";
import logger from "../utils/logger";

// ========== 缓存环境变量 ==========
// WAF_ENABLED 开关由 app.ts 控制是否挂载，此处不再判断

// 预编译正则（模块加载时编译一次，不在请求中重复创建）
const DANGEROUS_CHARS = /[<>{}`;\\]/;
// G1-01: SQL 注入检测正则去掉了 `\s+.+\s+` 这类邻接量词（对 "select"+N 个空格
// 会触发 O(N^2) 回溯，实测单请求可达 4s），改为单词边界 + 有界中段，最坏线性。
const SQL_INJECTION_PATTERN =
  /\b(select\b[\s\S]{0,64}\bfrom\b|insert\s+into|update\b[\s\S]{0,64}\bset\b|delete\s+from|drop\s+(table|database)|union\s+(all\s+)?select|or\s+1\s*=\s*1|and\s+1\s*=\s*1|;\s*(drop|delete|update|insert))\b/i;
const XSS_PATTERN =
  /<script|javascript:|on(error|load|click|mouseover)\s*=|eval\s*\(|document\.(cookie|write|location)|window\.(location|open)/i;
// G1-19: 命令注入 / 路径穿越检测（此前只在注释里声明、代码里不存在）。仅对 URL
// 路径与 query 生效；body 白名单字段走 relaxed 检查，避免误伤 curlCommand 等。
// 命令注入要求"分隔符 + 知名 shell 命令"，是廉价高信号；不匹配裸 `$(...)`/`${}`，
// 以免误伤内容字段里的模板字面量示例。
// G1-20: 原 `(?:;|\||&&|\n)\s*` 中 \n 同时可作分隔符又被 \s* 吞掉，同一段换行会从
// 多个起点重复回溯（O(N^2) ReDoS）。拆成两条线性分支，语言不变：
//   硬分隔符(; | &&) + 任意空白，或 换行 + 非换行空白，随后紧跟知名命令。
const COMMAND_INJECTION_PATTERN =
  /(?:(?:;|\||&&)\s*|\n[^\S\n]*)(?:rm|wget|curl|nc|bash|sh|powershell|cmd|python|perl|node|sudo|kill|mkfs|dd|chmod|chown)\b/i;
const PATH_TRAVERSAL_PATTERN = /\.\.(?:\/|\\)/i;
// SQL 注入载荷常常完全不含 `<>{}\`;\\`` 这类危险字符（`admin' OR 1=1 --`），
// 而 isSafeValue 的「危险字符 -> 再跑 SQLi/XSS」快速路径会把它直接放行。
// 这里用一个便宜的引号/注释提示先筛：只有同时出现提示与 SQL 结构才判定为注入，
// 既堵住无危险字符的注入，又不会因为自然语言里出现 "select ... from" 而误拦（无引号/注释不触发）。
const SQLI_HINT_PATTERN = /['"`]|--|\/\*/;
// URL 编码检测：只在包含 % 时才做 decode，避免无意义的 decode 开销
const HAS_PERCENT = /%/;

// 单值扫描上限：**不是**「超过就判不安全」的闸门，只是「超过就不再逐层百分号解码」。
// 长度本身不是攻击特征 —— 旧实现把超过 2048 字符的 body 值直接判为不安全，于是
// 任何正常的大字段都被拦成 `400 请求内容包含非法字符`（生产事故：POST /api/geogebra/shares
// 带封面必定失败，那张 150×297 的 PNG 封面 data URL 就有 2579 字符）。
// 现在超长值仍跑同一组**线性**正则（G1-01/G1-20 已把回溯风险消掉），代价与 body 解析同阶。
const MAX_SCAN_LENGTH = 1024 * 1024;
// G1-01: 解码后长度上限，防止 "%2525..." 层层展开把输入放大成数十倍再做正则。
const MAX_DECODED_LENGTH = 4096;

// body 字段白名单（动态，可由其他模块注册）
const BODY_FIELD_WHITELIST = new Set<string>();

// 白名单前缀集合（整棵子树跳过，如 deviceSignals.*）
const WHITELIST_PREFIX_SET = new Set<string>();

// ========== 预计算 WAF 绕过查找表（启动时构建一次） ==========
// 把 RouteModule.securityBypass.waf 的明确声明（true/false）预计算成 Map，
// 避免每次请求都遍历全部路由模块。请求时按路径从深到浅逐级 Map 命中，
// 取最具体的模块声明；"mixed" 与未声明保持原语义，落入静态策略兜底。
// 键取 getModuleScopes 的真实治理作用域而非 mount path：两者可以不同（lumen 挂在 "/"、
// 作用域声明为 /api/lumen），按 mount path 建表会把绕过挂到错误的前缀上，根挂载还会被
// 规范化成空串而被整条丢掉。
const wafModuleBypassMap = new Map<string, boolean>();

for (const module of [
  ...routeLimiterModules,
  ...preParserRouteModules,
  ...earlyRouteModules,
  ...preDocsRouteModules,
  ...preTamperRouteModules,
  ...postTamperRouteModules,
]) {
  const entry = module.securityBypass?.waf;
  if (!entry || entry.value === undefined || entry.value === "mixed") continue;
  for (const scope of getModuleScopes(module)) {
    wafModuleBypassMap.set(scope, entry.value === true);
  }
}

// 遗留静态策略兜底（与 securityBypassPolicy.waf 一致），同样只构建一次。
const wafStaticExactPaths = new Set<string>();
const wafStaticPrefixPaths: string[] = [];
for (const rule of securityBypassPolicy.waf) {
  const value = rule.value.replace(/\/+$/, "");
  if (!value) continue;
  if (rule.match === "exact") {
    wafStaticExactPaths.add(value);
  } else {
    wafStaticPrefixPaths.push(value);
  }
}

/** 判断请求路径是否绕过 WAF 检查（预计算 Map + 静态策略兜底）。 */
/**
 * 该路径是否命中 WAF 绕过表。导出是为了让它可被治理/回归用例核对（RC-48）——
 * “邮件路径没有前缀豁免”这类约定必须能用用例钉住，而不是靠人看代码。
 */
export function isWafBypassPath(pathname: string): boolean {
  let scope = pathname.replace(/\/+$/, "");
  while (scope) {
    const flag = wafModuleBypassMap.get(scope);
    if (flag !== undefined) return flag;
    const slash = scope.lastIndexOf("/");
    if (slash <= 0) break;
    scope = scope.slice(0, slash);
  }

  const normalized = pathname.replace(/\/+$/, "");
  if (wafStaticExactPaths.has(normalized)) return true;
  for (const prefix of wafStaticPrefixPaths) {
    if (normalized === prefix || normalized.startsWith(`${prefix}/`)) return true;
  }
  return false;
}

/**
 * 注册 WAF body 字段白名单
 *
 * 被注册的字段（及其子树）在 WAF 检查时会被跳过，不做 SQL 注入 / XSS 检测。
 * 适用于本身就会包含特殊字符的业务字段（如 HTML 内容、用户代理字符串等）。
 *
 * @param fields - 要加入白名单的字段名/路径，支持点号嵌套（如 `'deviceSignals.navigator.userAgent'`）。
 *                 命中的 key 会跳过该 key 下的整棵子树；**匹配与深度无关**——
 *                 `'ua'` 既命中顶层 `ua`，也命中 `latestFingerprint.ua`、`fingerprints[0].ua`。
 *
 * @example
 * ```ts
 * import { addWafWhitelist } from '../middleware/wafMiddleware';
 *
 * // 在模块初始化时注册自身需要跳过 WAF 检查的字段
 * addWafWhitelist('html', 'markdown', 'content');
 * addWafWhitelist('deviceSignals'); // 跳过 deviceSignals 整棵子树
 * ```
 */
export function addWafWhitelist(...fields: string[]): void {
  for (const f of fields) {
    if (!f || typeof f !== "string") continue;
    BODY_FIELD_WHITELIST.add(f);
    // 提取顶层 key 作为前缀（用于快速跳过整棵子树）
    const dot = f.indexOf(".");
    if (dot > 0) {
      WHITELIST_PREFIX_SET.add(f.substring(0, dot));
    }
  }
}

/** URL 解码（仅在含 % 时执行，最多 3 层，解码后长度超限即停） */
function deepDecode(str: string): string {
  if (!HAS_PERCENT.test(str)) return str;
  // 超长值（图片 data URL、长文本）不做解码：decodeURIComponent 是 O(n) 但会放大输入，
  // 而这类字段本来就不该含百分号编码的载荷。原始文本仍会被下面的正则扫描。
  if (str.length > MAX_SCAN_LENGTH) return str;
  let decoded = str;
  for (let i = 0; i < 3; i++) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      if (next.length > MAX_DECODED_LENGTH) return decoded; // 防展开放大
      decoded = next;
    } catch {
      break;
    }
  }
  return decoded;
}

/** 攻击模式集合（SQLi / XSS / 命令注入 / 路径穿越）。用于 URL 路径检查。 */
function matchesAttackPatterns(val: string): boolean {
  return (
    SQL_INJECTION_PATTERN.test(val) ||
    XSS_PATTERN.test(val) ||
    COMMAND_INJECTION_PATTERN.test(val) ||
    PATH_TRAVERSAL_PATTERN.test(val)
  );
}

/** 检查单个字符串值是否安全（非白名单字段）。 */
function isSafeValue(raw: string): boolean {
  // 不按长度短路：长度由 body 解析器的 10MB 上限兜住，这里只管内容形貌。
  const val = deepDecode(raw);
  // G1-19: 命令注入 / 路径穿越是廉价线性正则，不依赖危险字符门槛，先跑。
  if (COMMAND_INJECTION_PATTERN.test(val) || PATH_TRAVERSAL_PATTERN.test(val)) return false;
  // 无危险字符的 SQL 注入（如 `' OR 1=1 --`）在这里拦下；自然语言无引号/注释不触发。
  if (SQLI_HINT_PATTERN.test(val) && SQL_INJECTION_PATTERN.test(val)) return false;
  // 快速路径：先检查最廉价的危险字符，大部分正常值在这里就通过了
  if (!DANGEROUS_CHARS.test(val)) return true;
  // 有危险字符才做更昂贵的 SQLi/XSS 匹配
  if (SQL_INJECTION_PATTERN.test(val) || XSS_PATTERN.test(val)) return false;
  // 含危险字符但不匹配攻击模式，仍然拦截
  return false;
}

/**
 * 白名单字段的宽松检查（G1-03）：跳过"含危险字符即拦截"的强门槛（否则
 * html/markdown/message 等字段连正常尖括号都被拦），但攻击载荷仍被拦：
 *   - 命令注入 / 路径穿越：廉价高信号，无条件拦截（防 `; rm`、`../` 等）；
 *   - SQLi/XSS：仅在值含危险字符时检测——自然语言如 "select a from b" 无危险字符，
 *     正常放行，不会误伤 TTS/富文本；`'; DROP`、`<script>` 等载荷仍被拦。
 * 从而避免"字段名白名单全局绕过"——攻击者在任意接口把 payload 塞进 text/content
 * 等字段即可整体绕过 WAF。
 */
function isSafeRelaxedValue(raw: string): boolean {
  const val = deepDecode(raw);
  if (COMMAND_INJECTION_PATTERN.test(val) || PATH_TRAVERSAL_PATTERN.test(val)) return false;
  if (!DANGEROUS_CHARS.test(val)) return true;
  return !(SQL_INJECTION_PATTERN.test(val) || XSS_PATTERN.test(val));
}

/**
 * 判断某个 key 是否在白名单内（`checkObject` 的 body 遍历用）。
 *
 * 匹配与深度无关，因为 body 里的字段经常是“存储后原样回传”的形状：
 * 管理端编辑用户时会把整个用户文档回传，UA 串落在 `latestFingerprint.ua`（第 2 层）里，
 * 而真实 UA 一定带 `;`（`Mozilla/5.0 (Windows NT 10.0; Win64; x64) …`），
 * 若只在顶层匹配，就会把正常操作拦成 400（生产事故：PUT /api/admin/users/:id）。
 * 白名单只是换成 relaxed 检查，命令注入 / 路径穿越 / SQLi / XSS 仍会被拦。
 */
function isWhitelistedField(key: string): boolean {
  return BODY_FIELD_WHITELIST.has(key) || WHITELIST_PREFIX_SET.has(key);
}

/** 递归检查对象（迭代式，减少调用栈开销）。白名单字段仍做攻击模式检查（relaxed）。 */
function checkObject(obj: any): string | null {
  // 用栈代替递归，避免深层嵌套时的函数调用开销
  const stack: Array<{ val: any; path: string; depth: number; whitelisted: boolean }> = [
    { val: obj, path: "", depth: 0, whitelisted: false },
  ];

  while (stack.length > 0) {
    const { val, path, depth, whitelisted } = stack.pop()!;
    if (val === null || val === undefined) continue;
    // Reject unsupported depth instead of silently skipping an uninspected subtree.
    if (depth > 10) return path || 'request-depth-limit';

    if (typeof val === "string") {
      // G1-03: 白名单字段不再整棵跳过，改为 relaxed 检查（攻击模式仍拦截）
      const safe = whitelisted ? isSafeRelaxedValue(val) : isSafeValue(val);
      if (!safe) return path || "value";
      continue;
    }

    if (typeof val !== "object") continue;

    if (Array.isArray(val)) {
      for (let i = val.length - 1; i >= 0; i--) {
        stack.push({ val: val[i], path: `${path}[${i}]`, depth: depth + 1, whitelisted });
      }
    } else {
      const entries = Object.entries(val);
      for (let i = entries.length - 1; i >= 0; i--) {
        const [key, v] = entries[i];
        const childPath = path ? `${path}.${key}` : key;
        // 白名单 key 在任意深度都将其整棵子树标记为 whitelisted（仍做攻击模式检查）
        const childWhitelisted = whitelisted || isWhitelistedField(key);
        stack.push({ val: v, path: childPath, depth: depth + 1, whitelisted: childWhitelisted });
      }
    }
  }

  return null;
}

/** 检查 query 值（递归处理数组/嵌套对象；G1-08：此前数组值被整体跳过）。 */
function findUnsafeQueryValue(val: unknown, path: string): string | null {
  if (typeof val === "string") {
    return isSafeValue(val) ? null : path;
  }
  if (Array.isArray(val)) {
    for (let i = val.length - 1; i >= 0; i--) {
      const bad = findUnsafeQueryValue(val[i], `${path}[${i}]`);
      if (bad) return bad;
    }
    return null;
  }
  if (val && typeof val === "object") {
    for (const key of Object.keys(val as Record<string, unknown>)) {
      const bad = findUnsafeQueryValue((val as Record<string, unknown>)[key], `${path}.${key}`);
      if (bad) return bad;
    }
    return null;
  }
  return null;
}

/**
 * WAF 中间件（性能优化版）
 * - 环境变量缓存避免每次读 process.env
 * - 快速路径跳过（GET/HEAD/OPTIONS 无 body 检查）
 * - 迭代式 body 检查替代递归
 * - 仅在含 % 时做 URL decode
 */
export function wafMiddleware(req: Request, res: Response, next: NextFunction) {
  const rawPath = req.path;
  // 快速判断非 /api/（G1-02：兼容 /Api/ 等大小写变体，避免大小写绕过）
  const c1 = rawPath.charCodeAt(1);
  if (rawPath.charCodeAt(0) !== 47 || (c1 !== 97 && c1 !== 65) || rawPath.charCodeAt(4) !== 47) return next();
  const p = rawPath.toLowerCase();
  if (!p.startsWith("/api/")) return next();

  if (isWafBypassPath(p)) return next();

  // G1-19: 检查 URL 路径本身（解码后）的 SQLi/XSS/命令注入/路径穿越
  const decodedPath = deepDecode(p);
  if (matchesAttackPatterns(decodedPath)) {
    logger.warn(`[WAF] 拦截可疑路径: ${rawPath}`, { ip: req.ip, path: p });
    return res.status(400).json({ error: "路径包含非法字符" });
  }

  // GET/HEAD/OPTIONS 通常无 body，只检查 query
  const method = req.method;
  const hasBody = method === "POST" || method === "PUT" || method === "PATCH";

  // 检查 query 参数（G1-08：递归检查数组/嵌套对象值）
  const query = req.query;
  if (query) {
    const keys = Object.keys(query);
    for (let i = 0; i < keys.length; i++) {
      const bad = findUnsafeQueryValue(query[keys[i]], keys[i]);
      if (bad) {
        logger.warn(`[WAF] 拦截可疑 query 参数: ${bad}`, { ip: req.ip, path: p });
        return res.status(400).json({ error: "参数包含非法字符" });
      }
    }
  }

  // 检查 body
  if (hasBody && req.body && typeof req.body === "object") {
    const badField = checkObject(req.body);
    if (badField) {
      logger.warn(`[WAF] 拦截可疑 body 字段: ${badField}`, { ip: req.ip, path: p, method });
      return res.status(400).json({ error: "请求内容包含非法字符" });
    }
  }

  next();
}

// ========== 默认白名单注册（项目内置字段） ==========
addWafWhitelist(
  // 设备指纹
  "deviceSignals",
  "deviceSignals.navigator.userAgent",
  "deviceSignals.navigator.appVersion",
  "deviceSignals.navigator.platform",
  "deviceSignals.navigator.vendor",
  "deviceSignals.navigator.product",
  "deviceSignals.navigator.plugins",
  "deviceSignals.navigator.languages",
  "deviceSignals.navigator.doNotTrack",
  "deviceSignals.navigator.uaData",
  "deviceSignals.canvas",
  "deviceSignals.screen.o",
  "deviceSignals.timezone.tz",
  // 通用 UA 字段
  "userAgent",
  "ua",
  // 富文本 / 内容字段
  "html",
  "text",
  "content",
  "message",
  "markdown",
  // TTS / 命令
  "input",
  "curlCommand",
  // IPFS
  "ipfsUploadUrl",
  "ipfsUa",
  "bypassUAKeyword",
  // 防篡改
  "originalContent",
  "tamperContent",
  "url",
  "filePath",
  "checksum",
  // 其他业务字段
  "consent.checksum",
  "description",
  "instructions",
  "keySequence",
  // 图片 data URL（GeoGebra 分享封面等）：`data:image/png;base64,` 自带分号，
  // 属于结构字符而非攻击特征，必须走 relaxed 档。攻击载荷（`<script>`、`; rm`、
  // `../`）在 relaxed 档里仍被拦，且服务端只把它解码成 PNG 字节、以 image/png +
  // nosniff 回传，不会当 HTML 渲染。
  "coverDataUrl",
);

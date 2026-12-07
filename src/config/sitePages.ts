/**
 * 站点页面登记表：**普通用户与普通管理员**能看到哪些前端页面。
 *
 * 与管理面板的 `adminPages.ts` 分工：
 *  - `adminPages.ts` 回答「普通管理员能进哪些管理页、对应哪些管理接口」，仍由
 *    `admin-scope` 那套配置控制；
 *  - 本文件回答「整个站点有哪些页面、默认给谁看、对应哪些接口」，由
 *    `page-access` 那套配置控制（超管在 `/admin/page-access` 里勾选与下线）。
 *
 * 三条约定：
 *  1. `key` 是稳定标识，配置里存的就是它；改名等于换了一个页面，旧配置会失效（fail-closed）。
 *  2. `apiPrefixes` 用于请求侧拒绝：没有该页面权限的账号直接打这批接口会被 403，
 *     而不是「页面进不去但接口还能刷」。
 *  3. 只登记**可以下线**的页面。个人中心、政策页、登录流程这类「没有就不成站点」的页面
 *     不登记，避免一次误操作把账号自救的入口关掉。
 */

export type SiteRole = "user" | "admin" | "superadmin";

export interface SitePageDefinition {
  key: string;
  label: string;
  /** 前端路由（用于导航过滤与深链守卫）。 */
  path: string;
  /** 默认可见的角色；未在配置里显式指定时按它算。 */
  defaultRoles: readonly SiteRole[];
  /**
   * 该页面对应的后端接口前缀（前缀匹配：相等或以 `<prefix>/` 开头）。
   * 空数组 = 页面纯前端，或接口与公开页面共用、不适合按页面拦截。
   */
  apiPrefixes: readonly string[];
  /** 页面分组，配置界面按它分栏。 */
  group: "核心" | "工具" | "娱乐" | "信息" | "管理";
}

export const SITE_PAGES: readonly SitePageDefinition[] = [
  { key: "tts", label: "语音合成", path: "/tts", defaultRoles: ["user", "admin"], apiPrefixes: ["/api/tts"], group: "核心" },
  { key: "transcribe", label: "语音转文本", path: "/transcribe", defaultRoles: ["user", "admin"], apiPrefixes: ["/api/transcribe"], group: "核心" },
  // 商店与资源是公开可见的产品面，接口与首页/详情页共用，不做按页面拦截。
  { key: "store", label: "资源商店", path: "/store", defaultRoles: ["user", "admin"], apiPrefixes: [], group: "核心" },
  { key: "translate", label: "文本翻译", path: "/translate", defaultRoles: ["user", "admin"], apiPrefixes: ["/api/translate", "/api/deeplx"], group: "核心" },
  { key: "image-upload", label: "图片上传", path: "/image-upload", defaultRoles: ["user", "admin"], apiPrefixes: ["/api/ipfs", "/api/image-data"], group: "工具" },
  { key: "geogebra", label: "GeoGebra 工作台", path: "/geogebra", defaultRoles: ["user", "admin"], apiPrefixes: ["/api/geogebra"], group: "工具" },
  { key: "pixel", label: "Pixel 自助折扣", path: "/pixel", defaultRoles: ["user", "admin"], apiPrefixes: ["/api/pixel"], group: "工具" },
  // B 站登录态同步：接口只服务本页与配套扩展，整段前缀参与页面下线/授权判定。
  { key: "bilibili-sync", label: "B 站登录态同步", path: "/bilibili-sync", defaultRoles: ["user", "admin"], apiPrefixes: ["/api/bilibili-cookie-sync"], group: "工具" },
  { key: "shortlink", label: "公共短链", path: "/public-shortlink", defaultRoles: ["admin"], apiPrefixes: [], group: "工具" },
  { key: "case-converter", label: "大小写转换", path: "/case-converter", defaultRoles: ["user", "admin"], apiPrefixes: [], group: "工具" },
  { key: "word-count", label: "字数统计", path: "/word-count", defaultRoles: ["user", "admin"], apiPrefixes: [], group: "工具" },
  { key: "age-calculator", label: "年龄计算", path: "/age-calculator", defaultRoles: ["user", "admin"], apiPrefixes: [], group: "工具" },
  { key: "tianshi", label: "天时", path: "/tianshi", defaultRoles: ["user", "admin"], apiPrefixes: ["/api/tianshi"], group: "工具" },
  { key: "vt-ratios", label: "v-t 图比例", path: "/vt-ratios", defaultRoles: ["admin"], apiPrefixes: [], group: "工具" },
  { key: "markdown-export", label: "MD 导出", path: "/markdown-export", defaultRoles: ["admin"], apiPrefixes: [], group: "工具" },
  { key: "doc-convert", label: "MD 转 Word", path: "/doc-convert", defaultRoles: ["admin"], apiPrefixes: ["/api/doc-tool"], group: "工具" },
  { key: "github-billing", label: "GitHub 账单", path: "/github-billing", defaultRoles: ["admin"], apiPrefixes: ["/api/github-billing"], group: "工具" },
  { key: "modlist", label: "模组列表", path: "/modlist", defaultRoles: ["admin"], apiPrefixes: ["/api/modlist"], group: "工具" },
  { key: "outemail", label: "外部邮件", path: "/outemail", defaultRoles: ["admin"], apiPrefixes: ["/api/outemail"], group: "工具" },
  { key: "lottery", label: "抽奖系统", path: "/lottery", defaultRoles: ["user", "admin"], apiPrefixes: ["/api/lottery"], group: "娱乐" },
  { key: "tiger-adventure", label: "老虎冒险", path: "/tiger-adventure", defaultRoles: ["user", "admin"], apiPrefixes: [], group: "娱乐" },
  { key: "coin-flip", label: "硬币翻转", path: "/coin-flip", defaultRoles: ["user", "admin"], apiPrefixes: ["/api/coin-flip"], group: "娱乐" },
  { key: "librechat", label: "LibreChat", path: "/librechat", defaultRoles: ["user", "admin"], apiPrefixes: ["/api/librechat"], group: "娱乐" },
  { key: "fbi-wanted", label: "FBI 通缉", path: "/fbi-wanted", defaultRoles: ["user", "admin"], apiPrefixes: [], group: "信息" },
  { key: "anti-counterfeit", label: "安踏防伪", path: "/anti-counterfeit", defaultRoles: ["user", "admin"], apiPrefixes: [], group: "信息" },
  { key: "campus-emergency", label: "校园紧急", path: "/campus-emergency", defaultRoles: ["admin"], apiPrefixes: [], group: "信息" },
  { key: "api-docs", label: "API 文档", path: "/api-docs", defaultRoles: ["admin"], apiPrefixes: [], group: "信息" },
  // 支持中心（工单）：普通用户与管理员都要用，因此默认两者可见；管理员入口在 /admin/support。
  { key: "support", label: "支持中心", path: "/support", defaultRoles: ["user", "admin"], apiPrefixes: ["/api/tickets"], group: "信息" },
  { key: "logshare", label: "日志分享", path: "/logshare", defaultRoles: ["admin"], apiPrefixes: ["/api/logshare"], group: "工具" },
  { key: "demo", label: "演示中心", path: "/demo", defaultRoles: ["admin"], apiPrefixes: [], group: "信息" },
  { key: "smart-human-check", label: "人机验证测试", path: "/smart-human-check", defaultRoles: ["admin"], apiPrefixes: [], group: "信息" },
  { key: "notification-test", label: "通知测试", path: "/notification-test", defaultRoles: ["admin"], apiPrefixes: [], group: "信息" },
];

const BY_KEY = new Map(SITE_PAGES.map((page) => [page.key, page]));

/**
 * 这些接口前缀**不参与**页面拦截：登录/会话/自助资料/公告/健康检查是「没有就不成站点」的路径，
 * 一旦被页面下线连带拒绝，超管自己都可能进不来。
 */
export const SITE_GATE_EXEMPT_PREFIXES: readonly string[] = [
  "/api/auth",
  "/api/totp",
  "/api/passkey",
  "/api/email",
  "/api/verification",
  "/api/admin/user",
  "/api/admin/verify-access",
  "/api/admin/admin-scope",
  "/api/admin/page-access",
  "/api/health",
  "/api/status",
  "/api/frontend-config",
  "/api/announcement",
  "/api/page-access",
  // GeoGebra 公开分享：分享链接本身对所有人可读（路由也没有认证），
  // 登录用户缺少工作台权限时不该被连坐挡掉别人发给他的分享。
  "/api/geogebra/shares",
];

export function getSitePage(key: string): SitePageDefinition | undefined {
  return BY_KEY.get(key);
}

export function listSitePageKeys(): string[] {
  return SITE_PAGES.map((page) => page.key);
}

export function defaultSitePagesForRole(role: SiteRole): string[] {
  return SITE_PAGES.filter((page) => page.defaultRoles.includes(role)).map((page) => page.key);
}

/** 请求路径 → 页面（按前缀最长匹配）。没有登记的前缀返回 null（不拦截）。 */
export function resolveSitePageForApiPath(pathname: string): SitePageDefinition | null {
  let best: SitePageDefinition | null = null;
  let bestLength = -1;
  for (const page of SITE_PAGES) {
    for (const prefix of page.apiPrefixes) {
      if (pathname !== prefix && !pathname.startsWith(`${prefix}/`)) continue;
      // 用**命中的那个前缀**比长度，而不是页面上的第一个前缀：一个页面可以挂多个前缀。
      if (prefix.length > bestLength) {
        best = page;
        bestLength = prefix.length;
      }
    }
  }
  return best;
}

export function isSiteGateExempt(pathname: string): boolean {
  return SITE_GATE_EXEMPT_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

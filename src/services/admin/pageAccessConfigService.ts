import logger from "../../utils/logger";
import {
  SITE_PAGES,
  defaultSitePagesForRole,
  listSitePageKeys,
  resolveSitePageForApiPath,
  type SitePageDefinition,
  type SiteRole,
} from "../../config/sitePages";
import { getAdminPage, listAdminPageKeys, resolveAdminPagesForPath } from "../../config/adminPages";
import { getPageAccessConfigModel, type PageAccessConfigDoc } from "../../models/pageAccessConfigModel";
import { mongoose } from "../infra/mongoService";
import {
  PAGE_ACCESS_CONFIG_CACHE_KEY,
  invalidateSharedConfig,
  readSharedConfig,
  writeSharedConfig,
} from "./accessConfigCache";

const SCOPE_KEY = "site-pages";
/** 每个已登录请求都会问一次，15 秒缓存足够让「改完立刻生效」与「不读库」同时成立。 */
const CACHE_TTL_MS = 15_000;

export interface PageAccessConfig {
  /** 已下线页面（含管理页 key）。 */
  disabled: string[];
  /** 角色默认可见页面（未在配置里出现时用登记表默认值）。 */
  rolePages: Record<"user" | "admin", string[]>;
  /** 按用户追加的页面（在角色集合之上做并集）。 */
  perUser: Record<string, string[]>;
  /** 按用户收回的页面（在角色集合之上做差集，优先于 perUser）。 */
  perUserRevoked: Record<string, string[]>;
  updatedAt: string | null;
  updatedBy: string;
  isDefault: boolean;
}

export interface PageAccessView extends PageAccessConfig {
  /** 配置界面用：站点页面清单（含默认角色与接口范围数量）。 */
  sitePages: Array<SitePageDefinition & { apiScopeCount: number }>;
  /** 可一并下线的管理页（key 来自 adminPages）。 */
  adminPages: Array<{ key: string; label: string }>;
}

let cache: { value: PageAccessConfig; expiresAt: number } | null = null;

function normalizeKeys(input: unknown, allowed: ReadonlySet<string>): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  for (const raw of input) {
    if (typeof raw !== "string") continue;
    const key = raw.trim();
    if (!key || !allowed.has(key)) continue;
    seen.add(key);
  }
  return [...seen];
}

const SITE_KEYS = new Set(listSitePageKeys());
/**
 * 普通用户**可能**被授予的页面：登记表里 `defaultRoles` 含 user 的那些。
 * 管理员专属页面（日志分享、外部邮件等）即使写进 rolePages.user 也不接受——
 * 它们的前端路由与后端接口都有管理员闸门，授了只会得到「页面能开、请求全 403」。
 */
const USER_GRANTABLE_KEYS = new Set(
  SITE_PAGES.filter((page) => page.defaultRoles.includes("user")).map((page) => page.key),
);
const ADMIN_KEYS = new Set(listAdminPageKeys());
const DISABLEABLE_KEYS = new Set([...SITE_KEYS, ...ADMIN_KEYS]);

function defaults(): PageAccessConfig {
  return {
    disabled: [],
    rolePages: {
      user: defaultSitePagesForRole("user"),
      admin: defaultSitePagesForRole("admin"),
    },
    perUser: {},
    perUserRevoked: {},
    updatedAt: null,
    updatedBy: "",
    isDefault: true,
  };
}

function toRecord(
  perUser: PageAccessConfigDoc["perUser"],
  allowed: ReadonlySet<string> = SITE_KEYS,
): Record<string, string[]> {
  if (!perUser) return {};
  const entries = perUser instanceof Map ? [...perUser.entries()] : Object.entries(perUser);
  const record: Record<string, string[]> = {};
  for (const [userId, pages] of entries) {
    const key = userId.trim();
    if (!key) continue;
    record[key] = normalizeKeys(pages, allowed);
  }
  return record;
}

async function loadFromStore(): Promise<PageAccessConfig> {
  try {
    // 库没连上时直接走默认值：mongoose 默认会**缓冲**查询直到连接恢复（最长 10 秒），
    // 而本判定在每个已登录请求上都会跑——缓冲会把「库抖动」放大成整站请求挂起。
    // 放在 try 里也顺便兜住测试替身只 stub 了部分 mongoService 的情况。
    if (!mongoose?.connection || mongoose.connection.readyState !== 1) return defaults();
    const doc = (await getPageAccessConfigModel().findOne({ scopeKey: SCOPE_KEY }).lean()) as PageAccessConfigDoc | null;
    if (!doc) return defaults();
    return {
      disabled: normalizeKeys(doc.disabled, DISABLEABLE_KEYS),
      rolePages: {
        user: normalizeKeys(doc.rolePages?.user, USER_GRANTABLE_KEYS),
        admin: normalizeKeys(doc.rolePages?.admin, SITE_KEYS),
      },
      perUser: toRecord(doc.perUser, USER_GRANTABLE_KEYS),
      perUserRevoked: toRecord(doc.perUserRevoked, SITE_KEYS),
      updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : null,
      updatedBy: doc.updatedBy || "",
      isDefault: false,
    };
  } catch (error) {
    // 读不到配置时用登记表默认值：这是**收窄**而不是放宽，也不会因为库抖动把整站页面关掉。
    logger.warn("[PageAccess] 读取页面可见性配置失败，暂用默认值", {
      error: error instanceof Error ? error.message : String(error),
    });
    return defaults();
  }
}

/**
 * 读取配置：进程内缓存（15 秒）→ Redis 共享缓存（30 分钟）→ Mongo。
 *
 * 为什么三层：进程内缓存把「同一实例上的每个请求」压成一次比较；Redis 让多实例只回源一次；
 * Mongo 才是真相源。写入路径会把这两层一起清掉（见 updatePageAccessConfig / resetPageAccessConfig），
 * 所以配置改完仍然在十几秒内生效，Redis 的 30 分钟只影响「没人改」的情况。
 */
export async function getPageAccessConfig(options: { bypassCache?: boolean } = {}): Promise<PageAccessConfig> {
  // bypassCache = 「跳过**所有**缓存直接回源」：管理端的配置页用的就是它，
  // 否则超管在另一台实例上打开设置页，可能看到 30 分钟前的旧值。
  if (!options.bypassCache) {
    if (cache && cache.expiresAt > Date.now()) return cache.value;

    const shared = await readSharedConfig<PageAccessConfig>(PAGE_ACCESS_CONFIG_CACHE_KEY);
    if (shared) {
      cache = { value: shared, expiresAt: Date.now() + CACHE_TTL_MS };
      return shared;
    }
  }

  const value = await loadFromStore();
  cache = { value, expiresAt: Date.now() + CACHE_TTL_MS };
  // 回源结果立刻写回共享缓存：其它实例（或本实例重启后）不必再打 Mongo。
  await writeSharedConfig(PAGE_ACCESS_CONFIG_CACHE_KEY, value);
  return value;
}

export function invalidatePageAccessCache(): void {
  cache = null;
}

/** 某个账号最终可见的站点页面集合（超管不受配置限制，便于自查与恢复）。 */
export function resolveSitePagesForAccount(
  config: PageAccessConfig,
  account: { id: string; role?: string | null },
): string[] {
  if (account.role === "superadmin") return [...SITE_KEYS];
  const disabled = new Set(config.disabled);
  const role: "user" | "admin" = account.role === "admin" ? "admin" : "user";
  // 顺序：角色集合 → 追加（perUser）→ 收回（perUserRevoked）。收回放在最后，
  // 这样「先统一放开、再对个别账号关掉」不会被追加集合反超。
  const merged = new Set([...config.rolePages[role], ...(config.perUser[account.id] ?? [])]);
  for (const key of config.perUserRevoked[account.id] ?? []) merged.delete(key);
  return [...merged].filter((key) => SITE_KEYS.has(key) && !disabled.has(key));
}

/** 下线判据：非超管一律拒绝；超管放行，否则没人能把页面重新打开。 */
export function isPageDisabled(config: PageAccessConfig, key: string, role?: string | null): boolean {
  if (role === "superadmin") return false;
  return config.disabled.includes(key);
}

export async function getPageAccessView(): Promise<PageAccessView> {
  const config = await getPageAccessConfig({ bypassCache: true });
  return {
    ...config,
    sitePages: SITE_PAGES.map((page) => ({ ...page, apiScopeCount: page.apiPrefixes.length })),
    adminPages: listAdminPageKeys()
      .map((key) => getAdminPage(key))
      .filter((page): page is NonNullable<typeof page> => Boolean(page))
      .map((page) => ({ key: page.key, label: page.label })),
  };
}

export interface UpdatePageAccessInput {
  disabled?: unknown;
  rolePages?: unknown;
  perUser?: unknown;
  perUserRevoked?: unknown;
}

function sanitizeRolePages(input: unknown): { user?: string[]; admin?: string[] } {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const record = input as Record<string, unknown>;
  const result: { user?: string[]; admin?: string[] } = {};
  if (record.user !== undefined) result.user = normalizeKeys(record.user, USER_GRANTABLE_KEYS);
  if (record.admin !== undefined) result.admin = normalizeKeys(record.admin, SITE_KEYS);
  return result;
}

function sanitizePerUser(
  input: unknown,
  allowed: ReadonlySet<string> = SITE_KEYS,
): Record<string, string[]> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const result: Record<string, string[]> = {};
  for (const [rawId, pages] of Object.entries(input as Record<string, unknown>)) {
    const id = rawId.trim();
    if (!id || !Array.isArray(pages)) continue;
    const keys = normalizeKeys(pages, allowed);
    // 空数组显式保留：它是「把这位用户的追加/收回清空」的写法，不是「没配」。
    result[id] = keys;
  }
  return result;
}

/**
 * 覆盖式写入：未传的字段保持原值；`rolePages` 里只传一个角色时另一个角色也保持原值。
 * 关键点：**配置一旦写入就不再有「默认值」**，因此更新前要把未传的角色集合补成当前生效值，
 * 否则「只改普通用户」会把普通管理员的集合悄悄清空。
 */
export async function updatePageAccessConfig(
  input: UpdatePageAccessInput,
  actor: { userId: string },
): Promise<PageAccessView> {
  const current = await getPageAccessConfig({ bypassCache: true });
  const updates: Record<string, unknown> = {
    updatedAt: new Date(),
    updatedBy: actor.userId,
  };

  if (input.disabled !== undefined) {
    if (!Array.isArray(input.disabled)) throw new Error("disabled 必须是页面 key 数组");
    updates.disabled = normalizeKeys(input.disabled, DISABLEABLE_KEYS);
  }

  if (input.rolePages !== undefined) {
    const rolePages = sanitizeRolePages(input.rolePages);
    updates.rolePages = {
      user: rolePages.user ?? current.rolePages.user,
      admin: rolePages.admin ?? current.rolePages.admin,
    };
  }

  if (input.perUser !== undefined) {
    updates.perUser = sanitizePerUser(input.perUser, USER_GRANTABLE_KEYS);
  }

  if (input.perUserRevoked !== undefined) {
    updates.perUserRevoked = sanitizePerUser(input.perUserRevoked, SITE_KEYS);
  }

  await getPageAccessConfigModel().updateOne({ scopeKey: SCOPE_KEY }, { $set: updates }, { upsert: true });
  invalidatePageAccessCache();
  // 共享缓存必须显式删：其它实例的进程内缓存过期后会先看 Redis，删掉才能读到新配置。
  await invalidateSharedConfig(PAGE_ACCESS_CONFIG_CACHE_KEY);
  logger.info("[PageAccess] 页面可见性配置已更新", {
    actor: actor.userId,
    keys: Object.keys(updates).filter((key) => key !== "updatedAt" && key !== "updatedBy"),
  });
  return getPageAccessView();
}

export async function resetPageAccessConfig(actor: { userId: string }): Promise<PageAccessView> {
  // 单例配置行，「删除」的语义就是回到登记表默认值；配置不是用户数据，留墓碑反而让读取路径要过滤。
  await getPageAccessConfigModel().deleteOne({ scopeKey: SCOPE_KEY }); // soft-delete-exempt: 单例配置回到默认值
  invalidatePageAccessCache();
  await invalidateSharedConfig(PAGE_ACCESS_CONFIG_CACHE_KEY);
  logger.info("[PageAccess] 页面可见性配置已恢复默认", { actor: actor.userId });
  return getPageAccessView();
}

/**
 * 请求侧判定：该路径是否属于一个「已下线」或「对该用户不可见」的页面。
 * 返回原因码，null 表示放行。
 */
export async function checkApiPageAccess(
  pathname: string,
  account: { id: string; role?: string | null },
): Promise<{ pageKey: string; reason: "offline" | "forbidden" } | null> {
  const page = resolveSitePageForApiPath(pathname);
  if (!page) return null;
  const config = await getPageAccessConfig();
  if (isPageDisabled(config, page.key, account.role)) return { pageKey: page.key, reason: "offline" };
  if (account.role === "superadmin") return null;
  const visible = resolveSitePagesForAccount(config, account);
  if (!visible.includes(page.key)) return { pageKey: page.key, reason: "forbidden" };
  return null;
}

/**
 * 管理端接口是否命中「已下线」的管理页。
 * 超管一律放行——否则页面一旦下线，就没有人能把它重新打开。
 */
export async function isAdminApiPathOffline(fullPath: string, role?: string | null): Promise<boolean> {
  if (role === "superadmin") return false;
  const config = await getPageAccessConfig();
  if (!config.disabled.length) return false;
  return resolveAdminPagesForPath(fullPath).some((key) => config.disabled.includes(key));
}

export type { SiteRole };

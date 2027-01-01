import { beforeEach, describe, expect, it, jest } from "@jest/globals";

/**
 * 站点页面可见性（普通用户 / 普通管理员）的判定契约。
 *
 * 这套用例钉的是「谁能看到什么」与「下线优先于授权」两条语义：
 *  - 默认集合来自 `config/sitePages.ts` 的 `defaultRoles`；
 *  - 配置里的 `rolePages` 是最终集合（不是增量），`perUser` 在其上做并集；
 *  - `disabled` 对除超管外的所有账号生效——否则页面一旦下线就没人能重新打开。
 */
jest.mock("../models/pageAccessConfigModel", () => ({
  getPageAccessConfigModel: jest.fn(),
}));

jest.mock("../services/infra/mongoService", () => ({
  mongoose: { connection: { readyState: 1 } },
}));

/**
 * 共享缓存（Redis）替身：本套用例只钉「判定语义」，不引入真实 Redis 连接。
 * 状态放在工厂内部并经 `__store` / `__calls` 暴露，避免 jest.mock 提升后访问外层变量（TDZ）。
 */
jest.mock("../services/admin/accessConfigCache", () => {
  const store = new Map<string, unknown>();
  const calls = { read: 0, write: 0, invalidate: 0 };
  return {
    ACCESS_CONFIG_REDIS_TTL_MS: 30 * 60 * 1000,
    PAGE_ACCESS_CONFIG_CACHE_KEY: "cache:page-access:config:v1",
    ADMIN_SCOPE_CONFIG_CACHE_KEY: "cache:admin-scope:plain-pages:v1",
    readSharedConfig: async (key: string) => {
      calls.read += 1;
      return (store.get(key) as unknown) ?? null;
    },
    writeSharedConfig: async (key: string, value: unknown) => {
      calls.write += 1;
      store.set(key, value);
    },
    invalidateSharedConfig: async (key: string) => {
      calls.invalidate += 1;
      store.delete(key);
    },
    __store: store,
    __calls: calls,
  };
});

interface SharedCacheProbe {
  __store: Map<string, unknown>;
  __calls: { read: number; write: number; invalidate: number };
}
const sharedCache = jest.requireMock("../services/admin/accessConfigCache") as unknown as SharedCacheProbe;

import { getPageAccessConfigModel } from "../models/pageAccessConfigModel";
import {
  checkApiPageAccess,
  invalidatePageAccessCache,
  isAdminApiPathOffline,
  resolveSitePagesForAccount,
  getPageAccessConfig,
  updatePageAccessConfig,
} from "../services/admin/pageAccessConfigService";

const mockModel = getPageAccessConfigModel as jest.MockedFunction<typeof getPageAccessConfigModel>;

function withDoc(doc: Record<string, unknown> | null) {
  mockModel.mockReturnValue({
    findOne: () => ({ lean: async () => doc }),
  } as never);
}

/** 可写的替身：`$set` 落回同一份内存文档，模拟 updateOne + 重新读取。 */
function withWritableDoc(initial: Record<string, unknown>) {
  let doc: Record<string, unknown> | null = initial;
  const updateOne = jest.fn(async (_filter: unknown, update: { $set?: Record<string, unknown> }) => {
    doc = { ...(doc ?? {}), ...(update.$set ?? {}) };
    return { acknowledged: true };
  });
  mockModel.mockReturnValue({
    findOne: () => ({ lean: async () => doc }),
    updateOne,
  } as never);
  return { updateOne, current: () => doc };
}

describe("页面可见性 · 默认集合", () => {
  beforeEach(() => {
    invalidatePageAccessCache();
    sharedCache.__store.clear();
    withDoc(null);
  });

  it("普通用户默认看不到管理类页面，但能看到核心工具", async () => {
    const config = await getPageAccessConfig({ bypassCache: true });
    const pages = resolveSitePagesForAccount(config, { id: "u-1", role: "user" });
    expect(pages).toContain("tts");
    expect(pages).toContain("tianshi");
    expect(pages).not.toContain("logshare");
    expect(pages).not.toContain("outemail");
  });

  it("普通管理员默认拿到管理类页面，也拿到用户侧页面", async () => {
    const config = await getPageAccessConfig({ bypassCache: true });
    const pages = resolveSitePagesForAccount(config, { id: "a-1", role: "admin" });
    expect(pages).toContain("tts");
    expect(pages).toContain("logshare");
    expect(pages).toContain("outemail");
  });

  it("超管拿到全部登记页面（不受配置限制，便于自查与恢复）", async () => {
    const config = await getPageAccessConfig({ bypassCache: true });
    const pages = resolveSitePagesForAccount(config, { id: "s-1", role: "superadmin" });
    expect(pages).toContain("tts");
    expect(pages).toContain("logshare");
    expect(pages.length).toBeGreaterThan(20);
  });
});

describe("页面可见性 · 配置覆盖", () => {
  beforeEach(() => {
    invalidatePageAccessCache();
  });

  it("rolePages 是最终集合：不在其中的页面不可见", async () => {
    withDoc({ scopeKey: "site-pages", disabled: [], rolePages: { user: ["tts"], admin: ["tts", "logshare"] } });
    const config = await getPageAccessConfig({ bypassCache: true });
    expect(resolveSitePagesForAccount(config, { id: "u-1", role: "user" })).toEqual(["tts"]);
    expect(resolveSitePagesForAccount(config, { id: "a-1", role: "admin" })).toEqual(["tts", "logshare"]);
  });

  it("perUser 在角色集合之上做并集", async () => {
    withDoc({
      scopeKey: "site-pages",
      disabled: [],
      rolePages: { user: ["tts"], admin: ["tts"] },
      perUser: { "u-1": ["tianshi"] },
    });
    const config = await getPageAccessConfig({ bypassCache: true });
    expect(resolveSitePagesForAccount(config, { id: "u-1", role: "user" })).toEqual(["tts", "tianshi"]);
    expect(resolveSitePagesForAccount(config, { id: "u-2", role: "user" })).toEqual(["tts"]);
  });

  it("下线优先于授权，对普通用户与普通管理员同时生效，超管例外", async () => {
    withDoc({
      scopeKey: "site-pages",
      disabled: ["tts"],
      rolePages: { user: ["tts", "tianshi"], admin: ["tts", "logshare"] },
    });
    const config = await getPageAccessConfig({ bypassCache: true });
    expect(resolveSitePagesForAccount(config, { id: "u-1", role: "user" })).toEqual(["tianshi"]);
    expect(resolveSitePagesForAccount(config, { id: "a-1", role: "admin" })).toEqual(["logshare"]);
    expect(resolveSitePagesForAccount(config, { id: "s-1", role: "superadmin" })).toContain("tts");
  });

  it("管理员专属页面不能授予普通用户（授了也只有「页面能开、请求全 403」）", async () => {
    withDoc({
      scopeKey: "site-pages",
      disabled: [],
      // logshare 的 defaultRoles 只有 admin：写进 user 集合也应当被拒绝。
      rolePages: { user: ["tts", "logshare"], admin: ["tts", "logshare"] },
    });
    const config = await getPageAccessConfig({ bypassCache: true });
    expect(resolveSitePagesForAccount(config, { id: "u-1", role: "user" })).toEqual(["tts"]);
    expect(resolveSitePagesForAccount(config, { id: "a-1", role: "admin" })).toContain("logshare");
  });

  it("未知页面 key 会被过滤掉（fail-closed，不因拼写错误放出入口）", async () => {
    withDoc({ scopeKey: "site-pages", disabled: [], rolePages: { user: ["tts", "nope"], admin: [] } });
    const config = await getPageAccessConfig({ bypassCache: true });
    expect(resolveSitePagesForAccount(config, { id: "u-1", role: "user" })).toEqual(["tts"]);
  });
});

describe("页面可见性 · 单用户调整", () => {
  beforeEach(() => {
    invalidatePageAccessCache();
    sharedCache.__store.clear();
  });

  it("perUser 额外授予能盖过角色集合里没有的页面", async () => {
    withDoc({
      scopeKey: "site-pages",
      disabled: [],
      rolePages: { user: ["tts"], admin: ["tts"] },
      perUser: { "u-1": ["tianshi"] },
    });
    const config = await getPageAccessConfig({ bypassCache: true });
    expect(resolveSitePagesForAccount(config, { id: "u-1", role: "user" })).toEqual(["tts", "tianshi"]);
  });

  it("perUserRevoked 能从角色集合里收回页面（同一账号只影响自己）", async () => {
    withDoc({
      scopeKey: "site-pages",
      disabled: [],
      rolePages: { user: ["tts", "tianshi"], admin: ["tts"] },
      perUserRevoked: { "u-1": ["tianshi"] },
    });
    const config = await getPageAccessConfig({ bypassCache: true });
    expect(resolveSitePagesForAccount(config, { id: "u-1", role: "user" })).toEqual(["tts"]);
    expect(resolveSitePagesForAccount(config, { id: "u-2", role: "user" })).toEqual(["tts", "tianshi"]);
  });

  it("同一页既被额外授予又被收回时，收回优先", async () => {
    withDoc({
      scopeKey: "site-pages",
      disabled: [],
      rolePages: { user: ["tts"], admin: ["tts"] },
      perUser: { "u-1": ["tianshi"] },
      perUserRevoked: { "u-1": ["tianshi"] },
    });
    const config = await getPageAccessConfig({ bypassCache: true });
    expect(resolveSitePagesForAccount(config, { id: "u-1", role: "user" })).toEqual(["tts"]);
  });

  it("单用户授予盖不过整页下线，也授不出管理员专属页面", async () => {
    withDoc({
      scopeKey: "site-pages",
      disabled: ["tianshi"],
      rolePages: { user: ["tts"], admin: ["tts"] },
      perUser: { "u-1": ["tianshi", "logshare"] },
    });
    const config = await getPageAccessConfig({ bypassCache: true });
    // tianshi 已下线；logshare 是管理员专属，普通用户即使被写进 perUser 也过滤掉。
    expect(resolveSitePagesForAccount(config, { id: "u-1", role: "user" })).toEqual(["tts"]);
  });

  it("写入时两张表分别规整：授予表只收普通用户可授予的页面，收回表收全站页面", async () => {
    const store = withWritableDoc({ scopeKey: "site-pages", disabled: [], rolePages: { user: [], admin: [] } });
    await updatePageAccessConfig(
      {
        perUser: { "u-1": ["tianshi", "logshare", "nope"] },
        perUserRevoked: { "u-1": ["tts", "nope"] },
      },
      { userId: "s-1" },
    );
    const written = store.updateOne.mock.calls[0][1].$set as Record<string, unknown>;
    expect(written.perUser).toEqual({ "u-1": ["tianshi"] });
    expect(written.perUserRevoked).toEqual({ "u-1": ["tts"] });
  });
});

describe("页面可见性 · 请求侧判定", () => {
  beforeEach(() => {
    invalidatePageAccessCache();
    sharedCache.__store.clear();
  });

  it("未授权页面的接口返回 forbidden", async () => {
    withDoc({ scopeKey: "site-pages", disabled: [], rolePages: { user: ["tianshi"], admin: [] } });
    invalidatePageAccessCache();
    const denied = await checkApiPageAccess("/api/tts/generate", { id: "u-1", role: "user" });
    expect(denied).toEqual({ pageKey: "tts", reason: "forbidden" });
  });

  it("已下线页面的接口返回 offline（即使是原本有权限的账号）", async () => {
    withDoc({ scopeKey: "site-pages", disabled: ["tianshi"], rolePages: { user: ["tianshi"], admin: [] } });
    invalidatePageAccessCache();
    const denied = await checkApiPageAccess("/api/tianshi/stage", { id: "u-1", role: "user" });
    expect(denied).toEqual({ pageKey: "tianshi", reason: "offline" });
  });

  it("超管不受下线与授权限制", async () => {
    withDoc({ scopeKey: "site-pages", disabled: ["tianshi"], rolePages: { user: [], admin: [] } });
    invalidatePageAccessCache();
    expect(await checkApiPageAccess("/api/tianshi/stage", { id: "s-1", role: "superadmin" })).toBeNull();
  });

  it("未登记的前缀不拦截（公开接口与页面共用的前缀不能被误伤）", async () => {
    withDoc({ scopeKey: "site-pages", disabled: [], rolePages: { user: [], admin: [] } });
    invalidatePageAccessCache();
    expect(await checkApiPageAccess("/api/resources", { id: "u-1", role: "user" })).toBeNull();
  });

  it("管理页下线对普通管理员生效，对超管不生效", async () => {
    withDoc({ scopeKey: "site-pages", disabled: ["users"], rolePages: { user: [], admin: [] } });
    invalidatePageAccessCache();
    expect(await isAdminApiPathOffline("/api/admin/users", "admin")).toBe(true);
    expect(await isAdminApiPathOffline("/api/admin/users", "superadmin")).toBe(false);
    expect(await isAdminApiPathOffline("/api/admin/overview", "admin")).toBe(false);
  });
});

describe("页面可见性 · 共享缓存（Redis，30 分钟）", () => {
  beforeEach(() => {
    invalidatePageAccessCache();
    sharedCache.__store.clear();
  });

  it("bypassCache 连共享缓存也跳过（超管设置页必须看到最新值）", async () => {
    sharedCache.__store.set("cache:page-access:config:v1", {
      rolePages: { user: ["stale"], admin: [] },
      disabled: [],
    });
    withDoc({ scopeKey: "site-pages", disabled: [], rolePages: { user: ["tts"], admin: [] } });
    const before = sharedCache.__calls.read;
    const config = await getPageAccessConfig({ bypassCache: true });
    expect(config.rolePages.user).toEqual(["tts"]);
    expect(sharedCache.__calls.read).toBe(before);
    // 回源后会把新值写回共享缓存，下一台实例不必再打 Mongo。
    expect(sharedCache.__store.get("cache:page-access:config:v1")).toMatchObject({ rolePages: { user: ["tts"] } });
  });

  it("回源后写入共享缓存，第二次读命中缓存不再进 Mongo", async () => {
    withDoc({ scopeKey: "site-pages", disabled: [], rolePages: { user: ["tts"], admin: [] } });
    await getPageAccessConfig({ bypassCache: true });
    expect(sharedCache.__store.has("cache:page-access:config:v1")).toBe(true);

    // 进程内缓存清掉后，下一次读取应当命中共享缓存；此时把 Mongo 换成「空文档」也不影响结果。
    invalidatePageAccessCache();
    withDoc(null);
    const config = await getPageAccessConfig();
    expect(config.rolePages.user).toEqual(["tts"]);
  });

  it("保存配置会清掉共享缓存（否则其它实例要等 30 分钟）", async () => {
    withWritableDoc({ scopeKey: "site-pages", disabled: [], rolePages: { user: [], admin: [] } });
    sharedCache.__store.set("cache:page-access:config:v1", { rolePages: { user: ["tts"], admin: [] }, disabled: [] });
    const before = sharedCache.__calls.invalidate;

    await updatePageAccessConfig({ rolePages: { user: ["tianshi"], admin: [] } }, { userId: "s-1" });

    expect(sharedCache.__calls.invalidate).toBeGreaterThan(before);
    // 失效之后紧接着会再读一次配置（返回给调用方），所以 key 会被**新值**重新填上。
    // 要钉的是「其它实例读到的不是旧授权」，而不是「key 不存在」。
    const cached = sharedCache.__store.get("cache:page-access:config:v1") as
      | { rolePages?: { user?: string[] } }
      | undefined;
    expect(cached?.rolePages?.user).toEqual(["tianshi"]);
  });
});

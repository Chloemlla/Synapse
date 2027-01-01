import { mongoose } from "../services/infra/mongoService";

/**
 * 站点页面的可见性与上下线配置（单例文档）。
 *
 * 与管理面板的 `admin_scope_configs` 是两份配置，理由不同：
 *  - `admin_scope_configs` 管「普通管理员能进哪些**管理**页」，判据落在 `/api/admin/**` 的接口范围上；
 *  - 本表管「全站页面默认给谁看、哪些已经下线」，覆盖普通用户与普通管理员，并且能一刀切停用页面。
 * 两者在「下线」上汇合：管理页的 key 也可以写进 `disabled`，生效位置在 `requireAdminScope`。
 *
 * 文档不存在时按登记表默认值处理（普通用户与普通管理员的默认集合见 `config/sitePages.ts`）。
 */
const PageAccessConfigSchema = new mongoose.Schema(
  {
    scopeKey: { type: String, required: true, unique: true },
    /** 已下线的页面 key（可以包含管理页 key）。 */
    disabled: { type: [String], default: [] },
    /** 按角色维护的可见页面 key；写配置时总是两份一起写。 */
    rolePages: {
      user: { type: [String], default: [] },
      admin: { type: [String], default: [] },
    },
    /** 按 userId 追加的页面（在角色集合之上做并集）。 */
    perUser: { type: Map, of: [String], default: {} },
    /**
     * 按 userId 收回的页面（在角色集合之上做差集）。
     * 单开一个 Map 而不是把 perUser 改成对象：老配置里的 `string[]` 继续按「追加」解释，
     * 不需要迁移，也不会因为一次读取把别人已保存的授权读丢。
     */
    perUserRevoked: { type: Map, of: [String], default: {} },
    updatedAt: { type: Date, default: Date.now },
    updatedBy: { type: String, default: "" },
  },
  { collection: "page_access_configs", minimize: false },
);

export interface PageAccessConfigDoc {
  scopeKey: string;
  disabled?: string[];
  rolePages?: { user?: string[]; admin?: string[] };
  perUser?: Map<string, string[]> | Record<string, string[]>;
  perUserRevoked?: Map<string, string[]> | Record<string, string[]>;
  updatedAt?: Date;
  updatedBy?: string;
}

export function getPageAccessConfigModel() {
  return (
    mongoose.models.PageAccessConfig ||
    mongoose.model("PageAccessConfig", PageAccessConfigSchema)
  );
}

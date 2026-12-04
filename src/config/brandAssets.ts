import { isAdminRole } from "../middleware/auth";

/**
 * 双品牌资源。
 *
 * 同一套界面有两套品牌：
 *   - 「数理天工」是**默认**品牌 —— 匿名访客与普通用户看到的就是它；
 *   - 「Synapse」是管理端品牌 —— admin / superadmin 登录后的默认外观，且管理员可自行切回
 *     「数理天工」（见 `brandOptions`，切换结果只存在本人浏览器）。
 *
 * 图片一律由后端图床上传通道（`services/ipfsService.ts` 的 ImageBed，字段名 `image`）
 * 产出，这里只保存最终 URL —— 前端不写死任何 CDN 地址，角色判定也只发生在服务端。
 *
 * `iconUrl` 是只有图形的 1:1 图标（favicon、页头小槽位），`logoUrl` 是带品牌名的
 * 1:1 完整 logo（侧栏品牌块）。两套都必须是方图，页面按方形槽位渲染。
 */
export type BrandKey = "synapse" | "shuli-tiangong";

export interface BrandAssets {
  key: BrandKey;
  /** 品牌展示名，写在页头/侧栏的品牌文字位 */
  name: string;
  /** 副标题，侧栏品牌块的第二行 */
  tagline: string;
  /** 1:1 图标（仅图形） */
  iconUrl: string;
  /** 1:1 完整 logo（图形 + 品牌名） */
  logoUrl: string;
}

const SYNAPSE_ICON_URL = "https://img.cdn1.vip/i/6a151e1365e9c_1779768851.webp";
const SHULI_TIANGONG_ICON_URL = "https://img.cdn1.vip/i/6b124baae9c2d_1796361130.webp";
const SHULI_TIANGONG_LOGO_URL = "https://img.cdn1.vip/i/6b124bac97f5e_1796361132.webp";

export const BRAND_ASSETS: Record<BrandKey, BrandAssets> = {
  synapse: {
    key: "synapse",
    name: "Synapse",
    tagline: "工作台",
    iconUrl: SYNAPSE_ICON_URL,
    logoUrl: SYNAPSE_ICON_URL,
  },
  "shuli-tiangong": {
    key: "shuli-tiangong",
    name: "数理天工",
    tagline: "校园跨学科学习工作台",
    iconUrl: SHULI_TIANGONG_ICON_URL,
    logoUrl: SHULI_TIANGONG_LOGO_URL,
  },
};

/** 默认品牌：匿名与普通用户。 */
export const DEFAULT_BRAND_KEY: BrandKey = "shuli-tiangong";
/** 管理角色登录后的默认品牌（可自行切回默认品牌）。 */
export const ADMIN_BRAND_KEY: BrandKey = "synapse";

/**
 * 按角色取品牌。admin 与 superadmin 得到 Synapse，其余（匿名 / 普通用户 / 未知角色）
 * 得到默认的「数理天工」。未知角色一律走默认分支 —— 漏判只会让管理员看到默认品牌，
 * 不会把管理端品牌漏给普通用户。
 */
export function resolveBrandForRole(role?: string | null): BrandAssets {
  return isAdminRole(role) ? BRAND_ASSETS[ADMIN_BRAND_KEY] : BRAND_ASSETS[DEFAULT_BRAND_KEY];
}

/** 该角色能否在界面上自行换品牌。只有管理角色可以，普通账号即便本地残留偏好也不生效。 */
export function canOverrideBrandForRole(role?: string | null): boolean {
  return isAdminRole(role);
}

/** 可切换的品牌清单：不能切换的角色拿到空数组（前端据此不渲染切换入口）。 */
export function listSelectableBrands(role?: string | null): BrandAssets[] {
  if (!canOverrideBrandForRole(role)) return [];
  return [BRAND_ASSETS[ADMIN_BRAND_KEY], BRAND_ASSETS[DEFAULT_BRAND_KEY]];
}

import { useSyncExternalStore } from 'react';

/**
 * 品牌状态（双品牌：「数理天工」默认 / Synapse 管理端）。
 *
 * 品牌由后端 `/api/frontend-config` 按当前登录角色下发（见后端 `config/brandAssets.ts`）：
 * 匿名与普通用户是「数理天工」，admin / superadmin 是 Synapse。**权限判定只在服务端做**——
 * 前端不自己按 role 推断，也不持有 CDN 地址副本，只在拿到下发的候选清单后允许管理角色
 * 在本机切换。
 *
 * 管理员的手动选择存 localStorage（只存品牌 key，不含任何身份信息），登出或换号后
 * 服务端会下发 `canOverride: false` / 新角色的品牌，本地残留偏好在那种情况下不生效。
 */
export interface BrandInfo {
  key: string;
  name: string;
  tagline: string;
  /** 1:1 图标（仅图形），用于 favicon / 小槽位 */
  iconUrl: string;
  /** 1:1 完整 logo（图形 + 品牌名），用于品牌块 */
  logoUrl: string;
}

/** 服务端配置到达前的占位品牌：与匿名用户的默认品牌一致，避免首屏闪成管理端品牌。 */
export const FALLBACK_BRAND: BrandInfo = {
  key: 'shuli-tiangong',
  name: '数理天工',
  tagline: '校园跨学科学习工作台',
  iconUrl: '/favicon.ico',
  logoUrl: '/favicon.ico',
};

/** 管理员手动选择的品牌 key。只存 key，不存 URL、不存身份。 */
export const BRAND_OVERRIDE_STORAGE_KEY = 'synapse.brand.override';

interface BrandState {
  current: BrandInfo;
  /** 服务端按角色下发的品牌（关闭覆盖时回到这里） */
  serverBrand: BrandInfo;
  /** 本角色可切换的品牌；为空表示不允许切换 */
  options: BrandInfo[];
  canOverride: boolean;
  /** 当前是否正处于手动选择状态 */
  overridden: boolean;
}

let state: BrandState = {
  current: FALLBACK_BRAND,
  serverBrand: FALLBACK_BRAND,
  options: [],
  canOverride: false,
  overridden: false,
};

const listeners = new Set<() => void>();

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** 解析单个品牌；任一块不完整就整块丢弃，避免半套品牌把界面弄坏。 */
function parseBrand(input: unknown): BrandInfo | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Record<string, unknown>;
  if (!isNonEmptyString(raw.name) || !isNonEmptyString(raw.iconUrl) || !isNonEmptyString(raw.logoUrl)) {
    return null;
  }
  return {
    key: isNonEmptyString(raw.key) ? raw.key : 'unknown',
    name: raw.name,
    tagline: isNonEmptyString(raw.tagline) ? raw.tagline : '',
    iconUrl: raw.iconUrl,
    logoUrl: raw.logoUrl,
  };
}

function readOverrideKey(): string | null {
  try {
    const value = window.localStorage.getItem(BRAND_OVERRIDE_STORAGE_KEY);
    return value && value.trim() ? value.trim() : null;
  } catch {
    // 隐私模式/禁用 localStorage：当作没有偏好，不影响渲染。
    return null;
  }
}

function writeOverrideKey(key: string | null): void {
  try {
    if (key) window.localStorage.setItem(BRAND_OVERRIDE_STORAGE_KEY, key);
    else window.localStorage.removeItem(BRAND_OVERRIDE_STORAGE_KEY);
  } catch {
    // 存不进去就只在本次会话内生效，不向用户报错。
  }
}

function sameBrand(a: BrandInfo, b: BrandInfo): boolean {
  return a.key === b.key
    && a.name === b.name
    && a.tagline === b.tagline
    && a.iconUrl === b.iconUrl
    && a.logoUrl === b.logoUrl;
}

function publish(next: BrandState): void {
  const unchanged = sameBrand(next.current, state.current)
    && next.canOverride === state.canOverride
    && next.overridden === state.overridden
    && next.options.length === state.options.length
    && next.options.every((option, index) => sameBrand(option, state.options[index]));
  if (unchanged) return;
  state = next;
  applyFavicon(next.current.iconUrl);
  listeners.forEach((listener) => listener());
}

/**
 * 应用服务端下发的品牌。
 *
 * `payload` 形如 `{ brand: {...,canOverride}, brandOptions: [...] }`。只有 `canOverride`
 * 为真且本地偏好命中候选清单时才采用偏好；否则一律跟随服务端 —— 普通账号即便本地
 * 残留了旧偏好也不会改到管理端品牌。
 */
export function applyServerBrand(payload: {
  brand?: unknown;
  brandOptions?: unknown;
  canOverride?: unknown;
} | null | undefined): void {
  const serverBrand = parseBrand(payload?.brand) ?? FALLBACK_BRAND;
  const optionsInput = Array.isArray(payload?.brandOptions) ? payload.brandOptions : [];
  const parsedOptions = optionsInput
    .map((option) => parseBrand(option))
    .filter((option): option is BrandInfo => option !== null);
  const canOverride = payload?.canOverride === true
    || (payload?.brand as { canOverride?: unknown } | undefined)?.canOverride === true;
  const options = canOverride ? parsedOptions : [];

  if (!canOverride || options.length === 0) {
    if (canOverride) {
      // 服务端允许切换但没给清单：清掉旧偏好，避免界面与权限判定不一致。
      writeOverrideKey(null);
    }
    publish({ current: serverBrand, serverBrand, options: [], canOverride: false, overridden: false });
    return;
  }

  const overrideKey = readOverrideKey();
  const matched = overrideKey ? options.find((option) => option.key === overrideKey) : undefined;
  publish({
    current: matched ?? serverBrand,
    serverBrand,
    options,
    canOverride: true,
    overridden: Boolean(matched) && matched!.key !== serverBrand.key,
  });
}

/** 管理角色手动换品牌。返回是否真的切换了（普通账号或未知品牌一律不动）。 */
export function setBrandOverride(key: string): boolean {
  if (!state.canOverride) return false;
  const target = state.options.find((option) => option.key === key);
  if (!target) return false;
  writeOverrideKey(target.key === state.serverBrand.key ? null : target.key);
  publish({
    ...state,
    current: target,
    overridden: target.key !== state.serverBrand.key,
  });
  return true;
}

/** 恢复为服务端按角色下发的品牌（等价于清掉本地偏好）。 */
export function clearBrandOverride(): void {
  writeOverrideKey(null);
  publish({ ...state, current: state.serverBrand, overridden: false });
}

export function getBrand(): BrandInfo {
  return state.current;
}

/** 当前品牌是否来自管理员的本地选择。 */
export function isBrandOverridden(): boolean {
  return state.overridden;
}

/** 可切换的品牌清单；空数组表示当前角色不能切换。 */
export function getBrandOptions(): BrandInfo[] {
  return state.options;
}

/** 图标随品牌切换：SPA 内切换时浏览器不会自己重取 favicon，这里直接改 link。 */
function applyFavicon(href: string): void {
  if (typeof document === 'undefined') return;
  const links = document.querySelectorAll<HTMLLinkElement>(
    'link[rel="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]',
  );
  links.forEach((link) => {
    if (link.getAttribute('href') !== href) {
      link.setAttribute('href', href);
    }
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useBrand(): BrandInfo {
  return useSyncExternalStore(subscribe, getBrand, getBrand);
}

export function useBrandOptions(): BrandInfo[] {
  return useSyncExternalStore(subscribe, getBrandOptions, getBrandOptions);
}

export function useBrandOverridden(): boolean {
  return useSyncExternalStore(subscribe, isBrandOverridden, isBrandOverridden);
}

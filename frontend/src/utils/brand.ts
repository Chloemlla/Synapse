import { useSyncExternalStore } from 'react';

/**
 * 品牌状态（双品牌：Synapse / 数理天工）。
 *
 * 品牌由后端 `/api/frontend-config` 按当前登录角色下发（见后端 `config/brandAssets.ts`），
 * 前端不写死任何图片 URL，也不自己按 role 推断 —— 角色判定只在服务端做。
 * 配置到达前先用 `FALLBACK_BRAND`（Synapse）渲染，避免首屏空白。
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

export const FALLBACK_BRAND: BrandInfo = {
  key: 'synapse',
  name: 'Synapse',
  tagline: '工作台',
  iconUrl: '/favicon.ico',
  logoUrl: '/favicon.ico',
};

let currentBrand: BrandInfo = FALLBACK_BRAND;
const listeners = new Set<() => void>();

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** 解析后端下发的 brand 字段；任一块不完整就整块丢弃，避免半套品牌把界面弄坏。 */
export function parseBrandPayload(input: unknown): BrandInfo | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Record<string, unknown>;
  if (!isNonEmptyString(raw.name) || !isNonEmptyString(raw.iconUrl) || !isNonEmptyString(raw.logoUrl)) {
    return null;
  }
  return {
    key: isNonEmptyString(raw.key) ? raw.key : 'synapse',
    name: raw.name,
    tagline: isNonEmptyString(raw.tagline) ? raw.tagline : '',
    iconUrl: raw.iconUrl,
    logoUrl: raw.logoUrl,
  };
}

/** 应用品牌；传 null 表示当前角色没有品牌信息（回落默认）。 */
export function setBrand(brand: BrandInfo | null): void {
  const next = brand ?? FALLBACK_BRAND;
  if (
    next.key === currentBrand.key &&
    next.name === currentBrand.name &&
    next.tagline === currentBrand.tagline &&
    next.iconUrl === currentBrand.iconUrl &&
    next.logoUrl === currentBrand.logoUrl
  ) {
    return;
  }
  currentBrand = next;
  applyFavicon(next.iconUrl);
  listeners.forEach((listener) => listener());
}

export function getBrand(): BrandInfo {
  return currentBrand;
}

/** 图标随品牌切换：登录/登出是 SPA 内切换，浏览器不会自己重取 favicon，这里直接改 link。 */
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

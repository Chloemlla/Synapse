import { describe, expect, it, beforeEach } from 'vitest';
import {
  BRAND_OVERRIDE_STORAGE_KEY,
  FALLBACK_BRAND,
  applyServerBrand,
  clearBrandOverride,
  getBrand,
  getBrandOptions,
  isBrandOverridden,
  setBrandOverride,
} from '../utils/brand';

const shuli = {
  key: 'shuli-tiangong',
  name: '数理天工',
  tagline: '校园跨学科学习工作台',
  iconUrl: 'https://img.cdn1.vip/i/shuli-icon.webp',
  logoUrl: 'https://img.cdn1.vip/i/shuli-logo.webp',
};
const synapse = {
  key: 'synapse',
  name: 'Synapse',
  tagline: '工作台',
  iconUrl: 'https://img.cdn1.vip/i/synapse-icon.webp',
  logoUrl: 'https://img.cdn1.vip/i/synapse-icon.webp',
};

/** 服务端按角色下发的形状（普通账号：数理天工，且不允许切换）。 */
const userPayload = { brand: { ...shuli, canOverride: false }, brandOptions: [] };
/** 管理角色：默认 Synapse，允许切到数理天工。 */
const adminPayload = {
  brand: { ...synapse, canOverride: true },
  brandOptions: [synapse, shuli],
};

describe('brand store', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.head.innerHTML = '<link rel="icon" href="/favicon.ico">';
    applyServerBrand(null);
  });

  it('falls back to the default brand before the server answers', () => {
    applyServerBrand(null);
    expect(getBrand()).toEqual(FALLBACK_BRAND);
    // 占位品牌必须是默认那一套：闪一下管理端品牌比闪一下默认品牌更糟。
    expect(FALLBACK_BRAND.key).toBe('shuli-tiangong');
  });

  it('applies the brand the server picked for the role', () => {
    applyServerBrand(userPayload);
    expect(getBrand().key).toBe('shuli-tiangong');
    expect(getBrandOptions()).toEqual([]);
    expect(isBrandOverridden()).toBe(false);

    applyServerBrand(adminPayload);
    expect(getBrand().key).toBe('synapse');
    expect(getBrandOptions().map((brand) => brand.key)).toEqual(['synapse', 'shuli-tiangong']);
  });

  it('lets an admin switch and remembers the choice locally', () => {
    applyServerBrand(adminPayload);
    expect(setBrandOverride('shuli-tiangong')).toBe(true);
    expect(getBrand().key).toBe('shuli-tiangong');
    expect(isBrandOverridden()).toBe(true);
    expect(window.localStorage.getItem(BRAND_OVERRIDE_STORAGE_KEY)).toBe('shuli-tiangong');

    // 重新下发配置（刷新页面）后仍停在手动选择上。
    applyServerBrand(adminPayload);
    expect(getBrand().key).toBe('shuli-tiangong');
    expect(isBrandOverridden()).toBe(true);

    clearBrandOverride();
    expect(getBrand().key).toBe('synapse');
    expect(isBrandOverridden()).toBe(false);
  });

  it('ignores a stale local choice for non-admin roles', () => {
    // 管理员登出后换了普通账号：本地偏好还在，但服务端 canOverride=false，
    // 界面必须跟随服务端，绝不能把管理端品牌继续挂在普通账号上。
    window.localStorage.setItem(BRAND_OVERRIDE_STORAGE_KEY, 'synapse');
    applyServerBrand(userPayload);
    expect(getBrand().key).toBe('shuli-tiangong');
    expect(isBrandOverridden()).toBe(false);
  });

  it('refuses to switch when the server did not grant it', () => {
    applyServerBrand(userPayload);
    expect(setBrandOverride('synapse')).toBe(false);
    expect(getBrand().key).toBe('shuli-tiangong');
  });

  it('rejects a brand that is not in the options list', () => {
    applyServerBrand(adminPayload);
    expect(setBrandOverride('unknown-brand')).toBe(false);
    expect(getBrand().key).toBe('synapse');
  });

  it('swaps the favicon link when the brand changes', () => {
    applyServerBrand(adminPayload);
    setBrandOverride('shuli-tiangong');
    const hrefs = Array.from(document.querySelectorAll('link[rel="icon"]')).map((el) => el.getAttribute('href'));
    expect(hrefs).toContain(shuli.iconUrl);
  });
});

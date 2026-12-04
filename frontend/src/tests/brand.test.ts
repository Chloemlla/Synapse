import { describe, expect, it, beforeEach } from 'vitest';
import { FALLBACK_BRAND, getBrand, parseBrandPayload, setBrand } from '../utils/brand';

const adminBrand = {
  key: 'shuli-tiangong',
  name: '数理天工',
  tagline: '校园跨学科学习工作台',
  iconUrl: 'https://img.cdn1.vip/i/icon.webp',
  logoUrl: 'https://img.cdn1.vip/i/logo.webp',
};

describe('brand store', () => {
  beforeEach(() => {
    document.head.innerHTML = '<link rel="icon" href="/favicon.ico">';
    setBrand(null);
  });

  it('accepts a complete payload from the backend', () => {
    expect(parseBrandPayload(adminBrand)).toEqual(adminBrand);
  });

  it('rejects half a brand instead of rendering a broken shell', () => {
    expect(parseBrandPayload(null)).toBeNull();
    expect(parseBrandPayload({ name: '数理天工' })).toBeNull();
    expect(parseBrandPayload({ ...adminBrand, iconUrl: '' })).toBeNull();
    expect(parseBrandPayload({ ...adminBrand, logoUrl: undefined })).toBeNull();
  });

  it('falls back to Synapse when the server sends nothing', () => {
    setBrand(null);
    expect(getBrand()).toEqual(FALLBACK_BRAND);
  });

  it('swaps the favicon link when the brand changes', () => {
    setBrand(adminBrand);
    const hrefs = Array.from(document.querySelectorAll('link[rel="icon"]')).map((el) => el.getAttribute('href'));
    expect(hrefs).toContain(adminBrand.iconUrl);
  });
});

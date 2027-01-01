import type { ExemptStatus } from "./types";

// 与前端危险扩展检测保持一致的可信域名与页面标记豁免
export const TRUSTED_HOST_PREFIXES: readonly string[] = [
  "http://localhost",
  "https://localhost",
  "https://ipfs.chloemlla.com",
  "https://cdn.jsdelivr.net",
  "https://chloemlla.com",
  "https://synapse.chloemlla.com",
];

// 扩展路径/关键字豁免列表（单点维护，合并 isExemptPage 与 checkExemptStatus 的并集）
export const EXEMPT_PATH_KEYWORDS: readonly string[] = [
  "/upload",
  "/image",
  "/images",
  "/img",
  "/fbi",
  "/wanted",
  "/public",
  "/docs",
  "/api-docs",
  "/resource",
  "/resources",
  "/short",
  "/shortlink",
  "/short-links",
  "/cdk",
  "/cdk-store",
  "/librechat",
  "/verification",
  "/verify",
  "/first-visit",
  "/captcha",
  "/turnstile",
  "/admin",
  "/dashboard",
  "/chat",
  "/conversation",
  "/tts",
  "/api",
  "/settings",
  "/config",
  "/profile",
  "/user",
];

export const EXEMPT_TITLE_KEYWORDS: readonly string[] = [
  "upload",
  "image",
  "markdown",
  "api",
  "docs",
  "documentation",
  "fbi",
  "wanted",
  "shortlink",
  "short link",
  "cdk",
  "store",
  "librechat",
  "verification",
  "verify",
  "first visit",
  "captcha",
  "turnstile",
  "security",
];

export const COMPONENT_EXEMPT_MARKERS: readonly string[] = [
  "MarkdownExportPage",
  "MarkdownPreview",
  "ResourceStoreList",
  "ResourceStoreManager",
  "ShortLinkManager",
  "CDKStoreManager",
  "ApiDocs",
  "EmailSender",
  "ImageUploadPage",
  "ImageUploadSection",
  "FBIWantedManager",
  "FBIWantedPublic",
  "FirstVisitVerification",
];

function getMarkerSelectors(marker: string): string[] {
  return [
    `[data-component="${marker}"]`,
    `[data-page="${marker}"]`,
    `[data-view="${marker}"]`,
    `#${CSS.escape(marker)}`,
    `[id*="${marker}"]`,
    `[class*="${marker}"]`,
  ];
}

// 检查是否为可信任的URL（用于网络完整性豁免）
export function isTrustedUrl(url?: string): boolean {
  try {
    if (!url) return false;
    const u = new URL(url, window.location.origin);
    const href = u.href;
    const origin = `${u.protocol}//${u.host}`;
    return TRUSTED_HOST_PREFIXES.some(
      (prefix) => href.startsWith(prefix) || origin.startsWith(prefix)
    );
  } catch {
    return false;
  }
}

// 检查是否为豁免的页面（根据路径/标题/组件标记）
export function isExemptPage(): boolean {
  try {
    const href = window.location.href;
    const pathname = (window.location.pathname || "").toLowerCase();
    const title = (document.title || "").toLowerCase();

    if (EXEMPT_PATH_KEYWORDS.some((k) => pathname.includes(k))) {
      return true;
    }

    if (EXEMPT_TITLE_KEYWORDS.some((k) => title.includes(k))) {
      return true;
    }

    for (const marker of COMPONENT_EXEMPT_MARKERS) {
      if (document.querySelector(getMarkerSelectors(marker).join(", "))) {
        return true;
      }
    }

    // 特殊处理 LibreChat 页面
    if (
      document.querySelector('[data-component="LibreChatPage"]') ||
      document.querySelector('[data-page="librechat"]') ||
      pathname.includes("/librechat")
    ) {
      return true;
    }

    // 特殊处理首次访问验证页面
    if (
      document.querySelector('[data-component="FirstVisitVerification"]') ||
      document.querySelector('[data-page="FirstVisitVerification"]') ||
      document.querySelector('[data-view="FirstVisitVerification"]') ||
      pathname.includes("/verification") ||
      pathname.includes("/verify") ||
      title.includes("verification") ||
      title.includes("verify")
    ) {
      return true;
    }

    // 可信来源的整页资源（如受信任CDN/域名提供的页面片段）
    if (TRUSTED_HOST_PREFIXES.some((prefix) => href.startsWith(prefix))) {
      return true;
    }

    return false;
  } catch {
    return false;
  }
}

// 检查当前页面是否被豁免（调试用）
export function checkExemptStatus(onError?: (error: unknown) => void): ExemptStatus {
  const exemptReasons: string[] = [];
  let isExempt = false;
  let trusted = false;

  try {
    const href = window.location.href;
    const pathname = (window.location.pathname || "").toLowerCase();
    const title = (document.title || "").toLowerCase();

    trusted = isTrustedUrl(href);
    if (trusted) {
      exemptReasons.push("可信URL");
      isExempt = true;
    }

    const matchedPaths = EXEMPT_PATH_KEYWORDS.filter((k) => pathname.includes(k));
    if (matchedPaths.length > 0) {
      exemptReasons.push(`路径豁免: ${matchedPaths.join(", ")}`);
      isExempt = true;
    }

    const matchedTitles = EXEMPT_TITLE_KEYWORDS.filter((k) => title.includes(k));
    if (matchedTitles.length > 0) {
      exemptReasons.push(`标题豁免: ${matchedTitles.join(", ")}`);
      isExempt = true;
    }

    const foundMarkers: string[] = [];
    for (const marker of COMPONENT_EXEMPT_MARKERS) {
      for (const selector of getMarkerSelectors(marker)) {
        if (document.querySelector(selector)) {
          foundMarkers.push(`${marker} (${selector})`);
          break;
        }
      }
    }

    if (foundMarkers.length > 0) {
      exemptReasons.push(`组件标记豁免: ${foundMarkers.join(", ")}`);
      isExempt = true;
    }

    return {
      isExempt,
      isTrustedUrl: trusted,
      exemptReasons,
    };
  } catch (error) {
    onError?.(error);
    return {
      isExempt: false,
      isTrustedUrl: false,
      exemptReasons: ["检查失败"],
    };
  }
}

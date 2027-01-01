import { isExemptPage, isTrustedUrl } from "./exemptions";
import { protectedBrandTexts } from "./brandProtection";
import type { ProxyTamperingChanges, SafeLogger } from "./types";

const CRITICAL_TEXT_PATTERNS = [
  /Happy[-]?clo/gi,
  /Happy\s*TTS/gi,
  /Happy(?![-\s]?(clo|tts))/gi,
  /TTS/gi,
  /Text\s*to\s*Speech/gi,
];

const SAFE_ELEMENT_IDENTIFIERS = [
  "loading",
  "spinner",
  "progress",
  "toast",
  "notification",
  "modal",
  "popup",
  "tooltip",
  "dropdown",
  "menu",
  "chat",
  "message",
  "conversation",
  "dialog",
  "librechat",
  "user",
  "assistant",
  "bot",
  "ai",
  "streaming",
];

const SAFE_TEXT_PATTERNS = [
  /loading/gi,
  /spinner/gi,
  /progress/gi,
  /toast/gi,
  /notification/gi,
  /modal/gi,
  /popup/gi,
  /tooltip/gi,
  /dropdown/gi,
  /menu/gi,
  /用户/gi,
  /助手/gi,
  /assistant/gi,
  /user/gi,
  /生成中/gi,
  /发送中/gi,
  /streaming/gi,
  /聊天/gi,
  /对话/gi,
  /消息/gi,
  /验证/gi,
  /verification/gi,
  /verify/gi,
  /captcha/gi,
  /turnstile/gi,
  /人机验证/gi,
  /安全验证/gi,
  /首次访问/gi,
  /first visit/gi,
  /欢迎访问/gi,
  /welcome/gi,
  /继续访问/gi,
  /验证通过/gi,
  /验证成功/gi,
  /验证失败/gi,
  /重试/gi,
  /retry/gi,
];

const SAFE_DOM_SELECTORS = [
  "[data-loading]",
  "[data-spinner]",
  "[data-progress]",
  ".loading",
  ".spinner",
  ".progress",
  ".toast",
  ".notification",
  ".modal",
  ".popup",
  '[class*="loading"]',
  '[class*="spinner"]',
  '[class*="progress"]',
];

const DYNAMIC_DOM_PATTERNS = [
  /loading/gi,
  /spinner/gi,
  /progress/gi,
  /toast/gi,
  /notification/gi,
  /modal/gi,
  /popup/gi,
];

const NORMAL_UPDATE_PATTERNS = [
  /loading/gi,
  /spinner/gi,
  /progress/gi,
  /data-loaded/gi,
  /dynamic-content/gi,
];

const TIMESTAMP_ID_PATTERNS = [/\d{13,}/g, /[a-f0-9]{8,}/gi, /t=\d+/gi];

const PROXY_SIGNATURES = [
  /sub_filter/gi,
  /nginx/gi,
  /proxy_pass/gi,
  /<!--\s*nginx\s*-->/,
  /<!--\s*proxy\s*-->/,
];

export function isCriticalText(text: string): boolean {
  return CRITICAL_TEXT_PATTERNS.some((pattern) => pattern.test(text));
}

export function extractCriticalTexts(): string[] {
  const texts: string[] = [];
  const walker = document.createTreeWalker(
    document.body,
    NodeFilter.SHOW_TEXT,
    null
  );

  let node: Node | null;
  while ((node = walker.nextNode()) !== null) {
    const text = node.textContent?.trim();
    if (text && isCriticalText(text)) {
      texts.push(text);
    }
  }
  return texts;
}

export function isSafeTextChange(text: string, node: Node): boolean {
  let parent = node.parentElement;
  while (parent) {
    const className =
      typeof parent.className === "string"
        ? parent.className.toLowerCase()
        : "";
    const id = typeof parent.id === "string" ? parent.id.toLowerCase() : "";

    if (
      SAFE_ELEMENT_IDENTIFIERS.some(
        (safeId) => className.includes(safeId) || id.includes(safeId)
      )
    ) {
      return true;
    }

    parent = parent.parentElement;
  }

  return SAFE_TEXT_PATTERNS.some((pattern) => pattern.test(text));
}

export function isSafeDOMChange(mutation: MutationRecord): boolean {
  if (mutation.type === "childList") {
    for (const node of mutation.addedNodes) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        const element = node as Element;
        if (SAFE_DOM_SELECTORS.some((selector) => element.matches(selector))) {
          return true;
        }
      }
    }

    if (mutation.addedNodes.length > 0) {
      const addedContent = Array.from(mutation.addedNodes)
        .map((node) => node.textContent || "")
        .join("");

      if (DYNAMIC_DOM_PATTERNS.some((pattern) => pattern.test(addedContent))) {
        return true;
      }
    }
  }

  return false;
}

export function checkIfNormalUpdate(
  currentContent: string,
  originalPageContent: string
): boolean {
  if (currentContent.length > originalPageContent.length) {
    const addedContent = currentContent.replace(originalPageContent, "");
    if (addedContent.length > 50) {
      return true;
    }
  }

  if (NORMAL_UPDATE_PATTERNS.some((pattern) => pattern.test(currentContent))) {
    return true;
  }

  return TIMESTAMP_ID_PATTERNS.some((pattern) => pattern.test(currentContent));
}

export function analyzeContentChanges(
  currentContent: string,
  originalPageContent: string,
  debugMode: boolean,
  safeLog: SafeLogger
): ProxyTamperingChanges {
  if (isExemptPage()) {
    return {
      hasProxyTampering: false,
      replacedTexts: [],
      addedContent: [],
      removedContent: [],
      confidence: 0,
    };
  }

  const result: ProxyTamperingChanges = {
    hasProxyTampering: false,
    replacedTexts: [],
    addedContent: [],
    removedContent: [],
    confidence: 0,
  };

  let confidenceScore = 0;

  if (PROXY_SIGNATURES.some((sig) => sig.test(currentContent))) {
    result.hasProxyTampering = true;
    confidenceScore += 50;

    if (debugMode) {
      safeLog(
        "log",
        "检测到代理特征:",
        PROXY_SIGNATURES.filter((sig) => sig.test(currentContent))
      );
    }
  }

  const criticalTexts = protectedBrandTexts();
  const missingTexts: string[] = [];

  criticalTexts.forEach((text) => {
    const pattern = new RegExp(
      text.replace(/[-\/\\^$*+?.()|[\]{}]/g, "\\$&"),
      "gi"
    );
    if (!pattern.test(currentContent)) {
      missingTexts.push(text);
      confidenceScore += 20;
    }
  });

  if (missingTexts.length > 0) {
    result.replacedTexts = missingTexts;
    result.hasProxyTampering = true;

    if (debugMode) {
      safeLog("log", "️ 检测到缺失的关键文本:", missingTexts);
    }
  }

  const lengthDiff = Math.abs(
    currentContent.length - originalPageContent.length
  );
  const lengthPercentage =
    originalPageContent.length > 0
      ? (lengthDiff / originalPageContent.length) * 100
      : 0;

  if (lengthDiff > 5000 || lengthPercentage > 20) {
    confidenceScore += 10;

    if (debugMode) {
      safeLog("log", " 内容长度异常:", {
        original: originalPageContent.length,
        current: currentContent.length,
        difference: lengthDiff,
        percentage: lengthPercentage.toFixed(2) + "%",
      });
    }
  }

  if (checkIfNormalUpdate(currentContent, originalPageContent)) {
    confidenceScore -= 50;
    if (debugMode) {
      safeLog("log", " 检测到正常页面更新，大幅降低篡改置信度");
    }
  }

  if (isTrustedUrl(window.location.href)) {
    confidenceScore -= 40;
    if (debugMode) {
      safeLog("log", " 在可信域名，降低篡改置信度");
    }
  }

  result.confidence = Math.max(0, Math.min(100, confidenceScore));
  return result;
}

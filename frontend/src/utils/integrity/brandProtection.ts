import { getBrand } from "../brand";
import type { SafeLogger } from "./types";

export const BRAND_PROTECTED_IDS: readonly string[] = [
  "app-header-container",
  "app-header-content",
  "app-brand-logo",
  "app-brand-icon",
  "app-brand-text",
];

/**
 * 检查是否为品牌保护元素
 */
export function isBrandProtectedElement(elementId: string): boolean {
  return BRAND_PROTECTED_IDS.includes(elementId);
}

/**
 * 「必须出现在页面里」的品牌文本。
 *
 * 品牌名不能写死：双品牌下匿名/普通用户看到的是「数理天工」，写死 "Synapse" 会让
 * 整站被判成「品牌文本被删除」。这里取当前生效的品牌名，去重后与固定标识一起返回。
 */
export function protectedBrandTexts(): string[] {
  const brandName = getBrand().name;
  const texts = ["SynapticArch", brandName, "Happy"];
  return texts.filter((text, index) => texts.indexOf(text) === index);
}

/**
 * 恢复品牌容器内容
 */
export function restoreBrandContainerContent(container: Element): void {
  const brand = getBrand();

  const brandTextElement = container.querySelector("#app-brand-text");
  if (brandTextElement && brandTextElement.textContent !== brand.name) {
    brandTextElement.textContent = brand.name;
  }

  // 真实 DOM 是 <img id="app-brand-icon">，这里只比对并恢复 src。
  const brandIcon = container.querySelector("#app-brand-icon");
  if (brandIcon && brandIcon.getAttribute("src") !== brand.logoUrl) {
    brandIcon.setAttribute("src", brand.logoUrl);
  }
}

/**
 * 恢复品牌元素内容
 */
export function restoreBrandElement(
  elementId: string,
  element: Element,
  safeLog: SafeLogger,
  debugMode: boolean
): void {
  try {
    switch (elementId) {
      case "app-brand-text": {
        const brandName = getBrand().name;
        if (element.textContent !== brandName) {
          element.textContent = brandName;
          element.setAttribute("data-original-text", brandName);
          element.setAttribute("data-critical-text", brandName);
        }
        break;
      }

      case "app-brand-icon": {
        const brandLogoUrl = getBrand().logoUrl;
        if (element.getAttribute("src") !== brandLogoUrl) {
          element.setAttribute("src", brandLogoUrl);
        }
        break;
      }

      case "app-brand-logo":
      case "app-header-content":
      case "app-header-container":
        restoreBrandContainerContent(element);
        break;
    }

    if (debugMode) {
      safeLog("log", " 品牌元素已恢复:", elementId);
    }
  } catch (error) {
    safeLog("error", " 恢复品牌元素失败:", { elementId, error });
  }
}

/**
 * 恢复品牌元素属性
 */
export function restoreBrandElementAttributes(
  element: Element,
  elementId: string,
  safeLog: SafeLogger,
  debugMode: boolean
): void {
  switch (elementId) {
    case "app-header-container":
      element.setAttribute("data-integrity", "critical");
      element.setAttribute("data-protection", "maximum");
      element.setAttribute("data-component", "AppHeader");
      break;

    case "app-header-content":
      element.setAttribute("data-integrity", "critical");
      break;

    case "app-brand-logo":
      element.setAttribute("data-integrity", "critical");
      element.setAttribute("data-protection", "brand-identity");
      element.setAttribute("data-critical-text", getBrand().name);
      break;

    case "app-brand-icon":
      element.setAttribute("data-integrity", "critical");
      element.setAttribute("data-protection", "brand-icon");
      break;

    case "app-brand-text":
      element.setAttribute("data-integrity", "critical");
      element.setAttribute("data-protection", "brand-text");
      element.setAttribute("data-critical-text", getBrand().name);
      element.setAttribute("data-original-text", getBrand().name);
      break;
  }

  if (debugMode) {
    safeLog("log", " 品牌元素属性已恢复:", elementId);
  }
}

/**
 * 检查品牌保护区域完整性
 */
export function checkBrandProtectionIntegrity(
  onBrandTampering: (elementId: string, element: Element) => void,
  safeLog: SafeLogger,
  debugMode: boolean
): void {
  const brandTextElement = document.getElementById("app-brand-text");
  if (brandTextElement) {
    const expectedText = getBrand().name;
    if (brandTextElement.textContent !== expectedText) {
      if (debugMode) {
        safeLog("warn", " 品牌文本被篡改:", {
          expected: expectedText,
          actual: brandTextElement.textContent,
        });
      }
      onBrandTampering("app-brand-text", brandTextElement);
    }
  }

  // G9-28：真实 DOM 是 <img id="app-brand-icon">，直接校验 src。
  const brandIcon = document.getElementById("app-brand-icon");
  if (brandIcon) {
    const expectedSrc = getBrand().logoUrl;
    const actualSrc = brandIcon.getAttribute("src");
    if (actualSrc !== expectedSrc) {
      if (debugMode) {
        safeLog("warn", " 品牌图标被篡改", { expectedSrc, actualSrc });
      }
      onBrandTampering("app-brand-icon", brandIcon);
    }
  }

  const requiredAttributes = ["data-integrity", "data-protection"];
  BRAND_PROTECTED_IDS.forEach((id) => {
    const element = document.getElementById(id);
    if (!element) return;

    const missingAttributes = requiredAttributes.filter(
      (attr) => !element.hasAttribute(attr)
    );
    if (missingAttributes.length > 0) {
      if (debugMode) {
        safeLog("warn", " 品牌元素关键属性被移除:", {
          elementId: id,
          missingAttributes,
        });
      }
      restoreBrandElementAttributes(element, id, safeLog, debugMode);
    }
  });
}

/**
 * 设置品牌保护区域的完整性基准
 */
export function setupBrandProtectionBaseline(
  setIntegrity: (elementId: string, content: string) => void,
  safeLog: SafeLogger,
  debugMode: boolean
): void {
  try {
    BRAND_PROTECTED_IDS.forEach((id) => {
      const element = document.getElementById(id);
      if (element) {
        setIntegrity(id, element.innerHTML);

        if (debugMode) {
          safeLog("log", `️ 品牌保护基准已设置: ${id}`, {
            contentLength: element.innerHTML.length,
            textContent: element.textContent?.substring(0, 50) + "...",
          });
        }
      }
    });

    const brandTextElement = document.getElementById("app-brand-text");
    if (brandTextElement) {
      setIntegrity("brand-text-content", brandTextElement.textContent || "");
    }

    const brandIcon = document.getElementById("app-brand-icon");
    if (brandIcon) {
      setIntegrity("brand-icon-src", brandIcon.getAttribute("src") || "");
    }
  } catch (error) {
    safeLog("error", " 设置品牌保护基准失败:", error);
  }
}

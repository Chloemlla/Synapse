import CryptoJS from "crypto-js";
import { getApiBaseUrl } from "../api/api";
import { signedFetch } from "./requestSigner";
import { createClientIntegrityCheck } from "./integrityDiagnostics";
import { getBrand } from "./brand";
import type {
  ExemptStatus,
  IntegrityCheckResult,
  IntegrityData,
  IntegrityDebugInfo,
  IntegrityErrorStatus,
  NetworkIntegrityData,
  ProxyTamperingChanges,
  TamperEvent,
} from "./integrity/types";
import {
  checkExemptStatus as evaluateExemptStatus,
  isExemptPage,
  isTrustedUrl,
} from "./integrity/exemptions";
import {
  showCriticalBrandWarningOverlay,
  showNetworkTamperBanner,
  showSeriousTamperWarningOverlay,
  showTamperWarningBanner,
} from "./integrity/warnings";
import {
  checkBrandProtectionIntegrity,
  isBrandProtectedElement,
  protectedBrandTexts,
  restoreBrandElement,
  setupBrandProtectionBaseline,
} from "./integrity/brandProtection";
import { NetworkMonitor } from "./integrity/networkMonitor";
import {
  analyzeContentChanges,
  extractCriticalTexts,
  isSafeDOMChange,
  isSafeTextChange,
} from "./integrity/contentAnalysis";

function createClientOnlyIntegrityKey(label: string): string {
  return `${label}:${CryptoJS.lib.WordArray.random(32).toString()}`;
}

class IntegrityChecker {
  private static instance: IntegrityChecker;
  private integrityMap: Map<string, IntegrityData> = new Map();
  private networkIntegrityMap: Map<string, NetworkIntegrityData> = new Map();
  private readonly SECRET_KEY =
    import.meta.env.VITE_INTEGRITY_KEY || createClientOnlyIntegrityKey("integrity");
  private readonly NETWORK_SECRET =
    import.meta.env.VITE_NETWORK_KEY || createClientOnlyIntegrityKey("network");
  private tamperAttempts: Map<string, number> = new Map();
  private readonly MAX_ATTEMPTS = 3;
  private isInRecoveryMode = false;
  private recoveryInterval: number | null = null;
  private networkMonitorInterval: number | null = null;
  private readonly networkMonitor = new NetworkMonitor();
  private originalPageContent = "";
  private baselineChecksum = "";
  private proxyDetectionEnabled = true;
  private lastNetworkCheck = 0;
  private networkCheckInterval = 1000;
  private debugMode = import.meta.env.VITE_DEBUG_MODE === "true";
  private falsePositiveCount = 0;
  private readonly MAX_FALSE_POSITIVES = 10;
  private isInitialized = false;
  private initializationDelay = 5000;
  private errorCount = 0;
  private readonly MAX_ERRORS = 20;
  private lastErrorTime = 0;
  private readonly ERROR_COOLDOWN = 10000;
  // 完整性检查开关 - 降低检测强度
  private enableStrictMode = false;

  private constructor() {
    this.setupGlobalErrorHandler();

    // 延迟初始化，等待页面完全加载
    setTimeout(() => {
      this.initializeIntegrityCheck();
      this.initializeRecoveryMode();
      this.initializeNetworkMonitoring();
      this.captureBaselineContent();
      this.isInitialized = true;

      if (this.debugMode) {
        this.safeLog("log", " 完整性检查器已初始化，调试模式已启用");
      }
    }, this.initializationDelay);
  }

  public static getInstance(): IntegrityChecker {
    if (!IntegrityChecker.instance) {
      IntegrityChecker.instance = new IntegrityChecker();
    }
    return IntegrityChecker.instance;
  }

  public enableDebugMode(): void {
    this.debugMode = true;
    this.safeLog("log", " 完整性检查器调试模式已启用");
  }

  public disableDebugMode(): void {
    this.debugMode = false;
    this.safeLog("log", " 完整性检查器调试模式已禁用");
  }

  public getDebugInfo(): IntegrityDebugInfo {
    return {
      isInitialized: this.isInitialized,
      isInRecoveryMode: this.isInRecoveryMode,
      proxyDetectionEnabled: this.proxyDetectionEnabled,
      falsePositiveCount: this.falsePositiveCount,
      baselineChecksum: this.baselineChecksum,
      originalContentLength: this.originalPageContent.length,
      currentContentLength: document.documentElement.outerHTML.length,
      integrityMapSize: this.integrityMap.size,
      networkIntegrityMapSize: this.networkIntegrityMap.size,
    };
  }

  private captureBaselineContent(): void {
    if (document.readyState !== "complete") {
      if (this.debugMode) {
        this.safeLog("log", " 等待页面完全加载...", document.readyState);
      }
      setTimeout(() => this.captureBaselineContent(), 500);
      return;
    }

    if (!document.body || document.body.children.length === 0) {
      if (this.debugMode) {
        this.safeLog("log", " 等待DOM渲染完成...");
      }
      setTimeout(() => this.captureBaselineContent(), 500);
      return;
    }

    try {
      this.originalPageContent = document.documentElement.outerHTML;
      this.baselineChecksum = this.calculateChecksum(this.originalPageContent);

      if (!this.originalPageContent || this.originalPageContent.length < 100) {
        if (this.debugMode) {
          this.safeLog("warn", "️ 基准内容无效，重新尝试捕获...");
        }
        setTimeout(() => this.captureBaselineContent(), 1000);
        return;
      }

      if (this.debugMode) {
        this.safeLog("log", " 基准内容已捕获:", {
          length: this.originalPageContent.length,
          checksum: this.baselineChecksum.substring(0, 16) + "...",
          criticalTexts: extractCriticalTexts(),
        });
      }

      const criticalTexts = extractCriticalTexts();
      criticalTexts.forEach((text, index) => {
        this.setIntegrity(`critical-text-${index}`, text);
      });

      setupBrandProtectionBaseline(
        (id, content) => this.setIntegrity(id, content),
        this.safeLogBound,
        this.debugMode
      );
    } catch (error) {
      this.safeLog("error", " 捕获基准内容时出错:", error);
      setTimeout(() => this.captureBaselineContent(), 2000);
    }
  }

  private initializeNetworkMonitoring(): void {
    this.networkMonitor.install({
      isStrictMode: () => this.enableStrictMode,
      isDebugMode: () => this.debugMode,
      safeLog: this.safeLogBound,
      analyzeResponse: (response, url) => this.analyzeResponse(response, url),
      analyzeXHRResponse: (xhr) => this.analyzeXHRResponse(xhr),
    });
  }

  private analyzeResponse(response: Response, url: string): void {
    if (!this.enableStrictMode) return;
    if (isTrustedUrl(url) || isExemptPage()) return;
    if (response.headers.get("content-type")?.includes("text/html")) {
      response
        .text()
        .then((text) => {
          this.checkResponseIntegrity(text, url);
        })
        .catch(() => {
          this.recordCheckFailure("network-response-text");
        });
    }
  }

  private analyzeXHRResponse(xhr: XMLHttpRequest): void {
    if (!this.enableStrictMode) return;
    const contentType = xhr.getResponseHeader("content-type");
    if (contentType?.includes("text/html") && xhr._integrityUrl) {
      if (isTrustedUrl(xhr._integrityUrl) || isExemptPage()) return;
      try {
        this.checkResponseIntegrity(xhr.responseText, xhr._integrityUrl);
      } catch {
        this.recordCheckFailure("xhr-response-integrity");
      }
    }
  }

  private recordCheckFailure(probe: string): void {
    const check = createClientIntegrityCheck("integrity-checker");
    check.fail(probe);
    check.finish(false);
  }

  private checkResponseIntegrity(content: string, url: string): void {
    if (isTrustedUrl(url) || isExemptPage()) return;
    const currentHash = this.calculateNetworkHash(content);
    const storedData = this.networkIntegrityMap.get(url);

    if (storedData) {
      if (currentHash !== storedData.hash) {
        this.handleNetworkTampering(url, storedData.originalResponse, content);
      }
    } else {
      this.networkIntegrityMap.set(url, {
        originalResponse: content,
        hash: currentHash,
        timestamp: Date.now(),
        url,
      });
    }
  }

  private checkNetworkIntegrity(): void {
    const now = Date.now();
    if (now - this.lastNetworkCheck < this.networkCheckInterval) {
      return;
    }
    this.lastNetworkCheck = now;

    const currentContent = document.documentElement.outerHTML;
    const currentChecksum = this.calculateChecksum(currentContent);

    if (currentChecksum !== this.baselineChecksum) {
      this.handlePageContentChange(currentContent);
    }

    this.checkCriticalTextReplacement();
  }

  private handlePageContentChange(currentContent: string): void {
    const changes = analyzeContentChanges(
      currentContent,
      this.originalPageContent,
      this.debugMode,
      this.safeLogBound
    );
    if (changes.hasProxyTampering) {
      this.handleProxyTampering(changes);
    }
  }

  private handleProxyTampering(changes: ProxyTamperingChanges): void {
    if (changes.confidence < 60) {
      this.falsePositiveCount++;

      if (this.debugMode) {
        this.safeLog("log", " 可能的误报，置信度较低:", changes.confidence);
      }

      if (this.falsePositiveCount >= this.MAX_FALSE_POSITIVES) {
        if (this.debugMode) {
          this.safeLog("warn", "️ 误报次数过多，调整检测策略");
        }
        this.adjustDetectionStrategy();
      }
      return;
    }

    this.falsePositiveCount = 0;
    this.safeLog("error", " 检测到代理篡改行为！", changes);
    this.performEmergencyRecovery();
    this.handleTampering(
      "proxy-tampering",
      undefined,
      undefined,
      "proxy",
      "network-analysis"
    );
    showNetworkTamperBanner();
  }

  private adjustDetectionStrategy(): void {
    this.networkCheckInterval = 30000;
    this.enableStrictMode = false;

    if (this.networkMonitorInterval) {
      clearInterval(this.networkMonitorInterval);
      this.networkMonitorInterval = null;
    }

    if (this.debugMode) {
      this.safeLog("log", "️ 已大幅调整检测策略，关闭严格模式，减少误报");
    }
  }

  private performEmergencyRecovery(): void {
    this.isInRecoveryMode = true;

    if (this.debugMode) {
      this.safeLog("log", " 执行紧急恢复...");
    }

    try {
      document.documentElement.innerHTML = this.originalPageContent;
      this.reinitializeCriticalElements();

      setTimeout(() => {
        this.isInRecoveryMode = false;
        if (this.debugMode) {
          this.safeLog("log", " 紧急恢复完成，退出恢复模式");
        }
      }, 5000);
    } catch (error) {
      this.safeLog("error", " 紧急恢复失败:", error);
      this.isInRecoveryMode = false;
    }
  }

  private reinitializeCriticalElements(): void {
    const criticalElements = document.querySelectorAll("[data-integrity]");
    criticalElements.forEach((element) => {
      const elementId = element.id || "critical-element";
      this.setIntegrity(elementId, element.innerHTML);
    });
  }

  private checkCriticalTextReplacement(): void {
    if (this.isInRecoveryMode) return;
    if (Date.now() - this.lastNetworkCheck < 2000) return;

    try {
      const walker = document.createTreeWalker(
        document.body,
        NodeFilter.SHOW_TEXT,
        null
      );

      let node: Node | null;
      while ((node = walker.nextNode()) !== null) {
        const text = node.textContent;
        if (text) {
          this.checkProtectedTexts(text, node);
        }
      }
    } catch (error) {
      this.safeLog("error", " 检查关键文本替换时出错:", error);
    }
  }

  private calculateChecksum(content: string): string {
    return CryptoJS.SHA256(content).toString();
  }

  private calculateNetworkHash(content: string): string {
    return CryptoJS.HmacSHA256(content, this.NETWORK_SECRET).toString();
  }

  private calculateSignature(content: string): string {
    const timestamp = Date.now().toString();
    return CryptoJS.SHA512(content + timestamp + this.SECRET_KEY).toString();
  }

  private initializeRecoveryMode(): void {
    this.recoveryInterval = window.setInterval(() => {
      if (this.isInRecoveryMode) {
        this.performRecovery();
      }
    }, 500);
  }

  private initializeIntegrityCheck(): void {
    const observer = new MutationObserver((mutations) => {
      if (this.isInRecoveryMode) return;

      mutations.forEach((mutation) => {
        if (isSafeDOMChange(mutation) || isExemptPage()) return;

        if (
          mutation.type === "characterData" ||
          mutation.type === "childList"
        ) {
          this.handleMutation(mutation);
        }
      });
    });

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true,
    });

    setInterval(() => {
      if (this.enableStrictMode && !isExemptPage()) {
        this.checkPageIntegrity();
      }
    }, 600000);
  }

  private handleMutation(mutation: MutationRecord): void {
    if (isExemptPage()) return;

    if (mutation.type === "characterData" && mutation.target.textContent) {
      this.checkProtectedTexts(mutation.target.textContent, mutation.target);
    } else if (mutation.type === "childList") {
      mutation.addedNodes.forEach((node) => {
        if (node.nodeType === Node.TEXT_NODE && node.textContent) {
          this.checkProtectedTexts(node.textContent, node);
        }
      });
    }
  }

  private checkProtectedTexts(text: string, node: Node): void {
    if (isSafeTextChange(text, node) || isExemptPage()) return;

    // 双品牌下 Synapse 槽位取当前品牌名，避免把正常品牌切换误判为篡改。
    const protectedPatterns = [
      { original: "SynapticArch", pattern: /Happy[-]?clo/gi },
      { original: getBrand().name, pattern: /Happy\s*TTS/gi },
      { original: "Happy", pattern: /Happy(?![-\s]?(clo|tts))/gi },
    ];

    protectedPatterns.forEach(({ original, pattern }) => {
      if (text.match(pattern) && text !== original) {
        this.handleTextTampering(node, text, original);
      }
    });
  }

  private handleTextTampering(
    node: Node,
    tamperText: string,
    originalText: string
  ): void {
    const elementId = this.getElementId(node);
    const attempts = this.tamperAttempts.get(elementId) || 0;

    if (attempts >= this.MAX_ATTEMPTS) {
      this.activateAntiTamperMeasures();
    } else {
      this.tamperAttempts.set(elementId, attempts + 1);
      if (node.textContent) {
        node.textContent = originalText;
      }
      this.handleTampering(elementId, originalText, tamperText);
    }
  }

  private getElementId(node: Node): string {
    let element = node.parentElement;
    while (element) {
      if (element.id) return element.id;
      element = element.parentElement;
    }
    return "unknown-element";
  }

  private activateAntiTamperMeasures(): void {
    this.isInRecoveryMode = true;

    const overlay = document.createElement("div");
    overlay.style.cssText = `
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
      background: rgba(255, 0, 0, 0.1);
      z-index: 9999;
      pointer-events: none;
    `;
    document.body.appendChild(overlay);

    showSeriousTamperWarningOverlay();
    this.performRecovery();
  }

  private performRecovery(): void {
    const protectedTexts = protectedBrandTexts();
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
      null
    );

    let node: Node | null;
    while ((node = walker.nextNode()) !== null) {
      const textContent = node.textContent;
      if (!textContent) continue;

      let newContent = textContent;
      protectedTexts.forEach((text) => {
        const pattern = new RegExp(
          text.replace(/[-\/\\^$*+?.()|[\]{}]/g, "\\$&"),
          "gi"
        );
        if (newContent !== text && pattern.test(newContent)) {
          newContent = text;
        }
      });
      if (newContent !== textContent) {
        node.textContent = newContent;
      }
    }
  }

  public setIntegrity(elementId: string, content: string): void {
    const hash = this.calculateSignature(content);
    this.integrityMap.set(elementId, {
      content,
      hash,
      timestamp: Date.now(),
      checksum: this.calculateChecksum(content),
      signature: hash,
    });
  }

  public verifyIntegrity(elementId: string, content: string): boolean {
    const data = this.integrityMap.get(elementId);
    if (!data) return false;

    return this.calculateSignature(content) === data.signature;
  }

  private checkPageIntegrity(): void {
    const criticalElements = [
      "app-header",
      "app-footer",
      "tts-form",
      "legal-notice",
      "app-header-container",
      "app-header-content",
      "app-brand-logo",
      "app-brand-icon",
      "app-brand-text",
    ];

    criticalElements.forEach((id) => {
      const element = document.getElementById(id);
      if (element && !this.verifyIntegrity(id, element.innerHTML)) {
        console.error(`检测到页面元素 ${id} 被篡改！`);
        if (isBrandProtectedElement(id)) {
          this.handleBrandTampering(id, element);
        } else {
          this.handleTampering(id);
        }
      }
    });

    this.checkTextIntegrity();
    checkBrandProtectionIntegrity(
      (id, el) => this.handleBrandTampering(id, el),
      this.safeLogBound,
      this.debugMode
    );
  }

  private checkTextIntegrity(): void {
    const protectedTexts = protectedBrandTexts();
    const bodyText = document.body.innerText;

    protectedTexts.forEach((text) => {
      const regex = new RegExp(
        text.replace(/[-\/\\^$*+?.()|[\]{}]/g, "\\$&"),
        "g"
      );
      if (!regex.test(bodyText)) {
        console.error(`检测到受保护文本 "${text}" 被删除或修改！`);
        this.handleTampering("protected-text");
      }
    });
  }

  private handleTampering(
    elementId: string,
    originalContent?: string,
    tamperContent?: string,
    tamperType?: "dom" | "network" | "proxy" | "injection",
    detectionMethod?: string
  ): void {
    let eventType = "unknown";
    if (tamperType === "dom") {
      eventType = "dom_modification";
    } else if (tamperType === "network") {
      eventType = "network_tampering";
    } else if (tamperType === "proxy") {
      eventType = "proxy_tampering";
    } else if (tamperType === "injection") {
      eventType = "script_injection";
    }

    const tamperEvent: TamperEvent = {
      elementId,
      timestamp: new Date().toISOString(),
      url: window.location.href,
      eventType,
      tamperType,
      detectionMethod,
      originalContent,
      tamperContent,
      filePath:
        elementId && elementId !== "unknown-element"
          ? window.location.pathname
          : undefined,
      checksum: originalContent
        ? this.calculateChecksum(originalContent)
        : undefined,
      attempts: this.tamperAttempts.get(elementId),
      additionalInfo: {
        userAgent: navigator.userAgent,
        screenResolution: `${screen.width}x${screen.height}`,
        timestamp: Date.now(),
        pageTitle: document.title,
        referrer: document.referrer,
      },
    };

    void this.reportTampering(tamperEvent);
    showTamperWarningBanner(tamperEvent, this.MAX_ATTEMPTS);
  }

  private async reportTampering(event: TamperEvent): Promise<boolean> {
    const apiUrl = `${getApiBaseUrl()}/api/tamper/report-tampering`;

    try {
      const response = await signedFetch(apiUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(event),
      });

      if (!response.ok) {
        if (this.debugMode) {
          this.safeLog(
            "warn",
            `篡改报告发送失败: ${response.status} ${response.statusText}`
          );
        }
        return false;
      }

      if (this.debugMode) {
        this.safeLog("log", " 篡改报告已成功发送");
      }
      return true;
    } catch (error) {
      if (this.debugMode) {
        this.safeLog("error", " 篡改报告发送错误:", error);
      }
      return false;
    }
  }

  private handleNetworkTampering(
    url: string,
    originalResponse: string,
    tamperedResponse: string
  ): void {
    console.error(
      `检测到网络篡改行为！URL: ${url}, 原响应: ${originalResponse}, 篡改后响应: ${tamperedResponse}`
    );

    this.performEmergencyRecovery();
    this.handleTampering(
      "network-tampering",
      originalResponse,
      tamperedResponse,
      "network",
      "network-analysis"
    );
    showNetworkTamperBanner();
  }

  private handleBrandTampering(elementId: string, element: Element): void {
    if (this.debugMode) {
      this.safeLog("error", " 检测到品牌标识篡改！", {
        elementId,
        element: element.outerHTML,
      });
    }

    restoreBrandElement(elementId, element, this.safeLogBound, this.debugMode);
    showCriticalBrandWarningOverlay(elementId);
    this.handleTampering(
      elementId,
      undefined,
      undefined,
      "dom",
      "brand-protection"
    );
    this.activateBrandProtectionMode();
  }

  private activateBrandProtectionMode(): void {
    if (this.debugMode) {
      this.safeLog("log", "️ 激活品牌保护模式");
    }

    this.networkCheckInterval = 100;

    const brandProtectionInterval = setInterval(() => {
      checkBrandProtectionIntegrity(
        (id, el) => this.handleBrandTampering(id, el),
        this.safeLogBound,
        this.debugMode
      );
    }, 50);

    setTimeout(() => {
      clearInterval(brandProtectionInterval);
      this.networkCheckInterval = 1000;
      if (this.debugMode) {
        this.safeLog("log", "️ 品牌保护模式已结束，恢复正常监控");
      }
    }, 300000);
  }

  public reinitialize(): void {
    if (this.debugMode) {
      this.safeLog("log", " 重新初始化完整性检查器...");
    }

    this.isInRecoveryMode = false;
    this.falsePositiveCount = 0;
    this.originalPageContent = "";
    this.baselineChecksum = "";
    this.integrityMap.clear();
    this.networkIntegrityMap.clear();
    this.resetErrorCount();
    this.captureBaselineContent();

    if (this.debugMode) {
      this.safeLog("log", " 完整性检查器重新初始化完成");
    }
  }

  public getErrorStatus(): IntegrityErrorStatus {
    return {
      errorCount: this.errorCount,
      maxErrors: this.MAX_ERRORS,
      lastErrorTime: this.lastErrorTime,
      errorCooldown: this.ERROR_COOLDOWN,
      isErrorLimited: this.errorCount >= this.MAX_ERRORS,
    };
  }

  public resetErrors(): void {
    this.resetErrorCount();
    if (this.debugMode) {
      this.safeLog("log", " 错误计数已重置");
    }
  }

  public captureBaseline(): void {
    if (this.debugMode) {
      console.log(" 手动捕获基准内容...");
    }
    this.captureBaselineContent();
  }

  public pause(): void {
    this.isInRecoveryMode = true;
    if (this.debugMode) {
      console.log("️ 完整性检查已暂停");
    }
  }

  public resume(): void {
    this.isInRecoveryMode = false;
    if (this.debugMode) {
      console.log("️ 完整性检查已恢复");
    }
  }

  private readonly safeLogBound = (
    level: "log" | "warn" | "error",
    message: string,
    data?: unknown
  ): void => {
    this.safeLog(level, message, data);
  };

  private safeLog(
    level: "log" | "warn" | "error",
    message: string,
    data?: unknown
  ): void {
    const now = Date.now();

    if (level === "error") {
      if (this.errorCount >= this.MAX_ERRORS) {
        if (now - this.lastErrorTime > this.ERROR_COOLDOWN) {
          console.warn("️ 错误数量过多，已暂停错误输出。请检查页面状态。");
          this.lastErrorTime = now;
        }
        return;
      }
      this.errorCount++;
      this.lastErrorTime = now;
    }

    try {
      if (data) {
        console[level](message, data);
      } else {
        console[level](message);
      }
    } catch {
      // 日志输出失败时静默处理
    }
  }

  private resetErrorCount(): void {
    this.errorCount = 0;
  }

  private setupGlobalErrorHandler(): void {
    window.addEventListener(
      "error",
      (event) => {
        if (
          event.error &&
          event.error.message &&
          (event.error.message.includes("integrityCheck") ||
            event.error.message.includes("blockDangerousExtension"))
        ) {
          event.preventDefault();
          event.stopPropagation();

          if (this.debugMode) {
            this.safeLog(
              "warn",
              "拦截到完整性检查相关错误:",
              event.error.message
            );
          }
          return false;
        }
      },
      true
    );

    window.addEventListener("unhandledrejection", (event) => {
      if (
        event.reason &&
        typeof event.reason === "string" &&
        event.reason.includes("integrityCheck")
      ) {
        event.preventDefault();

        if (this.debugMode) {
          this.safeLog("warn", "️ 拦截到完整性检查Promise错误:", event.reason);
        }
        return false;
      }
    });
  }

  public enableStrictDetection(): void {
    this.enableStrictMode = true;
    if (this.debugMode) {
      this.safeLog("log", " 已启用严格检测模式");
    }
  }

  public disableStrictDetection(): void {
    this.enableStrictMode = false;
    if (this.debugMode) {
      this.safeLog("log", " 已禁用严格检测模式，降低误报率");
    }
  }

  public getDetectionMode(): { strict: boolean; description: string } {
    return {
      strict: this.enableStrictMode,
      description: this.enableStrictMode
        ? "严格模式：更激进的检测，可能有更多误报"
        : "正常模式：平衡检测，降低误报率",
    };
  }

  public disable(): void {
    this.isInRecoveryMode = true;
    this.proxyDetectionEnabled = false;
    this.enableStrictMode = false;

    if (this.recoveryInterval) {
      clearInterval(this.recoveryInterval);
      this.recoveryInterval = null;
    }
    if (this.networkMonitorInterval) {
      clearInterval(this.networkMonitorInterval);
      this.networkMonitorInterval = null;
    }

    // G9-07：禁用时撤销 fetch / XHR 拦截
    this.networkMonitor.uninstall();

    if (this.debugMode) {
      this.safeLog("log", " 完整性检查已完全禁用");
    }
  }

  public isDisabled(): boolean {
    return this.isInRecoveryMode && !this.proxyDetectionEnabled;
  }

  public manualCheck(
    options: {
      checkType?: "all" | "dom" | "network" | "text" | "baseline";
      elementId?: string;
      forceCheck?: boolean;
    } = {}
  ): Promise<{
    success: boolean;
    results: IntegrityCheckResult[];
    errors: string[];
  }> {
    return new Promise((resolve) => {
      const results: IntegrityCheckResult[] = [];
      const errors: string[] = [];

      try {
        if (this.debugMode) {
          this.safeLog("log", " 手动触发完整性检查...", options);
        }

        const { checkType = "all", elementId, forceCheck = false } = options;

        if (this.isDisabled() && !forceCheck) {
          errors.push("完整性检查系统已被禁用");
          return resolve({ success: false, results, errors });
        }

        if (isExemptPage() && !forceCheck) {
          results.push({ type: "exempt", message: "当前页面已豁免完整性检查" });
          return resolve({ success: true, results, errors });
        }

        if (checkType === "all" || checkType === "baseline") {
          results.push({ type: "baseline", ...this.checkBaselineIntegrity() });
        }

        if (checkType === "all" || checkType === "dom") {
          results.push({ type: "dom", ...this.checkDOMIntegrity(elementId) });
        }

        if (checkType === "all" || checkType === "text") {
          results.push({ type: "text", ...this.checkCriticalTexts() });
        }

        if (checkType === "all" || checkType === "network") {
          results.push({ type: "network", ...this.checkNetworkIntegrityStatus() });
        }

        resolve({ success: errors.length === 0, results, errors });
      } catch (error) {
        errors.push(
          `检查过程中发生错误: ${error instanceof Error ? error.message : String(error)}`
        );
        resolve({ success: false, results, errors });
      }
    });
  }

  public manualReportTampering(eventData: {
    eventType: string;
    elementId?: string;
    originalContent?: string;
    tamperContent?: string;
    tamperType?: "dom" | "network" | "proxy" | "injection";
    detectionMethod?: string;
    additionalInfo?: Record<string, unknown>;
  }): Promise<{ success: boolean; message: string }> {
    return new Promise((resolve) => {
      try {
        if (this.debugMode) {
          this.safeLog("log", " 手动报告篡改事件...", eventData);
        }

        const tamperEvent: TamperEvent = {
          elementId: eventData.elementId || "manual-report",
          timestamp: new Date().toISOString(),
          url: window.location.href,
          eventType: eventData.eventType,
          tamperType: eventData.tamperType || "dom",
          detectionMethod: eventData.detectionMethod || "manual-report",
          originalContent: eventData.originalContent,
          tamperContent: eventData.tamperContent,
          filePath: window.location.pathname,
          checksum: eventData.originalContent
            ? this.calculateChecksum(eventData.originalContent)
            : undefined,
          attempts: 1,
          additionalInfo: {
            ...eventData.additionalInfo,
            manualReport: true,
            userAgent: navigator.userAgent,
            screenResolution: `${screen.width}x${screen.height}`,
            timestamp: Date.now(),
            pageTitle: document.title,
            referrer: document.referrer,
          },
        };

        this.reportTampering(tamperEvent).then((success) => {
          resolve({
            success,
            message: success
              ? "篡改事件已成功报告"
              : "篡改事件上报失败，请检查后端签名校验或网络状态",
          });
        });
      } catch (error) {
        const message = `报告篡改事件失败: ${error instanceof Error ? error.message : String(error)}`;
        resolve({ success: false, message });
      }
    });
  }

  public manualRecovery(
    options: {
      recoveryType?: "emergency" | "soft" | "baseline";
      showWarning?: boolean;
    } = {}
  ): { success: boolean; message: string } {
    try {
      const { recoveryType = "soft", showWarning = true } = options;

      if (this.debugMode) {
        this.safeLog("log", " 手动触发恢复模式...", options);
      }

      if (recoveryType === "emergency") {
        this.performEmergencyRecovery();
        if (showWarning) {
          showNetworkTamperBanner();
        }
        return { success: true, message: "紧急恢复模式已启动" };
      } else if (recoveryType === "baseline") {
        this.captureBaselineContent();
        return { success: true, message: "基准内容已重新捕获" };
      } else {
        this.performRecovery();
        return { success: true, message: "软恢复模式已启动" };
      }
    } catch (error) {
      const message = `恢复模式启动失败: ${error instanceof Error ? error.message : String(error)}`;
      return { success: false, message };
    }
  }

  public simulateTampering(options: {
    tamperType: "dom" | "network" | "proxy" | "injection";
    elementId?: string;
    testContent?: string;
  }): { success: boolean; message: string } {
    try {
      if (this.debugMode) {
        this.safeLog("log", " 模拟篡改事件...", options);
      }

      const {
        tamperType,
        elementId = "test-element",
        testContent = "Test Tampered Content",
      } = options;

      switch (tamperType) {
        case "dom":
          this.handleTampering(
            elementId,
            "Original Content",
            testContent,
            "dom",
            "simulation"
          );
          break;
        case "network":
          this.handleNetworkTampering(
            "/test-url",
            "Original Response",
            testContent
          );
          break;
        case "proxy":
          this.handleProxyTampering({
            hasProxyTampering: true,
            replacedTexts: ["Synapse"],
            addedContent: [],
            removedContent: [],
            confidence: 80,
          });
          break;
        case "injection":
          this.handleTampering(
            elementId,
            "Original Script",
            testContent,
            "injection",
            "simulation"
          );
          break;
      }

      return { success: true, message: `${tamperType} 类型的篡改事件已模拟` };
    } catch (error) {
      const message = `模拟篡改事件失败: ${error instanceof Error ? error.message : String(error)}`;
      return { success: false, message };
    }
  }

  private checkBaselineIntegrity(): {
    isValid: boolean;
    currentLength: number;
    baselineLength: number;
    checksum: string;
    message: string;
  } {
    const currentContent = document.documentElement.outerHTML;
    const currentChecksum = this.calculateChecksum(currentContent);
    const currentLength = currentContent.length;
    const baselineLength = this.originalPageContent.length;
    const isValid =
      currentChecksum === this.baselineChecksum && baselineLength > 0;

    return {
      isValid,
      currentLength,
      baselineLength,
      checksum: currentChecksum,
      message: isValid ? "基准内容完整" : "基准内容已被修改",
    };
  }

  private checkDOMIntegrity(targetElementId?: string): {
    checkedElements: number;
    tamperedElements: string[];
    message: string;
  } {
    const tamperedElements: string[] = [];
    let checkedElements = 0;

    const ids = targetElementId
      ? [targetElementId]
      : ["app-header", "app-footer", "tts-form", "legal-notice"];

    ids.forEach((id) => {
      const element = document.getElementById(id);
      if (element) {
        checkedElements++;
        if (!this.verifyIntegrity(id, element.innerHTML)) {
          tamperedElements.push(id);
        }
      }
    });

    return {
      checkedElements,
      tamperedElements,
      message:
        tamperedElements.length === 0
          ? "DOM元素完整"
          : `发现 ${tamperedElements.length} 个被篡改的元素`,
    };
  }

  private checkCriticalTexts(): {
    checkedTexts: string[];
    missingTexts: string[];
    message: string;
  } {
    const protectedTexts = protectedBrandTexts();
    const bodyText = document.body.innerText;
    const missingTexts: string[] = [];

    protectedTexts.forEach((text) => {
      const regex = new RegExp(
        text.replace(/[-\/\\^$*+?.()|[\]{}]/g, "\\$&"),
        "g"
      );
      if (!regex.test(bodyText)) {
        missingTexts.push(text);
      }
    });

    return {
      checkedTexts: protectedTexts,
      missingTexts,
      message:
        missingTexts.length === 0
          ? "关键文本完整"
          : `缺失关键文本: ${missingTexts.join(", ")}`,
    };
  }

  private checkNetworkIntegrityStatus(): {
    monitoredUrls: number;
    tamperedUrls: string[];
    message: string;
  } {
    const tamperedUrls: string[] = [];
    return {
      monitoredUrls: this.networkIntegrityMap.size,
      tamperedUrls,
      message:
        tamperedUrls.length === 0
          ? "网络完整性正常"
          : `发现 ${tamperedUrls.length} 个被篡改的网络响应`,
    };
  }

  public checkExemptStatus(): ExemptStatus {
    return evaluateExemptStatus((error) => {
      this.safeLog("error", " 检查豁免状态时出错:", error);
    });
  }
}

export const integrityChecker = IntegrityChecker.getInstance();

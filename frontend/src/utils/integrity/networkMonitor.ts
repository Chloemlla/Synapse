import type { SafeLogger } from "./types";

export interface NetworkMonitorCallbacks {
  isStrictMode: () => boolean;
  isDebugMode: () => boolean;
  safeLog: SafeLogger;
  analyzeResponse: (response: Response, url: string) => void;
  analyzeXHRResponse: (xhr: XMLHttpRequest) => void;
}

export class NetworkMonitor {
  private originalFetch:
    | ((input: RequestInfo | URL, init?: RequestInit) => Promise<Response>)
    | null = null;
  private originalXHROpen: XMLHttpRequest["open"] | null = null;
  private originalXHRSend: XMLHttpRequest["send"] | null = null;

  public install(callbacks: NetworkMonitorCallbacks): void {
    if (this.originalFetch) return;

    this.originalFetch = window.fetch.bind(window);
    const originalFetch = this.originalFetch;
    window.fetch = async (...args) => {
      const response = await originalFetch(...args);

      // G9-07：仅在严格模式下克隆响应做完整性分析，避免对所有响应无条件 clone()
      // 造成大响应（导出/图片）内存翻倍；克隆失败不影响原响应。
      if (callbacks.isStrictMode()) {
        try {
          const clonedResponse = response.clone();
          callbacks.analyzeResponse(clonedResponse, args[0] as string);
        } catch (e) {
          if (callbacks.isDebugMode()) {
            callbacks.safeLog("warn", "响应克隆失败，跳过网络完整性分析", e);
          }
        }
      }

      return response;
    };

    this.originalXHROpen = XMLHttpRequest.prototype.open;
    this.originalXHRSend = XMLHttpRequest.prototype.send;
    const originalXHROpen = this.originalXHROpen;
    const originalXHRSend = this.originalXHRSend;

    XMLHttpRequest.prototype.open = function (
      method: string,
      url: string,
      async?: boolean,
      username?: string,
      password?: string
    ) {
      this._integrityUrl = url;
      return originalXHROpen.call(
        this,
        method,
        url,
        async ?? true,
        username,
        password
      );
    };

    XMLHttpRequest.prototype.send = function (
      ...args: Parameters<XMLHttpRequest["send"]>
    ) {
      const xhr = this;
      const originalOnReadyStateChange = xhr.onreadystatechange;

      xhr.onreadystatechange = function () {
        if (xhr.readyState === 4) {
          callbacks.analyzeXHRResponse(xhr);
        }
        if (originalOnReadyStateChange) {
          originalOnReadyStateChange.call(xhr, new Event("readystatechange"));
        }
      };

      return originalXHRSend.call(this, ...args);
    };
  }

  /**
   * G9-07：撤销网络请求拦截，恢复原始 fetch / XHR，避免补丁永久生效。
   */
  public uninstall(): void {
    if (this.originalFetch) {
      window.fetch = this.originalFetch;
      this.originalFetch = null;
    }
    if (this.originalXHROpen) {
      XMLHttpRequest.prototype.open = this.originalXHROpen;
      this.originalXHROpen = null;
    }
    if (this.originalXHRSend) {
      XMLHttpRequest.prototype.send = this.originalXHRSend;
      this.originalXHRSend = null;
    }
  }
}

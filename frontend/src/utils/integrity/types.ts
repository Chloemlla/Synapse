export interface IntegrityData {
  content: string;
  hash: string;
  timestamp: number;
  checksum: string;
  signature: string;
}

export interface TamperEvent {
  // 基础信息
  elementId?: string;
  timestamp: string;
  url: string;

  // 篡改类型和检测方法
  eventType?: string;
  tamperType?: "dom" | "network" | "proxy" | "injection";
  detectionMethod?: string;

  // 内容相关
  originalContent?: string;
  tamperContent?: string;
  filePath?: string;
  checksum?: string;

  // 统计信息
  attempts?: number;

  // 额外信息
  additionalInfo?: Record<string, unknown>;
}

export interface NetworkIntegrityData {
  originalResponse: string;
  hash: string;
  timestamp: number;
  url: string;
}

export interface ProxyTamperingChanges {
  hasProxyTampering: boolean;
  replacedTexts: string[];
  addedContent: string[];
  removedContent: string[];
  confidence: number;
}

export interface IntegrityDebugInfo {
  isInitialized: boolean;
  isInRecoveryMode: boolean;
  proxyDetectionEnabled: boolean;
  falsePositiveCount: number;
  baselineChecksum: string;
  originalContentLength: number;
  currentContentLength: number;
  integrityMapSize: number;
  networkIntegrityMapSize: number;
}

export interface IntegrityErrorStatus {
  errorCount: number;
  maxErrors: number;
  lastErrorTime: number;
  errorCooldown: number;
  isErrorLimited: boolean;
}

export interface ExemptStatus {
  isExempt: boolean;
  isTrustedUrl: boolean;
  exemptReasons: string[];
}

export type IntegrityCheckResult = Record<string, unknown>;

export type SafeLogger = (
  level: "log" | "warn" | "error",
  message: string,
  data?: unknown
) => void;

// 扩展XMLHttpRequest类型
declare global {
  interface XMLHttpRequest {
    _integrityUrl?: string;
  }
}

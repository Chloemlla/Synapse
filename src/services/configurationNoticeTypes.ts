import type { MissingConfigurationIssue } from "./configurationNoticeIssues";

export interface PendingConfigurationNotice {
  title: string;
  message: string;
  issueIds: string[];
  issues: MissingConfigurationIssue[];
  fingerprint: string;
  deliveryClaimId: string;
}

export interface ConfigurationNoticeDeliveryHandlers {
  claim: () => Promise<PendingConfigurationNotice | null>;
  complete: (fingerprint: string, deliveryClaimId: string) => Promise<void>;
  release: (fingerprint: string, deliveryClaimId: string) => Promise<void>;
}

let deliveryHandlers: ConfigurationNoticeDeliveryHandlers | null = null;

/**
 * 由 configurationNoticeService 在模块加载时注册，避免 wsService 与其形成静态循环依赖。
 */
export function registerConfigurationNoticeDeliveryHandlers(
  handlers: ConfigurationNoticeDeliveryHandlers,
): void {
  deliveryHandlers = handlers;
}

export function getConfigurationNoticeDeliveryHandlers(): ConfigurationNoticeDeliveryHandlers | null {
  return deliveryHandlers;
}

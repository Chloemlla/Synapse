import React, { Suspense } from 'react';

import { SimpleLoadingSpinner } from '@/components/shared/LoadingSpinner';
import { studioEyebrowClassName, studioPanelClassName } from '@/components/studioTheme';

const LOADING_CARD_CLASS =
  `${studioPanelClassName} w-full text-center`;
const LOADING_BADGE_CLASS =
  'mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-500';
const LOADING_EYEBROW_CLASS =
  `${studioEyebrowClassName} mt-5`;

export const AdminModuleLoadingShell: React.FC<{ label?: string }> = ({
  label = '正在加载管理模块内容...',
}) => (
  <div
    role='status'
    aria-live='polite'
    aria-busy='true'
    className='mx-auto flex min-h-[46vh] max-w-3xl items-center justify-center px-4 py-10'
  >
    <div className={LOADING_CARD_CLASS}>
      <div className={LOADING_BADGE_CLASS}>
        <SimpleLoadingSpinner size={0.75} />
      </div>
      <div className={LOADING_EYEBROW_CLASS}>Synapse Route</div>
      <p className='mt-3 text-sm leading-7 text-slate-600'>{label}</p>
    </div>
  </div>
);

/**
 * Lazy-loaded admin module components, keyed by the `/admin/<module>` segment.
 * Mirrors the previous AdminDashboard tab map so deep links and the drill-in
 * sidebar can resolve modules without re-importing each page.
 */
export const ADMIN_MODULE_LOADERS = {
  users: () => import('@/components/user-management/UserManagement'),
  'registration-invites': () => import('@/components/admin/RegistrationInviteManager'),
  librechat: () => import('@/components/libre-chat/LibreChatAdminPage'),
  ecoenchants: () => import('@/components/integrations/EcoEnchantsAdminPage'),
  'ecoenchants-ops': () => import('@/components/integrations/EcoEnchantsOpsPanel'),
  announcement: () => import('@/components/admin/AnnouncementManager'),
  'markdown-articles': () => import('@/components/markdown/MarkdownArticleManager'),
  env: () => import('@/components/env-manager/EnvManager'),
  'mail-system': () => import('@/components/email-sender/MailSystemConfigManager'),
  lottery: () => import('@/components/lottery/LotteryAdmin'),
  'coin-flip': () => import('@/components/admin/CoinFlipAdmin'),
  outemail: () => import('@/components/email-sender/OutEmail'),
  shortlink: () => import('@/components/shortlink/ShortLinkManager'),
  shorturlmigration: () => import('@/components/shortlink/ShortUrlMigrationManager'),
  command: () => import('@/components/CommandManager/CommandManager'),
  humancheck: () => import('@/components/captcha/SmartHumanCheckTraces'),
  'captcha-providers': () => import('@/components/admin/CaptchaProviderAdmin'),
  logshare: () => import('@/components/log-share/LogShare'),
  'media-tool': () => import('@/components/admin/MediaToolAdmin'),
  fbiwanted: () => import('@/components/integrations/FBIWantedManager'),
  webhookevents: () => import('@/components/webhook-events/WebhookEventsManager'),
  'data-collection': () => import('@/components/admin/DataCollectionManager'),
  integrations: () => import('@/components/admin/IntegrationsHealthPanel'),
  'github-billing-cache': () => import('@/components/github-billing/GitHubBillingCacheManager'),
  'ip-ban': () => import('@/components/ip-ban/IPBanManager'),
  fingerprint: () => import('@/components/captcha/FingerprintManager'),
  broadcast: () => import('@/components/admin/BroadcastManager'),
  oauth: () => import('@/components/oauth/OAuthClientManager'),
  apikeys: () => import('@/components/api-keys/ApiKeyManager'),
  'apikey-billing': () =>
    import('@/components/api-keys/ApiKeyManager').then((m) => ({
      default: function ApiKeyBilling() {
        return <m.default initialView='billing' />;
      },
    })),
  'audit-hub': () => import('@/components/admin/AuditHubPage'),
  'audit-log': () => import('@/components/admin/AuditLogViewer'),
  'crash-reports': () => import('@/components/admin/CrashReportManager'),
  // 客户端遥测与问题追踪码复盘（页面 /admin/client-errors）。
  'client-errors': () => import('@/components/admin/ClientTelemetryManager'),
  'qq-guard': () => import('@/components/admin/QqGuardManager'),
  geogebra: () => import('@/components/admin/GeoGebraAdminPanel'),
  pixel: () => import('@/components/admin/PixelAdminPanel'),
  'translation-audit': () => import('@/components/admin/TranslationAuditViewer'),
  'email-traceability': () => import('@/components/email-sender/EmailTraceability'),
  'tts-history': () => import('@/components/tts/TtsGenerationManager'),
  system: () => import('@/components/admin/SystemManager'),
  // 普通管理员页面授权：仅超管（navConfig requiredRole=superadmin，路由侧 adminScope.ts 硬校角色）。
  // 故意不进 src/config/adminPages.ts 的可授权清单，避免它自己被授给普通管理员。
  'admin-scope': () => import('@/components/admin/AdminScopeManager'),
  // 页面可见性与上下线（全站页面：普通用户 / 普通管理员）——仅超管。
  'page-access': () => import('@/components/admin/PageAccessManager'),
  'debug-console': () => import('@/components/admin/DebugConsole'),
  'bilibili-sync': () => import('@/components/bilibili/BilibiliSyncAdmin'),
  'bilibili-data': () => import('@/components/bilibili/BilibiliDataAdmin'),
  'ip-risk-logs': () => import('@/components/admin/IpRiskLogPanel'),
  // 账户风险与自动化信号（RC-14/15/20/26/38/56/57 + RC-07 处置记录）：只读，处置在用户管理页。
  'account-risk': () => import('@/components/admin/AccountRiskPanel'),
  // 限流 / 配额 / 资源闸门（RC-27/28/29/30/37/39）：只读，阈值仍在 env 与运行时配置。
  'rate-limits': () => import('@/components/admin/RateLimitsPanel'),
  // 工单管理（分诊工作台 + 质量与 SLA + 客服工作量）：读 admin + 页面授权，写仍由服务端收口到超管。
  tickets: () => import('@/components/admin/TicketAdminPanel'),
  // 支持中心（工单）：管理员入口，与用户侧 /support 同一个组件，只是挂在 /admin 下。
  support: () => import('@/components/ticket/TicketSystem'),
  // 文档转换运维（跨用户任务/目录/清理）：只回元数据，清理需安全会话。
  'doc-tool': () => import('@/components/admin/DocToolAdminPanel'),
  'mobile-token-lineage': () => import('@/components/admin/MobileTokenLineagePanel'),
  'policy-consents': () => import('@/components/admin/PolicyConsentPanel'),
  // 法律保留与取证（RC-22/35/58）：页面可见性走页面授权，写操作在路由层再叠 superadmin。
  'legal-holds': () => import('@/components/admin/LegalHoldManager'),
} as const;

export type AdminModuleKey = keyof typeof ADMIN_MODULE_LOADERS;

export const ADMIN_MODULE_KEYS = Object.keys(
  ADMIN_MODULE_LOADERS,
) as AdminModuleKey[];

export function isAdminModuleKey(value: string): value is AdminModuleKey {
  return value in ADMIN_MODULE_LOADERS;
}

/** Lazy React components pre-bound for each module key. */
export const AdminModuleComponents: Record<
  AdminModuleKey,
  React.LazyExoticComponent<React.ComponentType<any>>
> = Object.fromEntries(
  ADMIN_MODULE_KEYS.map((key) => [
    key,
    React.lazy(ADMIN_MODULE_LOADERS[key] as () => Promise<{ default: React.ComponentType<any> }>),
  ]),
) as Record<AdminModuleKey, React.LazyExoticComponent<React.ComponentType<any>>>;

export function wrapAdminModule(
  Component: React.LazyExoticComponent<React.ComponentType<any>>,
  label?: string,
) {
  return (
    <Suspense fallback={<AdminModuleLoadingShell label={label} />}>
      <Component />
    </Suspense>
  );
}

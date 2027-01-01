import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * P3（认证/验证）、P7（商店/工具）、P10（票据/杂项，排除 ticket/**）收尾闸门。
 *
 * 对应清单：docs/audit/audit-2026-10-16-frontend-design-language.md
 * 这些用例只做**源码静态断言**，与 `scripts/governance/check-frontend-design-language.js`
 * 的规则保持一致，但把范围钉死到本批文件：
 *   - FD-011/012/013/015/026～028/031/049：禁用色、任意颜色值、语义色漂移、非 2xl 圆角
 *   - FD-035：页面外壳复用 studio token（而不是手写同款 Tailwind 串）
 *   - FD-044/050/070：弹窗走 StudioModal（层级压过 MobileNav、Esc/focus trap）
 *   - FD-056～062：四态原语来自 studioFeedback
 *   - FD-063：framer-motion 文件接 reduced-motion（MotionConfig / useReducedMotion）
 *
 * 只读源码，不依赖构建产物，不引入业务 mock。
 */

const source = (...segments: string[]) =>
  fs.readFileSync(path.join(__dirname, '..', ...segments), 'utf8');

// 本批允许编辑的组件（与审计批次表 P3 + P7 + P10 对齐；P10 排除 ticket 相关文件）。
const BATCH_FILES = [
  // P3 auth/验证
  'auth/LoginPage.tsx',
  'auth/RegisterPage.tsx',
  'auth/ForgotPasswordPage.tsx',
  'auth/ResetPasswordPage.tsx',
  'auth/ResetPasswordLinkPage.tsx',
  'auth/MobileLoginPanel.tsx',
  'auth/EmailVerifyPage.tsx',
  'auth/GoogleAuthButton.tsx',
  'auth/LinuxDoAuthButton.tsx',
  'auth/LinuxDoAuthCallbackPage.tsx',
  'auth/TOTPManager.tsx',
  'auth/TOTPSetup.tsx',
  'auth/TOTPVerification.tsx',
  'auth/PasskeySetup.tsx',
  'auth/PasskeyVerifyModal.tsx',
  'auth/BackupCodesModal.tsx',
  'auth/VerificationMethodSelector.tsx',
  'auth/VerifyCodeInput.tsx',
  'auth/EstablishSecuritySession.tsx',
  'auth/StepUpGate.tsx',
  'captcha/FirstVisitVerification.tsx',
  'captcha/SmartHumanCheck.tsx',
  'captcha/SmartHumanCheckTraces.tsx',
  'captcha/SmartHumanCheckTestPage.tsx',
  'captcha/TurnstileWidget.tsx',
  'captcha/HCaptchaWidget.tsx',
  'captcha/CapWidget.tsx',
  'captcha/ManagedCaptcha.tsx',
  'captcha/CaptchaVerificationPage.tsx',
  'captcha/CaptchaVerificationExample.tsx',
  'captcha/CloudflareChallengePage.tsx',
  'policy/FeatureConsentGate.tsx',
  'captcha/FingerprintManager.tsx',
  'captcha/FingerprintRequestModal.tsx',
  // P7 商店/工具
  'store/ResourceStoreManager.tsx',
  'store/ResourceStoreDetail.tsx',
  'cdk-store/CDKStoreManager.tsx',
  'CommandManager/CommandManager.tsx',
  'api-keys/ApiKeyManager.tsx',
  'tools/AntiCounterfeitPage.tsx',
  'markdown/ApiDocs.tsx',
  'tools/AgeCalculatorPage.tsx',
  'case-converter/CaseConverter.tsx',
  'tools/WordCountPageSimple.tsx',
  'CommandManager/ResourceAnalysisPanel.tsx',
  'CommandManager/ResourceTrendChart.tsx',
  // P10 票据/杂项（排除 TicketSystem.tsx 与 components/ticket/**）
  'admin/DataCollectionManager.tsx',
  'integrations/EcoEnchantsAdminPage.tsx',
  'integrations/EcoEnchantsOpsPanel.tsx',
  'github-billing/GitHubBillingDashboard.tsx',
  'github-billing/GitHubBillingCacheManager.tsx',
  'ip-ban/IPBanManager.tsx',
  'lottery/LotteryAdmin.tsx',
  'lottery/LotteryPage.tsx',
  'admin/BroadcastManager.tsx',
  'admin/BroadcastModal.tsx',
  'admin/BroadcastModalView.tsx',
  'admin/AnnouncementManager.tsx',
  'admin/AnnouncementModal.tsx',
  'oauth/OAuthClientManager.tsx',
  'oauth/OAuthAuthorizePage.tsx',
  'oauth/OAuthOidcEndpointPanel.tsx',
  'tools/ProductDetails.tsx',
  'tools/ProductQueryForm.tsx',
  'modals/PromptModal.tsx',
  'modals/AlertModal.tsx',
  'modals/ConfirmModal.tsx',
  'modals/DebugInfoModal.tsx',
  'modals/ModalPortal.tsx',
  'admin/RegistrationInviteManager.tsx',
  'integrations/NexAISecurityDashboard.tsx',
  'admin/SystemManager.tsx',
  'tools/WsConnector.tsx',
  'tools/LegacyApiChoicePage.tsx',
  'integrations/CampusEmergencyPage.tsx',
  'auth/PenaltyAppealActions.tsx',
  'auth/PenaltyAppealHost.tsx',
  'auth/ProviderBindPage.tsx',
  'ip-ban/BanListPanel.tsx',
  'confirm/ConfirmDialogProvider.tsx',
] as const;

const RULES: Array<{ id: string; re: RegExp }> = [
  {
    id: 'FD-011/012/013 禁用色族',
    re: /\b(?:bg|text|border|from|to|via|ring|shadow|fill|stroke|divide|placeholder|outline|accent|caret|decoration)-(?:indigo|purple|fuchsia|pink)(?:-\d{2,3})?(?:\/\d+)?\b/,
  },
  {
    id: 'FD-021/026/027/028 任意颜色值',
    re: /\b(?:bg|text|border|from|to|via|ring|shadow|fill|stroke|outline|divide|placeholder|caret|decoration)-\[(?:#|rgb|hsl|oklch|color-mix)[^\]]*\]/,
  },
  {
    id: 'FD-031～034 语义色/中性色漂移',
    re: /\b(?:bg|text|border|from|to|via|ring|divide|placeholder|shadow|outline|fill|stroke)-(?:red|green|yellow|gray|zinc|neutral|stone)-\d{2,3}\b/,
  },
  {
    id: 'FD-049 非 2xl 圆角',
    re: /\brounded-(?:sm|md|lg|xl)\b/,
  },
  {
    id: '高饱和渐变',
    re: /\bbg-gradient-to-[a-z]+\b/,
  },
  {
    id: '第二套品牌色字面量',
    re: /#(?:6366f1|818cf8|4f46e5|8b5cf6|a855f7|007AFF|0A84FF|2563eb|3b82f6|1d4ed8)\b/i,
  },
];

describe('P3/P7/P10 设计语言静态闸门', () => {
  it.each(RULES)('$id：本批文件零命中', ({ re }) => {
    const offenders = BATCH_FILES.filter((file) => re.test(source('components', file)));
    expect(offenders).toEqual([]);
  });

  it('页面外壳复用 studio token 与四态原语', () => {
    const resourceStore = source('components', 'store/ResourceStoreManager.tsx');
    expect(resourceStore).toContain('studioPageClassName');
    expect(resourceStore).toContain('studioHeroCardClassName');
    expect(resourceStore).toContain('StudioErrorState');

    const apiKey = source('components', 'api-keys/ApiKeyManager.tsx');
    expect(apiKey).toContain('StudioLoadingState');
    expect(apiKey).toContain('StudioErrorState');
    expect(apiKey).toContain('StudioEmptyState');

    const totpManager = source('components', 'auth/TOTPManager.tsx');
    expect(totpManager).toContain('StudioLoadingState');
    expect(totpManager).toContain('StudioErrorState');

    expect(source('components', 'admin/DataCollectionManager.tsx')).toContain('StudioPager');
    expect(source('components', 'captcha/SmartHumanCheck.tsx')).toContain('StudioErrorNote');
  });

  it('弹窗统一走 StudioModal（层级盖过 MobileNav，内置 Esc/focus trap）', () => {
    for (const file of [
      'lottery/LotteryPage.tsx',
      'modals/PromptModal.tsx',
      'modals/AlertModal.tsx',
      'modals/ConfirmModal.tsx',
      'modals/DebugInfoModal.tsx',
      'auth/PasskeyVerifyModal.tsx',
      'auth/BackupCodesModal.tsx',
      'captcha/FingerprintRequestModal.tsx',
      'auth/PenaltyAppealHost.tsx',
      'auth/PenaltyAppealActions.tsx',
    ]) {
      expect(source('components', file), file).toContain('StudioModal');
    }
  });

  it('P10 数据收集弹窗层级不再低于 MobileNav（z-[10050]）', () => {
    const collection = source('components', 'admin/DataCollectionManager.tsx');
    expect(collection).not.toMatch(/z-\[9999\]/);
    expect(collection).toContain('z-[10050]');

    const ipBan = source('components', 'ip-ban/IPBanManager.tsx');
    expect(ipBan).not.toMatch(/z-\[9999\]/);
    expect(ipBan).toContain('z-[10050]');
  });

  it('framer-motion 页面接 reduced-motion', () => {
    for (const file of [
      'store/ResourceStoreManager.tsx',
      'store/ResourceStoreDetail.tsx',
      'cdk-store/CDKStoreManager.tsx',
      'CommandManager/CommandManager.tsx',
      'api-keys/ApiKeyManager.tsx',
      'tools/AntiCounterfeitPage.tsx',
      'tools/AgeCalculatorPage.tsx',
      'case-converter/CaseConverter.tsx',
      'tools/WordCountPageSimple.tsx',
      'github-billing/GitHubBillingDashboard.tsx',
    ]) {
      const fileSource = source('components', file);
      expect(
        fileSource.includes('MotionConfig') || fileSource.includes('useReducedMotion'),
        file,
      ).toBe(true);
    }
  });

  it('大文件按钮显式声明 type（FD-064）', () => {
    for (const file of [
      'store/ResourceStoreManager.tsx',
      'cdk-store/CDKStoreManager.tsx',
      'CommandManager/CommandManager.tsx',
      'api-keys/ApiKeyManager.tsx',
      'admin/DataCollectionManager.tsx',
      'lottery/LotteryAdmin.tsx',
      'ip-ban/IPBanManager.tsx',
      'github-billing/GitHubBillingDashboard.tsx',
      'case-converter/CaseConverter.tsx',
      'auth/TOTPVerification.tsx',
      'auth/VerificationMethodSelector.tsx',
    ]) {
      const fileSource = source('components', file);
      // 只检查单行可直接判定的标签；多行标签由 TypeScript/JSX 解析兜底。
      expect(fileSource, file).not.toMatch(/<button(?![^>\n]*\btype=)[^>\n]*>/);
      expect(fileSource, file).not.toMatch(/<motion\.button(?![^>\n]*\btype=)[^>\n]*>/);
      expect(fileSource, file).not.toMatch(/<m\.button(?![^>\n]*\btype=)[^>\n]*>/);
    }
  });
});

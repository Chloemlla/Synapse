import React, { useState, useEffect, Suspense, useRef } from 'react';
import { LazyMotion, domAnimation, m, AnimatePresence, useReducedMotion } from 'framer-motion';
import { useAuth } from './hooks/useAuth';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation, Link } from 'react-router-dom';
import { TOTPStatus } from './types/auth';
import { NotificationProvider } from './components/shared/Notification';
import { ConfirmDialogProvider } from './components/confirm/ConfirmDialogProvider';
import { BroadcastModalProvider } from './components/admin/BroadcastModal';
import WsConnector from './components/tools/WsConnector';
import { ClientOriginProbe } from './components/captcha/ClientOriginProbe';
import getApiBaseUrl from './api';
import { useFirstVisitDetection } from './hooks/useFirstVisitDetection';
import { useConfigurationNoticeTrigger } from './hooks/useConfigurationNoticeTrigger';
import { FirstVisitVerification, FirstVisitVerificationPage } from './components/captcha/FirstVisitVerification';
import { useFingerprintRequest } from './hooks/useFingerprintRequest';
import FingerprintRequestModal from './components/captcha/FingerprintRequestModal';
import { setFirstVisitVerificationEnabled } from './utils/firstVisitVerificationConfig';
import { onIpVerificationRequired } from './utils/ipVerification';
import StepUpGate from './components/auth/StepUpGate';
import { recordRecentFeature } from './utils/recentFeature';
import { reportFingerprintOnce } from './utils/fingerprint';
import { fetchWithTimeout } from './utils/fetchWithTimeout';
import ArticleCommandPalette from './components/markdown/ArticleCommandPalette';
import { useBrand, applyServerBrand } from './utils/brand';
import { cn } from './utils/cn';
import { studioModalOverlayClassName, studioPrimaryButtonClassName } from './components/studioTheme';
import {
  ANNOUNCEMENT_SUPPRESSED_ROUTES,
  AUTH_FLOW_PATHS,
  NAV_SPRING,
  PAGE_TRANSITION,
  TOTP_SPRING,
  routeConfig,
} from './app/routeConfig';
import { BackgroundParticles, WatermarkOverlay, ErrorBoundary } from './app/AppOverlays';
import {
  RouteLoadingShell,
  AppLoadingScreen,
  NavSlotLoadingBadge,
  FooterLoadingShell,
  NotFoundPage,
  AnimatedRoute,
  ProtectedRoute,
  AdminRoute,
} from './app/AppShells';
import { useAnnouncementModal } from './app/useAnnouncementModal';
import { useClarityAnalytics } from './app/useClarityAnalytics';

// Desktop sidebar shell is heavy (Base UI + Hugeicons); keep it out of the entry budget.
const DesktopShell = React.lazy(() => import('./layout/DesktopShell'));

// 懒加载组件
const WelcomePage = React.lazy(() => import('./components/auth/WelcomePage').then(module => ({ default: module.WelcomePage })));
const LoginPage = React.lazy(() => import('./components/auth/LoginPage').then(module => ({ default: module.LoginPage })));
const RegisterPage = React.lazy(() => import('./components/auth/RegisterPage').then(module => ({ default: module.RegisterPage })));
const LinuxDoAuthCallbackPage = React.lazy(() => import('./components/auth/LinuxDoAuthCallbackPage').then(module => ({ default: module.LinuxDoAuthCallbackPage })));
const ProviderBindPage = React.lazy(() => import('./components/auth/ProviderBindPage'));
const OAuthAuthorizePage = React.lazy(() => import('./components/oauth/OAuthAuthorizePage'));
const DeepLXTranslatorPage = React.lazy(() => import('./components/translate/DeepLXTranslatorPage').then(module => ({ default: module.DeepLXTranslatorPage })));
const ForgotPasswordPage = React.lazy(() => import('./components/auth/ForgotPasswordPage').then(module => ({ default: module.ForgotPasswordPage })));
const EmailVerifyPage = React.lazy(() => import('./components/auth/EmailVerifyPage').then(module => ({ default: module.EmailVerifyPage })));
const ResetPasswordLinkPage = React.lazy(() => import('./components/auth/ResetPasswordLinkPage').then(module => ({ default: module.ResetPasswordLinkPage })));
const CapStepupLinkPage = React.lazy(() => import('./components/auth/CapStepupLinkPage'));
const TtsPage = React.lazy(() => import('./components/tts/TtsPage').then(module => ({ default: module.TtsPage })));
const HomeHub = React.lazy(() => import('./components/shared/HomeHub').then(module => ({ default: module.HomeHub })));
const LegacyApiChoicePage = React.lazy(() => import('./components/tools/LegacyApiChoicePage'));
const PolicyPage = React.lazy(() => import('./components/policy/PolicyPage'));
const Footer = React.lazy(() => import('./components/shared/Footer'));
const UserManagement = React.lazy(() => import('./components/user-management/UserManagement'));
const MobileNav = React.lazy(() => import('./components/shared/MobileNav'));
const ApiDocs = React.lazy(() => import('./components/markdown/ApiDocs'));
const LogShare = React.lazy(() => import('./components/log-share/LogShare'));
const CaseConverter = React.lazy(() => import('./components/case-converter/CaseConverter').then(module => ({ default: module.CaseConverter })));
const EmailSender = React.lazy(() => import('./components/email-sender/EmailSender'));
const UserProfile = React.lazy(() => import('./components/user-profile/UserProfile'));
const AdminDashboard = React.lazy(() => import('./components/admin/AdminDashboard'));
const AdminModulePage = React.lazy(() =>
  import('./components/admin/AdminHub').then((m) => ({ default: m.AdminModulePage })),
);
const AdminGuard = React.lazy(() => import('./components/admin/AdminGuard'));
// 站点页面深链守卫：受管页面被下线/未授权时，直接粘 URL 也进不去。
const SitePageGuard = React.lazy(() => import('./components/shared/SitePageGuard'));
const SuperAdminGuard = React.lazy(() => import('./components/admin/SuperAdminGuard'));
const OutEmail = React.lazy(() => import('./components/email-sender/OutEmail'));
const LotteryPage = React.lazy(() => import('./components/lottery/LotteryPage'));
const LotteryAdmin = React.lazy(() => import('./components/lottery/LotteryAdmin'));
const ImageUploadPage = React.lazy(() => import('./components/image-upload/ImageUploadPage'));
const TigerAdventure = React.lazy(() => import('./components/demos/TigerAdventure'));
const CoinFlip = React.lazy(() => import('./components/tools/CoinFlip'));
const MarkdownExportPage = React.lazy(() => import('./components/MarkdownExportPage/MarkdownExportPage'));
const DocConvertPage = React.lazy(() => import('./components/docTool/DocConvertPage'));
const MarkdownArticlePage = React.lazy(() => import('./components/markdown/MarkdownArticlePage'));
const TOTPManager = React.lazy(() => import('./components/auth/TOTPManager'));
const AnnouncementModal = React.lazy(() => import('./components/admin/AnnouncementModal'));
const PenaltyAppealHost = React.lazy(() => import('./components/auth/PenaltyAppealHost'));

// 字数统计页面懒加载
const WordCountPageSimple = React.lazy(() => import('./components/tools/WordCountPageSimple'));

// 年龄计算器页面懒加载
const AgeCalculatorPage = React.lazy(() => import('./components/tools/AgeCalculatorPage'));

// 「天时」中国时间文化测评（免登录）
const TianshiPage = React.lazy(() => import('./components/tianshi/TianshiPage'));

// v-t 图六个比例（匀变速直线运动）交互演示
const VtRatioExplorer = React.lazy(() => import('./components/VtRatioExplorer/VtRatioExplorer'));

// 资源商店相关组件懒加载
const AdminStoreDashboard = React.lazy(() => import('./components/admin/AdminStoreDashboard'));
const ResourceStoreDetail = React.lazy(() => import('./components/store/ResourceStoreDetail'));
const ResourceStoreList = React.lazy(() => import('./components/store/ResourceStoreList'));
const ResourceStoreManager = React.lazy(() => import('./components/store/ResourceStoreManager'));
const CDKStoreManager = React.lazy(() => import('./components/cdk-store/CDKStoreManager'));

// FBI通缉犯相关组件懒加载
const FBIWantedPublic = React.lazy(() => import('./components/integrations/FBIWantedPublic'));
// 模组列表页懒加载（G9-23：与其它路由页面对齐，避免进入主 bundle）
const ModListPage = React.lazy(() => import('./components/integrations/ModListPage'));
// LibreChat 页面懒加载
const LibreChatPage = React.lazy(() => import('./components/libre-chat/LibreChatPage'));

// SmartHumanCheckTestPage 懒加载
const SmartHumanCheckTestPage = React.lazy(() => import('./components/captcha/SmartHumanCheckTestPage'));

// 校园紧急情况页面懒加载
const CampusEmergencyPage = React.lazy(() => import('./components/integrations/CampusEmergencyPage'));

// 安踏防伪查询页面懒加载
const AntiCounterfeitPage = React.lazy(() => import('./components/tools/AntiCounterfeitPage'));

// GitHub Billing Dashboard 懒加载
const GitHubBillingDashboard = React.lazy(() => import('./components/github-billing/GitHubBillingDashboard'));

// 公共短链创建页面懒加载
const PublicShortLinkCreator = React.lazy(() => import('./components/shortlink/PublicShortLinkCreator'));
const SpeechToTextPage = React.lazy(() => import('./components/speech-to-text/SpeechToTextPage').then((module) => ({ default: module.SpeechToTextPage })));
const GeoGebraPage = React.lazy(() => import('./components/geogebra/GeoGebraPage'));
const GeoGebraSharePage = React.lazy(() => import('./components/geogebra/GeoGebraSharePage'));
const GeoGebraEmbedShell = React.lazy(() => import('./components/geogebra/GeoGebraEmbedShell'));
const PixelWorkbenchPage = React.lazy(() => import('./components/pixel/PixelWorkbenchPage'));
// 跨设备 B 站登录态同步（云端加密凭据 + 浏览器扩展分发）。
const BilibiliSyncPage = React.lazy(() => import('./components/bilibili/BilibiliSyncPage'));

// 人机验证页面懒加载（验证方式由后端 captcha-providers 选择）
const CaptchaVerificationPage = React.lazy(() => import('./components/captcha/CaptchaVerificationPage'));

// 通知测试页面懒加载
const NotificationTestPage = React.lazy(() => import('./components/demos/NotificationTestPage'));
const CloudflareChallengePage = React.lazy(() => import('./components/captcha/CloudflareChallengePage'));

// 篡改检测演示页面懒加载
const TamperDetectionDemo = React.lazy(() => import('./components/demos/TamperDetectionDemo'));

// UI展示页面懒加载
const DemoHub = React.lazy(() => import('./components/demos/DemoHub'));
const XiaohongshuDemo = React.lazy(() => import('./components/demos/XiaohongshuDemo'));
const MeditationAppDemo = React.lazy(() => import('./components/demos/MeditationAppDemo'));
const MusicPlayerDemo = React.lazy(() => import('./components/demos/MusicPlayerDemo'));
const FinanceAppDemo = React.lazy(() => import('./components/demos/FinanceAppDemo'));

// NexAI 安全监控中心懒加载
const NexAISecurityDashboard = React.lazy(() => import('./components/integrations/NexAISecurityDashboard'));

// Artifact 分享页面懒加载
const ArtifactSharePage = React.lazy(() => import('./components/markdown/ArtifactSharePage'));
const TicketSystem = React.lazy(() => import('./components/ticket/TicketSystem'));

// SmartHumanCheckTestPage 已抽取到 components/SmartHumanCheckTestPage.tsx

/**
 * 仅当 active 持续 ≥ delayMs 才返回 true。
 * 用于消除"加载态闪一下"的视觉抖动——鉴权/配置常常在 50–200ms 内就返回，
 * 在此之前直接渲染空 shell 比闪一帧加载页更不打断。
 */
const useDelayedFlag = (active: boolean, delayMs: number) => {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!active) {
      setShown(false);
      return;
    }
    const timer = window.setTimeout(() => setShown(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [active, delayMs]);
  return shown;
};

const App: React.FC = () => {
  const { user, loading, logout } = useAuth();
  const brand = useBrand();
  useConfigurationNoticeTrigger();
  const location = useLocation();
  const [isInitialized, setIsInitialized] = useState(false);
  const [showTOTPManager, setShowTOTPManager] = useState(false);
  const [totpStatus, setTotpStatus] = useState<TOTPStatus | null>(null);
  const [showWatermark, setShowWatermark] = useState(false);
  const prefersReducedMotion = useReducedMotion();

  // 前端 FirstVisitVerification 配置状态
  const [enableFirstVisitVerification, setEnableFirstVisitVerification] = useState(true); // 默认启用
  const [configLoaded, setConfigLoaded] = useState(false);

  // 首次访问检测
  const {
    isFirstVisit,
    isVerified,
    isLoading: isFirstVisitLoading,
    error: firstVisitError,
    fingerprint,
    isIpBanned,
    banReason,
    banExpiresAt,
    clientIP,
    traceId: firstVisitTraceId,
    markAsVerified,
  } = useFirstVisitDetection(configLoaded && enableFirstVisitVerification);

  // 指纹请求检测
  const {
    shouldShowRequest,
    markFingerprintRequestCompleted,
    handleDismiss,
    recordDismissOnce,
    requestStatus
  } = useFingerprintRequest();

  const navRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const totpDialogRef = useRef<HTMLDivElement>(null);
  const totpCloseButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusedElementRef = useRef<HTMLElement | null>(null);
  const pageTransition = React.useMemo(() => (prefersReducedMotion ? { duration: 0 } : PAGE_TRANSITION), [prefersReducedMotion]);
  const navTransition = React.useMemo(() => (prefersReducedMotion ? { duration: 0 } : NAV_SPRING), [prefersReducedMotion]);
  const overlayTransition = React.useMemo(() => (prefersReducedMotion ? { duration: 0 } : { duration: 0.5 }), [prefersReducedMotion]);
  const showParticles = !prefersReducedMotion;
  const loginRedirectPath = React.useMemo(
    () => `/login?redirectTo=${encodeURIComponent(`${location.pathname}${location.search}`)}`,
    [location.pathname, location.search],
  );
  const adminFallbackPath = user ? '/' : loginRedirectPath;
  const isArtifactSharePath = React.useMemo(() => location.pathname.startsWith('/artifacts/'), [location.pathname]);
  // GEO-17 嵌入壳：/geogebra/share/:slug?embed=1 不渲染站点导航与页脚。
  // 只认 embed=1 这一个显式开关；普通分享页仍走完整站点外壳。
  const isGeoGebraEmbedPath = React.useMemo(
    () => location.pathname.startsWith('/geogebra/share/')
      && new URLSearchParams(location.search).get('embed') === '1',
    [location.pathname, location.search],
  );
  const isCloudflareChallengePage = React.useMemo(() => location.pathname === '/cdn-cgi', [location.pathname]);
  // 政策页：条文对所有人开放，注册前就要能读。首访验证会整页挡住它，而正文接口本身是公开的，
  // 这道闸门在这里拦不住任何内容，只挡住「没同意过条款的人读条款」。IP 封禁仍照常生效。
  const isPolicyRoute = React.useMemo(() => location.pathname === '/policy', [location.pathname]);
  // /challenge 渲染的就是首访门禁同款界面，闸门不再重复拦截一次（否则验证完闸门消失、
  // 路由页又要求再验一遍）；IP 封禁不豁免，仍由闸门的阻断页给出申诉入口。
  const isChallengeRoute = React.useMemo(() => location.pathname === '/challenge', [location.pathname]);
  const isAuthFlowPath = React.useMemo(() => (
    AUTH_FLOW_PATHS.has(location.pathname)
    || location.pathname.startsWith('/auth/')
  ), [location.pathname]);
  const isAnnouncementSuppressed = React.useMemo(() => (
    ANNOUNCEMENT_SUPPRESSED_ROUTES.has(location.pathname)
    || location.pathname.startsWith('/auth/')
    || location.pathname.startsWith('/admin')
    || isArtifactSharePath
  ), [isArtifactSharePath, location.pathname]);
  const shouldBlockForFirstVisitCheck = !isArtifactSharePath
    // 嵌入壳是公开、只读的 iframe 目标：首次访问验证会把它整块挡住，因此对未封禁的访问者豁免；
    // IP 封禁仍然生效（不因为 embed 而绕过处罚态）。
    && !(isGeoGebraEmbedPath && !isIpBanned)
    && !(isChallengeRoute && !isIpBanned)
    && !isCloudflareChallengePage
    && !(isPolicyRoute && !isIpBanned)
    && enableFirstVisitVerification
    && Boolean(fingerprint)
    && (isIpBanned || (isFirstVisit && !isVerified));
  // 记录最近进入的用户功能页，供综合服务平台首页给出「继续上次」一键回跳。
  useEffect(() => {
    recordRecentFeature(location.pathname);
  }, [location.pathname]);
  // Single breakpoint source (md: 768px) — no overflow heuristic for shell/toast.
  // Sync init avoids desktop first-paint flash of mobile chrome (CSR app).
  const [isDesktopViewport, setIsDesktopViewport] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches,
  );
  useEffect(() => {
    const mql = window.matchMedia('(min-width: 768px)');
    const update = () => setIsDesktopViewport(mql.matches);
    update();
    mql.addEventListener('change', update);
    return () => mql.removeEventListener('change', update);
  }, []);
  // Desktop logged-in shell uses the left sidebar; mobile keeps MobileNav only.
  const useDesktopSidebar = Boolean(user) && isDesktopViewport;
  const openTOTPManager = React.useCallback(() => {
    setShowTOTPManager(true);
  }, []);

  const closeTOTPManager = React.useCallback(() => {
    setShowTOTPManager(false);
    window.requestAnimationFrame(() => {
      previousFocusedElementRef.current?.focus();
    });
  }, []);
  const renderAnimatedRoute = React.useCallback(
    (element: React.ReactNode) => (
      <AnimatedRoute transition={pageTransition}>
        <Suspense fallback={<RouteLoadingShell />}>
          <SitePageGuard>{element}</SitePageGuard>
        </Suspense>
      </AnimatedRoute>
    ),
    [pageTransition],
  );
  const renderProtectedRoute = React.useCallback(
    (element: React.ReactNode, redirectTo: string = loginRedirectPath) => (
      <ProtectedRoute isAllowed={Boolean(user)} redirectTo={redirectTo}>
        {renderAnimatedRoute(element)}
      </ProtectedRoute>
    ),
    [loginRedirectPath, renderAnimatedRoute, user],
  );
  const renderAdminRoute = React.useCallback(
    (element: React.ReactNode, redirectTo: string = adminFallbackPath) => (
      <AdminRoute userRole={user?.role} redirectTo={redirectTo}>
        {renderAnimatedRoute(
          <Suspense fallback={<RouteLoadingShell label="正在加载管理模块..." />}>
            <AdminGuard>
              {element}
            </AdminGuard>
          </Suspense>
        )}
      </AdminRoute>
    ),
    [adminFallbackPath, renderAnimatedRoute, user?.role],
  );

  // Shared route tree — used by both the desktop sidebar shell and the mobile single-column shell.
  const renderAppRoutes = React.useCallback(
    () => (
      <>
        <Route path="/legacy-api-choice" element={renderProtectedRoute(<LegacyApiChoicePage />)} />
        <Route path="/api-docs" element={renderAdminRoute(<ApiDocs />)} />
        <Route path="/policy" element={renderAnimatedRoute(<PolicyPage />)} />
        <Route path="/fbi-wanted" element={renderAnimatedRoute(<FBIWantedPublic />)} />
        <Route path="/welcome" element={renderAnimatedRoute(<WelcomePage />)} />
        <Route path="/login" element={renderAnimatedRoute(<LoginPage />)} />
        <Route path="/register" element={renderAnimatedRoute(<RegisterPage />)} />
        <Route path="/auth/linuxdo/callback" element={renderAnimatedRoute(<LinuxDoAuthCallbackPage />)} />
        <Route path="/auth/provider/bind" element={renderAnimatedRoute(<ProviderBindPage />)} />
        <Route path="/oauth/authorize" element={renderAnimatedRoute(<OAuthAuthorizePage />)} />
        <Route path="/translate" element={renderProtectedRoute(<DeepLXTranslatorPage />)} />
        <Route path="/forgot-password" element={renderAnimatedRoute(<ForgotPasswordPage />)} />
        <Route path="/reset-password" element={renderAnimatedRoute(<ResetPasswordLinkPage />)} />
        <Route path="/cap-stepup" element={renderAnimatedRoute(<CapStepupLinkPage />)} />
        <Route path="/verify-email" element={renderAnimatedRoute(<EmailVerifyPage />)} />
        {/* 首页是会员功能入口：未登录访客只允许 /articles 与「实用工具」组（navConfig.ts 的 tools 分组），其余一律回登录 */}
        <Route path="/" element={renderProtectedRoute(<HomeHub />)} />
        {/* TTS:仅登录用户可用(后端同样强制);闸门是为了不给访客渲染一个必然 401 的表单 */}
        <Route path="/tts" element={renderProtectedRoute(<TtsPage />)} />
        {/* 语音转文本:普通登录用户可用的核心功能(后端 /api/transcribe) */}
        <Route path="/transcribe" element={renderProtectedRoute(<SpeechToTextPage />)} />
        <Route path="/lottery" element={renderProtectedRoute(<LotteryPage />)} />
        <Route path="/anti-counterfeit" element={renderProtectedRoute(<AntiCounterfeitPage />)} />
        {/* Static admin routes first (higher specificity than /admin/:module) */}
        <Route path="/admin/lottery" element={renderAdminRoute(<SuperAdminGuard><LotteryAdmin /></SuperAdminGuard>)} />
        <Route path="/admin/users" element={renderAdminRoute(<UserManagement />)} />
        <Route path="/admin/store" element={renderAdminRoute(<AdminStoreDashboard />)} />
        <Route path="/admin/store/resources" element={renderAdminRoute(<ResourceStoreManager />)} />
        <Route path="/admin/store/cdks" element={renderAdminRoute(<SuperAdminGuard><CDKStoreManager /></SuperAdminGuard>)} />
        {/* Admin hub + dynamic module routes (drill-in sidebar) */}
        <Route path="/admin" element={renderAdminRoute(<AdminDashboard />)} />
        <Route path="/admin/:module" element={renderAdminRoute(<AdminModulePage />)} />
        <Route path="/nexai-security" element={renderAdminRoute(<NexAISecurityDashboard />)} />
        <Route path="/github-billing" element={renderAdminRoute(<GitHubBillingDashboard />)} />
        <Route path="/logshare" element={renderProtectedRoute(<LogShare />)} />
        <Route path="/case-converter" element={renderAnimatedRoute(<CaseConverter />)} />
        <Route path="/word-count" element={renderAnimatedRoute(<WordCountPageSimple />)} />
        <Route path="/age-calculator" element={renderAnimatedRoute(<AgeCalculatorPage />)} />
        {/* 天时：可免登录使用，后端 /api/tianshi 全是无状态计算 */}
        <Route path="/tianshi" element={renderAnimatedRoute(<TianshiPage />)} />
        <Route path="/vt-ratios" element={renderAdminRoute(<VtRatioExplorer />)} />
        <Route path="/email-sender" element={renderAdminRoute(<SuperAdminGuard><EmailSender /></SuperAdminGuard>)} />
        <Route path="/profile" element={renderProtectedRoute(<UserProfile onOpenSecuritySettings={openTOTPManager} />)} />
        <Route path="/outemail" element={renderAdminRoute(<OutEmail />)} />
        <Route path="/support" element={renderProtectedRoute(<TicketSystem />)} />
        <Route path="/modlist" element={renderAdminRoute(<ModListPage />)} />
        <Route path="/smart-human-check" element={renderAdminRoute(<SmartHumanCheckTestPage />)} />
        <Route path="/notification-test" element={renderAdminRoute(<NotificationTestPage />)} />
        <Route path="/cdn-cgi" element={renderAnimatedRoute(<CloudflareChallengePage />)} />
        {/* 独立人机验证页：面向所有访客（含未登录）——老书签/外链（含 /hcaptcha-verify）
            都落在这里，不能挂管理员守卫。 */}
        <Route path="/captcha-verify" element={renderAnimatedRoute(<CaptchaVerificationPage />)} />
        {/* /challenge 直接渲染首访门禁同款验证界面（FirstVisitVerification），不再绕去 /captcha-verify；
            验证成功后就地更新 App 的已验状态，并按 redirectTo 回跳原目标。 */}
        <Route path="/hcaptcha-verify" element={<Navigate to="/captcha-verify" replace />} />
        <Route
          path="/challenge"
          element={
            <FirstVisitVerificationPage
              fingerprint={fingerprint ?? ''}
              initialTraceId={firstVisitTraceId}
              onVerificationComplete={markAsVerified}
            />
          }
        />
        <Route path="/artifacts/:shortId" element={renderAnimatedRoute(<ArtifactSharePage />)} />
        <Route path="/image-upload" element={renderAnimatedRoute(<ImageUploadPage />)} />
        <Route path="/geogebra" element={renderAnimatedRoute(<GeoGebraPage />)} />
        <Route path="/geogebra/share/:slug" element={renderAnimatedRoute(<GeoGebraSharePage />)} />
        {/* 上传/拉取 B 站登录态要登录，且服务端按功能同意门禁放行（页内遇到 403 会弹同意清单）。 */}
        <Route path="/bilibili-sync" element={renderProtectedRoute(<BilibiliSyncPage />)} />
        {/* Pixel 会把账号凭据交给外部服务，必须登录 + 服务端同意门禁（页内再叠提示与确认）。 */}
        <Route path="/pixel" element={renderProtectedRoute(<PixelWorkbenchPage />)} />
        <Route path="/librechat" element={renderProtectedRoute(<LibreChatPage />)} />
        <Route path="/tiger-adventure" element={renderProtectedRoute(<TigerAdventure />)} />
        <Route path="/coin-flip" element={renderProtectedRoute(<CoinFlip />)} />
        <Route path="/markdown-export" element={renderAdminRoute(<MarkdownExportPage />)} />
        {/* 批量转换需要登录（后端 /api/doc-tool 全部要求用户态鉴权）；单文档导出仍允许访客。 */}
        <Route path="/doc-convert" element={renderAdminRoute(<DocConvertPage />)} />
        <Route path="/articles" element={renderAnimatedRoute(<MarkdownArticlePage />)} />
        <Route path="/articles/:slug" element={renderAnimatedRoute(<MarkdownArticlePage />)} />
        <Route path="/campus-emergency" element={renderAdminRoute(<CampusEmergencyPage />)} />
        <Route path="/tamper-detection-demo" element={renderAdminRoute(<TamperDetectionDemo />)} />
        {/* 演示中心仅对管理员开放（G9-04：navConfig 里位于 isAdmin 分支，路由表统一守卫） */}
        <Route path="/demo" element={renderAdminRoute(<DemoHub />)} />
        <Route path="/demo/xiaohongshu" element={renderAdminRoute(<XiaohongshuDemo />)} />
        <Route path="/demo/meditation" element={renderAdminRoute(<MeditationAppDemo />)} />
        <Route path="/demo/music" element={renderAdminRoute(<MusicPlayerDemo />)} />
        <Route path="/demo/finance" element={renderAdminRoute(<FinanceAppDemo />)} />
        <Route path="/store" element={renderProtectedRoute(<ResourceStoreList />)} />
        <Route path="/store/resources/:id" element={renderProtectedRoute(<ResourceStoreDetail />)} />
        <Route path="/public-shortlink" element={renderAdminRoute(<PublicShortLinkCreator />)} />
        <Route path="*" element={renderAnimatedRoute(<NotFoundPage path={location.pathname} />)} />
      </>
    ),
    [
      renderAdminRoute,
      renderAnimatedRoute,
      renderProtectedRoute,
      location.pathname,
      openTOTPManager,
      fingerprint,
      firstVisitTraceId,
      markAsVerified,
    ],
  );

  // 获取前端配置（G9-22：带超时 + 卸载取消）
  useEffect(() => {
    const controller = new AbortController();
    const fetchConfig = async () => {
      try {
        const response = await fetchWithTimeout(`${getApiBaseUrl()}/api/frontend-config`, {
          credentials: 'include',
          signal: controller.signal,
        });
        if (response.ok) {
          const data = await response.json();
          const nextEnableFirstVisitVerification = Boolean(data.enableFirstVisitVerification ?? true);
          setFirstVisitVerificationEnabled(nextEnableFirstVisitVerification);
          setEnableFirstVisitVerification(nextEnableFirstVisitVerification);
          applyServerBrand({ brand: data.brand, brandOptions: data.brandOptions });
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        setFirstVisitVerificationEnabled(true);
        console.error('获取前端配置失败:', error);
        // 失败时保持默认值（启用）
      } finally {
        setConfigLoaded(true);
      }
    };
    fetchConfig();
    return () => controller.abort();
  }, []);

  // 品牌随角色变化：登录 / 登出 / 切换账号都是 SPA 内切换，后端按会话下发的品牌
  // 不会自动刷新，所以角色一变就重取一次（只更新品牌，不碰首访验证那组状态）。
  // 首次挂载交给上面的主配置请求，避免同一时刻发两遍。
  const brandRoleRef = useRef<string | null | undefined>(undefined);
  const skipFirstBrandRefreshRef = useRef(true);
  useEffect(() => {
    const role = user?.role ?? null;
    if (brandRoleRef.current === role) return undefined;
    brandRoleRef.current = role;
    if (skipFirstBrandRefreshRef.current) {
      // 挂载那一次由上面的主配置请求负责（它自己带 cookie，服务端已按角色判定）。
      skipFirstBrandRefreshRef.current = false;
      return undefined;
    }

    const controller = new AbortController();
    const refreshBrand = async () => {
      try {
        const response = await fetchWithTimeout(`${getApiBaseUrl()}/api/frontend-config`, {
          credentials: 'include',
          signal: controller.signal,
        });
        if (!response.ok) return;
        const data = await response.json();
        applyServerBrand({ brand: data.brand, brandOptions: data.brandOptions });
      } catch {
        // 取不到就保持当前品牌：默认品牌是安全回落，不为一次失败清空界面。
      }
    };
    void refreshBrand();
    return () => controller.abort();
  }, [user?.role]);

  // 服务端一旦回 IP_VERIFICATION_REQUIRED，就说明闸门此刻确实开着——而前端这份开关只是
  // 页面加载时取的快照。开闸之前打开的页面（配置/环境变量/运行时开关变化、镜像里换了判据）
  // 会一直以为自己不用验证：不带验证头发请求、403 又被静默吞掉，用户只看到请求失败而始终
  // 等不到验证页。收到服务端判定就把闸门就地打开，让 useFirstVisitDetection 重新握手决定
  // 是静默换自动令牌，还是真弹验证页。
  useEffect(
    () =>
      onIpVerificationRequired(() => {
        setFirstVisitVerificationEnabled(true);
        setEnableFirstVisitVerification(true);
      }),
    [],
  );

  // React 19 文档元数据：根据当前路由动态设置页面标题和描述
  useEffect(() => {
    const currentPath = location.pathname;
    let title = (routeConfig.titles as Record<string, string>)[currentPath];

    // 动态路由匹配：优先匹配精确路径，然后匹配父路径
    if (!title) {
      const pathSegments = currentPath.split('/');
      if (pathSegments.length > 2) {
        // 尝试匹配父路径（如 /store/resources/123 -> /store）
        const parentPath = '/' + pathSegments[1];
        title = (routeConfig.titles as Record<string, string>)[parentPath];
      }
    }

    // 标题前缀跟随当前品牌：管理员（数理天工）看到的标签页标题也是自己的名字。
    // 路由表里的标题仍以 Synapse 书写，这里只替换最前面那一段，避免逐条改四十多个字面量。
    const toBrandTitle = (value: string) =>
      brand.key === 'synapse' ? value : value.replace(/^Synapse/, brand.name);

    // 设置页面标题，如果没有匹配则使用默认标题
    document.title = toBrandTitle(title || 'Synapse - 智能语音合成平台');

    // 获取页面描述
    const descriptions = routeConfig.descriptions as Record<string, string>;
    const description = descriptions[currentPath] ||
      descriptions['/' + currentPath.split('/')[1]] ||
      'Synapse智能语音合成平台，提供多种实用工具和高质量服务';

    // 更新页面描述元数据
    let metaDescription = document.querySelector('meta[name="description"]') as HTMLMetaElement;
    if (!metaDescription) {
      metaDescription = document.createElement('meta');
      metaDescription.name = 'description';
      document.head.appendChild(metaDescription);
    }
    metaDescription.content = description;

    // 添加 Open Graph 元标签用于社交分享
    const updateOrCreateMeta = (property: string, content: string) => {
      let meta = document.querySelector(`meta[property="${property}"]`) as HTMLMetaElement;
      if (!meta) {
        meta = document.createElement('meta');
        (meta as any).property = property;
        document.head.appendChild(meta);
      }
      (meta as any).content = content;
    };

    updateOrCreateMeta('og:title', toBrandTitle(title || 'Synapse - 智能语音合成平台'));
    updateOrCreateMeta('og:description', description);
    updateOrCreateMeta('og:type', 'website');
    updateOrCreateMeta('og:site_name', brand.name);
  }, [location.pathname, routeConfig, brand.key, brand.name]);

  useEffect(() => {
    if (!loading) {
      setIsInitialized(true);
    }
  }, [loading]);

  useEffect(() => {
    if (loading || !isInitialized || !configLoaded || isFirstVisitLoading || shouldBlockForFirstVisitCheck) {
      return;
    }

    const frameId = window.requestAnimationFrame(() => {
      // Mobile: document scrolls. Desktop shell: inset pane scrolls.
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
      if (mainRef.current && mainRef.current.scrollHeight > mainRef.current.clientHeight) {
        mainRef.current.scrollTo({ top: 0, left: 0, behavior: 'auto' });
      }
      mainRef.current?.focus({ preventScroll: true });
    });

    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [
    configLoaded,
    isFirstVisitLoading,
    isInitialized,
    loading,
    location.pathname,
    location.search,
    shouldBlockForFirstVisitCheck,
  ]);

  useEffect(() => {
    if (!showTOTPManager) {
      return;
    }

    previousFocusedElementRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;

    const previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // Desktop shell scrolls #app-main-content, not document — lock both.
    const mainPane = document.getElementById('app-main-content') as HTMLElement | null;
    const previousMainOverflow = mainPane?.style.overflow ?? '';
    if (mainPane) mainPane.style.overflow = 'hidden';

    const focusableSelector = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
    const frameId = window.requestAnimationFrame(() => {
      (totpCloseButtonRef.current || totpDialogRef.current?.querySelector<HTMLElement>(focusableSelector))?.focus();
    });

    const handleDialogKeydown = (event: KeyboardEvent) => {
      if (!totpDialogRef.current) {
        return;
      }

      if (event.key === 'Escape') {
        event.preventDefault();
        closeTOTPManager();
        return;
      }

      if (event.key !== 'Tab') {
        return;
      }

      const focusableElements = Array.from(
        totpDialogRef.current.querySelectorAll<HTMLElement>(focusableSelector),
      ).filter((element) => !element.hasAttribute('disabled'));

      if (focusableElements.length === 0) {
        event.preventDefault();
        return;
      }

      const firstElement = focusableElements[0];
      const lastElement = focusableElements[focusableElements.length - 1];
      const activeElement = document.activeElement;

      if (event.shiftKey && activeElement === firstElement) {
        event.preventDefault();
        lastElement.focus();
      } else if (!event.shiftKey && activeElement === lastElement) {
        event.preventDefault();
        firstElement.focus();
      }
    };

    document.addEventListener('keydown', handleDialogKeydown);

    return () => {
      window.cancelAnimationFrame(frameId);
      document.body.style.overflow = previousBodyOverflow;
      if (mainPane) mainPane.style.overflow = previousMainOverflow;
      document.removeEventListener('keydown', handleDialogKeydown);
    };
  }, [closeTOTPManager, showTOTPManager]);

  // 上报用户指纹（内部自带节流与鉴权判断）
  useEffect(() => {
    reportFingerprintOnce().catch(() => { });
  }, []);

  // 登录完成后尝试采集（依赖后端/本地2分钟节流，且支持IP/UA变化强制上报）
  useEffect(() => {
    if (user) {
      reportFingerprintOnce().catch(() => { });
    }
  }, [user]);

  // 路由变化时尝试采集（多方式触发，仍受5分钟限制与IP/UA变化规则约束）
  useEffect(() => {
    reportFingerprintOnce().catch(() => { });
  }, [location.pathname, location.search]);

  // 页面可见性/窗口聚焦/网络恢复时尝试采集（多方式触发）
  useEffect(() => {
    const onFocus = () => reportFingerprintOnce().catch(() => { });
    const onVisible = () => {
      if (document.visibilityState === 'visible') reportFingerprintOnce().catch(() => { });
    };
    const onOnline = () => reportFingerprintOnce().catch(() => { });
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  // 监听水印事件
  useEffect(() => {
    const handleShowWatermark = () => {
      setShowWatermark(true);
    };

    window.addEventListener('show-Synapse-watermark', handleShowWatermark);

    return () => {
      window.removeEventListener('show-Synapse-watermark', handleShowWatermark);
    };
  }, []);

  // 空闲时间预取高频组件，提升首次交互体验
  useEffect(() => {
    const win: any = typeof window !== 'undefined' ? window : undefined;
    const schedule = win && win.requestIdleCallback ? win.requestIdleCallback : (cb: () => void) => setTimeout(cb, 300);
    const cancel = win && win.cancelIdleCallback ? win.cancelIdleCallback : (id: any) => clearTimeout(id);
    const id = schedule(() => {
      import('./components/shared/HomeHub');
      import('./components/tts/TtsPage');
      import('./components/shared/MobileNav');
      import('./components/shared/Footer');
      import('./components/auth/WelcomePage');
    });
    return () => cancel(id);
  }, []);

  // Microsoft Clarity 懒加载与页面/用户标识埋点
  useClarityAnalytics(user, location.pathname);

  useEffect(() => {
    const controller = new AbortController();
    const fetchTOTPStatus = async () => {
      if (!user) {
        setTotpStatus(null);
        return;
      }
      try {
        const response = await fetchWithTimeout(getApiBaseUrl() + '/api/totp/status', {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest'
          },
          credentials: 'include',
          signal: controller.signal,
        });

        if (response.ok) {
          const data = await response.json();
          // 验证响应数据结构
          if (data && typeof data === 'object') {
            setTotpStatus(data);
          } else {
            setTotpStatus(null);
          }
        } else {
          setTotpStatus(null);
        }
      } catch (e) {
        if (controller.signal.aborted) return;
        console.error('TOTP状态获取失败:', e);
        setTotpStatus(null);
      }
    };
    fetchTOTPStatus();
    return () => controller.abort();
  }, [user]);

  const handleTOTPStatusChange = React.useCallback((status: TOTPStatus) => {
    setTotpStatus((current) => {
      const currentTypes = current?.type ?? [];
      const nextTypes = status.type ?? [];
      const sameStatus = current?.enabled === status.enabled
        && current?.hasBackupCodes === status.hasBackupCodes
        && currentTypes.length === nextTypes.length
        && currentTypes.every((type, index) => type === nextTypes[index]);

      return sameStatus ? current : status;
    });
  }, []);

  // 公告弹窗状态与关闭逻辑
  const {
    announcement,
    showAnnouncement,
    handleCloseAnnouncement,
    handleCloseToday,
    handleCloseForever,
  } = useAnnouncementModal();

  // 仅当加载持续 ≥ 200ms 才显示全屏 loading，避免快路径上的闪屏
  const showBootLoading = useDelayedFlag(loading || !isInitialized, 200);
  const showFirstVisitLoading = useDelayedFlag(!configLoaded || isFirstVisitLoading, 200);

  if (loading || !isInitialized) {
    if (!showBootLoading) {
      // 处于"鉴权/初始化但还未到 200ms"的窗口期：不渲染任何主内容，
      // 让浏览器留在 index.html 的纯背景上，避免一帧 loading 闪过
      return null;
    }
    return (
      <AppLoadingScreen
        title="正在恢复工作台状态"
        detail="Synapse 正在检查登录态、恢复基础配置，并准备本次会话需要的界面资源。"
      />
    );
  }

  // 统一的渲染逻辑，不再区分管理员和普通用户

  // 首次访问验证（等待配置加载完成）
  if (!configLoaded || isFirstVisitLoading) {
    if (!showFirstVisitLoading) {
      return null;
    }
    return (
      <NotificationProvider>
        {/* 闸门期间 API 仍会派发处罚申诉事件：宿主与匿名出口探测必须和主 shell 一样挂在这里，
            否则被封用户在验证页上点不到申诉入口。两者只依赖 Notification（本分支已提供）
            与外部 Router，无需 ConfirmDialogProvider。 */}
        <Suspense fallback={null}>
          <PenaltyAppealHost />
        </Suspense>
        <ClientOriginProbe />
        <LazyMotion features={domAnimation}>
          <AppLoadingScreen
            title="正在进行访问校验"
            detail="访问校验正在进行中，完成后会自动进入对应页面。"
          />
        </LazyMotion>
      </NotificationProvider>
    );
  }

  // 首次访问且未验证，且功能开关启用时，显示验证页面
  if (shouldBlockForFirstVisitCheck) {
    return (
      <NotificationProvider>
        {/* 同访问校验分支：闸门期间也要能弹处罚申诉，并继续做匿名出口探测。 */}
        <Suspense fallback={null}>
          <PenaltyAppealHost />
        </Suspense>
        <ClientOriginProbe />
        <LazyMotion features={domAnimation}>
          <FirstVisitVerification
            fingerprint={fingerprint ?? ''}
            onVerificationComplete={markAsVerified}
            isIpBanned={isIpBanned}
            banReason={banReason}
            banExpiresAt={banExpiresAt}
            clientIP={clientIP}
            challengeReason={firstVisitError ?? undefined}
            initialTraceId={firstVisitTraceId}
          />
        </LazyMotion>
      </NotificationProvider>
    );
  }

  if (isArtifactSharePath) {
    return (
      <div className="min-h-screen bg-slate-100">
        <Suspense fallback={<RouteLoadingShell label="Loading artifact..." />}>
          <Routes location={location} key={location.pathname}>
            <Route path="/artifacts/:shortId" element={<ArtifactSharePage />} />
            <Route path="*" element={<NotFoundPage path={location.pathname} />} />
          </Routes>
        </Suspense>
      </div>
    );
  }

  // GeoGebra 只读嵌入：独立于桌面侧栏/移动端导航与页脚的外壳，只渲染画布本身。
  // 与 /artifacts 分支同一模式：不进入下面的 NotificationProvider 站点壳。
  if (isGeoGebraEmbedPath) {
    return (
      <div className="min-h-screen bg-white">
        <Suspense fallback={<RouteLoadingShell label="正在打开嵌入画布..." />}>
          <Routes location={location} key={location.pathname}>
            <Route path="/geogebra/share/:slug" element={<GeoGebraEmbedShell />} />
            <Route path="*" element={<NotFoundPage path={location.pathname} />} />
          </Routes>
        </Suspense>
      </div>
    );
  }

  return (
    <NotificationProvider>
      <ConfirmDialogProvider>
      <PenaltyAppealHost />
      <BroadcastModalProvider>
        <WsConnector />
        <ClientOriginProbe />
        {/* 被标记账户的逐步验证：全局单例，并发的写请求只弹一次（B5/RC-08） */}
        <StepUpGate />
        <ArticleCommandPalette />
        <LazyMotion features={domAnimation}>
          {/* 公告弹窗 */}
          <AnnouncementModal
            open={!isAnnouncementSuppressed && showAnnouncement && !!announcement}
            onClose={handleCloseAnnouncement}
            onCloseToday={handleCloseToday}
            onCloseForever={handleCloseForever}
            content={announcement?.content || ''}
            format={announcement?.format || 'markdown'}
            // 新增：内容区自适应高度，超出可滚动
            contentClassName="max-h-[60vh] sm:max-h-[50vh] overflow-y-auto px-2 sm:px-4"
          />
          <div
            className={
              useDesktopSidebar
                ? 'relative flex h-svh max-h-svh flex-col overflow-hidden bg-slate-50'
                : 'relative flex min-h-screen flex-col overflow-hidden bg-slate-50'
            }
          >
            {showParticles && <BackgroundParticles />}
            <a
              href="#app-main-content"
              className="absolute left-4 top-4 z-50 -translate-y-24 rounded-full bg-slate-900 px-4 py-2 text-sm font-semibold text-white shadow-lg transition focus:translate-y-0"
            >
              跳到主要内容
            </a>

            {useDesktopSidebar ? (
              <Suspense fallback={<RouteLoadingShell />}>
                <DesktopShell
                  contentRef={mainRef}
                  headerEnd={
                    user ? (
                      <Suspense fallback={<NavSlotLoadingBadge />}>
                        <MobileNav
                          user={user}
                          logout={logout}
                          onTOTPManagerOpen={openTOTPManager}
                          totpStatus={totpStatus}
                          accountOnly
                        />
                      </Suspense>
                    ) : null
                  }
                >
                  <div className="relative mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
                    <Suspense fallback={<RouteLoadingShell />}>
                      <AnimatePresence mode="wait">
                        <Routes location={location} key={location.pathname}>
                          {renderAppRoutes()}
                        </Routes>
                      </AnimatePresence>
                    </Suspense>
                  </div>
                  <Suspense fallback={<FooterLoadingShell />}>
                    <Footer />
                  </Suspense>
                </DesktopShell>
              </Suspense>
            ) : (
              <>
                <m.nav
                  initial={{ y: -100, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  transition={navTransition}
                  className="relative z-10 shrink-0 bg-white/80 shadow-lg backdrop-blur-lg"
                >
                  <div
                    id="app-header-container"
                    className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8"
                    data-integrity="critical"
                    data-protection="maximum"
                    data-component="AppHeader"
                  >
                    <div
                      id="app-header-content"
                      className="flex h-16 items-center justify-between"
                      data-integrity="critical"
                    >
                      <m.div
                        id="app-brand-logo"
                        className="flex items-center space-x-2"
                        whileHover={prefersReducedMotion ? undefined : { scale: 1.05 }}
                        whileTap={prefersReducedMotion ? undefined : { scale: 0.95 }}
                        transition={{ type: "spring", stiffness: 400, damping: 10 }}
                        data-integrity="critical"
                        data-protection="brand-identity"
                        data-critical-text="Synapse"
                      >
                        <m.img
                          id="app-brand-icon"
                          className="h-8 w-8 rounded-xl"
                          src={brand.logoUrl}
                          alt={`${brand.name} Logo`}
                          animate={prefersReducedMotion ? undefined : { rotate: [0, 4, -4, 0] }}
                          transition={prefersReducedMotion ? undefined : { duration: 4, repeat: Infinity, ease: "easeInOut" }}
                          data-integrity="critical"
                          data-protection="brand-icon"
                        />
                        <Link
                          id="app-brand-text"
                          to="/"
                          className="text-xl font-bold tracking-tight text-slate-900 transition-colors hover:text-slate-700"
                          data-integrity="critical"
                          data-protection="brand-text"
                          data-critical-text={brand.name}
                          data-original-text={brand.name}
                        >
                          {brand.name}
                        </Link>
                      </m.div>

                      <div ref={navRef} className="flex-1 flex justify-end items-center gap-2">
                        {user ? (
                          <Suspense fallback={<NavSlotLoadingBadge />}>
                            <MobileNav
                              user={user}
                              logout={logout}
                              onTOTPManagerOpen={openTOTPManager}
                              totpStatus={totpStatus}
                            />
                          </Suspense>
                        ) : isAuthFlowPath ? (
                          null
                        ) : (
                          <Link
                            to="/welcome"
                            className={cn(studioPrimaryButtonClassName, "px-5 py-2 text-sm")}
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 16l-4-4m0 0l4-4m-4 4h14m-5 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h7a3 3 0 013 3v1" />
                            </svg>
                            立即登录
                          </Link>
                        )}
                      </div>
                    </div>
                  </div>
                </m.nav>
                <div
                  id="app-main-content"
                  ref={mainRef}
                  tabIndex={-1}
                  role="main"
                  className="mx-auto w-full max-w-7xl px-4 py-6 focus:outline-none sm:px-6 lg:px-8 relative z-10"
                >
                  <Suspense fallback={<RouteLoadingShell />}>
                    <AnimatePresence mode="wait">
                      <Routes location={location} key={location.pathname}>
                        {renderAppRoutes()}
                      </Routes>
                    </AnimatePresence>
                  </Suspense>
                </div>
                <Suspense fallback={<FooterLoadingShell />}>
                  <Footer />
                </Suspense>
              </>
            )}

            {/* TOTP管理器模态框 */}
            <AnimatePresence>
              {showTOTPManager && (
                <m.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className={studioModalOverlayClassName}
                  onClick={closeTOTPManager}
                >
                  <m.div
                    ref={totpDialogRef}
                    initial={{ scale: 0.9, opacity: 0, y: 20 }}
                    animate={{ scale: 1, opacity: 1, y: 0 }}
                    exit={{ scale: 0.9, opacity: 0, y: 20 }}
                    transition={prefersReducedMotion ? { duration: 0 } : TOTP_SPRING}
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="totp-manager-title"
                    aria-describedby="totp-manager-hint"
                    className="max-h-[90vh] w-full max-w-5xl overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white/92 shadow-sm backdrop-blur-xl"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="p-6">
                      <div className="mb-6 flex items-start justify-between">
                        <div>
                          <h2 id="totp-manager-title" className="text-2xl font-semibold text-slate-900">账户安全设置</h2>
                          <p id="totp-manager-hint" className="mt-1 text-xs text-slate-400">
                            按 <kbd className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-500">Esc</kbd> 关闭
                          </p>
                        </div>
                        <button
                          ref={totpCloseButtonRef}
                          onClick={closeTOTPManager}
                          className="rounded-full border border-slate-200 bg-white/80 p-2 text-slate-400 transition hover:border-slate-300 hover:text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-300 focus:ring-offset-2"
                          title="关闭"
                          aria-label="关闭账户安全设置"
                        >
                          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                      </div>
                      <TOTPManager onStatusChange={handleTOTPStatusChange} />
                    </div>
                  </m.div>
                </m.div>
              )}
            </AnimatePresence>

            {/* 水印覆盖层 */}
            <AnimatePresence>
              {showWatermark && (
                <m.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={overlayTransition}
                >
                  <WatermarkOverlay />
                </m.div>
              )}
            </AnimatePresence>

            {/* 指纹请求弹窗 */}
            <FingerprintRequestModal
              isOpen={!isArtifactSharePath && shouldShowRequest}
              onClose={handleDismiss}
              onRequestComplete={markFingerprintRequestCompleted}
              hasDismissedOnce={requestStatus.fingerprintRequestDismissedOnce}
              onDismissOnce={recordDismissOnce}
            />
          </div>
        </LazyMotion>
      </BroadcastModalProvider>
      </ConfirmDialogProvider>
    </NotificationProvider>
  );
};

// 包装 App 组件以使用 useLocation
const AppWithRouter: React.FC = () => (
  <ErrorBoundary>
    <Router>
      <App />
    </Router>
  </ErrorBoundary>
);

export default AppWithRouter;

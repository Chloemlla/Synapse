import React, { useState, useEffect, Suspense, useRef } from 'react';
import { LazyMotion, domAnimation, m, AnimatePresence, useReducedMotion, type Transition } from 'framer-motion';
import { useAuth } from './hooks/useAuth';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation, Link } from 'react-router-dom';
import { TOTPStatus } from './types/auth';
import { SimpleLoadingSpinner } from './components/LoadingSpinner';
import { NotificationProvider } from './components/Notification';
import { ConfirmDialogProvider } from './components/confirm/ConfirmDialogProvider';
import { BroadcastModalProvider } from './components/BroadcastModal';
import WsConnector from './components/WsConnector';
import { ClientOriginProbe } from './components/ClientOriginProbe';
import md5 from 'md5';
import getApiBaseUrl from './api';
import { useFirstVisitDetection } from './hooks/useFirstVisitDetection';
import { useConfigurationNoticeTrigger } from './hooks/useConfigurationNoticeTrigger';
import { FirstVisitVerification, FirstVisitVerificationPage } from './components/FirstVisitVerification';
import { useFingerprintRequest } from './hooks/useFingerprintRequest';
import FingerprintRequestModal from './components/FingerprintRequestModal';
import { setFirstVisitVerificationEnabled } from './utils/firstVisitVerificationConfig';
import { onIpVerificationRequired } from './utils/ipVerification';
import StepUpGate from './components/StepUpGate';
import { recordRecentFeature } from './utils/recentFeature';
import { reportFingerprintOnce } from './utils/fingerprint';
import { fetchWithTimeout } from './utils/fetchWithTimeout';
import { afterFirstPaintIdle } from './utils/scheduleAfterPaint';
import ArticleCommandPalette from './components/ArticleCommandPalette';
import { isAdminRole } from './utils/rbac';
import { useBrand, applyServerBrand } from './utils/brand';
import { cn } from './utils/cn';
import { studioModalOverlayClassName, studioPrimaryButtonClassName } from './components/studioTheme';

// 动态导入 clarity 以减少主 bundle 体积，避免与 FirstVisitVerification 的动态导入冲突
// 性能：只在非验证类页面启用。Clarity 的脚本求值 + 会话回放采集会占用主线程
// （trace 实测 124 ms）+ 持续产生逐帧 DOM 变更，和 /captcha-verify 的 cap PoW 直接抢 CPU。
// 见 docs/perf/2026-10-01-captcha-verify-trace-analysis.md。
const CLARITY_DISABLED_ROUTES = new Set(['/captcha-verify', '/hcaptcha-verify', '/challenge']);

function isClarityDisabledPath(pathname: string): boolean {
  return CLARITY_DISABLED_ROUTES.has(pathname.replace(/\/+$/, '') || '/');
}
let clarityModule: typeof import('@microsoft/clarity') | null = null;
const loadClarity = async () => {
  if (!clarityModule) {
    try {
      clarityModule = await import('@microsoft/clarity');
    } catch (_) { /* ignore */ }
  }
  return clarityModule;
};

// Desktop sidebar shell is heavy (Base UI + Hugeicons); keep it out of the entry budget.
const DesktopShell = React.lazy(() => import('./layout/DesktopShell'));

// 懒加载组件
const WelcomePage = React.lazy(() => import('./components/WelcomePage').then(module => ({ default: module.WelcomePage })));
const LoginPage = React.lazy(() => import('./components/LoginPage').then(module => ({ default: module.LoginPage })));
const RegisterPage = React.lazy(() => import('./components/RegisterPage').then(module => ({ default: module.RegisterPage })));
const LinuxDoAuthCallbackPage = React.lazy(() => import('./components/LinuxDoAuthCallbackPage').then(module => ({ default: module.LinuxDoAuthCallbackPage })));
const ProviderBindPage = React.lazy(() => import('./components/ProviderBindPage'));
const OAuthAuthorizePage = React.lazy(() => import('./components/OAuthAuthorizePage'));
const DeepLXTranslatorPage = React.lazy(() => import('./components/DeepLXTranslatorPage').then(module => ({ default: module.DeepLXTranslatorPage })));
const ForgotPasswordPage = React.lazy(() => import('./components/ForgotPasswordPage').then(module => ({ default: module.ForgotPasswordPage })));
const EmailVerifyPage = React.lazy(() => import('./components/EmailVerifyPage').then(module => ({ default: module.EmailVerifyPage })));
const ResetPasswordLinkPage = React.lazy(() => import('./components/ResetPasswordLinkPage').then(module => ({ default: module.ResetPasswordLinkPage })));
const TtsPage = React.lazy(() => import('./components/TtsPage').then(module => ({ default: module.TtsPage })));
const HomeHub = React.lazy(() => import('./components/HomeHub').then(module => ({ default: module.HomeHub })));
const LegacyApiChoicePage = React.lazy(() => import('./components/LegacyApiChoicePage'));
const PolicyPage = React.lazy(() => import('./components/PolicyPage'));
const Footer = React.lazy(() => import('./components/Footer'));
const UserManagement = React.lazy(() => import('./components/UserManagement'));
const MobileNav = React.lazy(() => import('./components/MobileNav'));
const ApiDocs = React.lazy(() => import('./components/ApiDocs'));
const LogShare = React.lazy(() => import('./components/LogShare'));
const CaseConverter = React.lazy(() => import('./components/CaseConverter').then(module => ({ default: module.CaseConverter })));
const EmailSender = React.lazy(() => import('./components/EmailSender'));
const UserProfile = React.lazy(() => import('./components/UserProfile'));
const AdminDashboard = React.lazy(() => import('./components/AdminDashboard'));
const AdminModulePage = React.lazy(() =>
  import('./components/admin/AdminHub').then((m) => ({ default: m.AdminModulePage })),
);
const AdminGuard = React.lazy(() => import('./components/admin/AdminGuard'));
// 站点页面深链守卫：受管页面被下线/未授权时，直接粘 URL 也进不去。
const SitePageGuard = React.lazy(() => import('./components/SitePageGuard'));
const SuperAdminGuard = React.lazy(() => import('./components/admin/SuperAdminGuard'));
const OutEmail = React.lazy(() => import('./components/OutEmail'));
const LotteryPage = React.lazy(() => import('./components/LotteryPage'));
const LotteryAdmin = React.lazy(() => import('./components/LotteryAdmin'));
const ImageUploadPage = React.lazy(() => import('./components/ImageUploadPage'));
const TigerAdventure = React.lazy(() => import('./components/TigerAdventure'));
const CoinFlip = React.lazy(() => import('./components/CoinFlip'));
const MarkdownExportPage = React.lazy(() => import('./components/MarkdownExportPage'));
const DocConvertPage = React.lazy(() => import('./components/DocConvertPage'));
const MarkdownArticlePage = React.lazy(() => import('./components/MarkdownArticlePage'));
const TOTPManager = React.lazy(() => import('./components/TOTPManager'));
const AnnouncementModal = React.lazy(() => import('./components/AnnouncementModal'));
const PenaltyAppealHost = React.lazy(() => import('./components/PenaltyAppealHost'));

// 字数统计页面懒加载
const WordCountPageSimple = React.lazy(() => import('./components/WordCountPageSimple'));

// 年龄计算器页面懒加载
const AgeCalculatorPage = React.lazy(() => import('./components/AgeCalculatorPage'));

// 「天时」中国时间文化测评（免登录）
const TianshiPage = React.lazy(() => import('./components/TianshiPage'));

// v-t 图六个比例（匀变速直线运动）交互演示
const VtRatioExplorer = React.lazy(() => import('./components/VtRatioExplorer'));

// 资源商店相关组件懒加载
const AdminStoreDashboard = React.lazy(() => import('./components/AdminStoreDashboard'));
const ResourceStoreDetail = React.lazy(() => import('./components/ResourceStoreDetail'));
const ResourceStoreList = React.lazy(() => import('./components/ResourceStoreList'));
const ResourceStoreManager = React.lazy(() => import('./components/ResourceStoreManager'));
const CDKStoreManager = React.lazy(() => import('./components/CDKStoreManager'));

// FBI通缉犯相关组件懒加载
const FBIWantedPublic = React.lazy(() => import('./components/FBIWantedPublic'));
// 模组列表页懒加载（G9-23：与其它路由页面对齐，避免进入主 bundle）
const ModListPage = React.lazy(() => import('./components/ModListPage'));
// LibreChat 页面懒加载
const LibreChatPage = React.lazy(() => import('./components/LibreChatPage'));

// SmartHumanCheckTestPage 懒加载
const SmartHumanCheckTestPage = React.lazy(() => import('./components/SmartHumanCheckTestPage'));

// 校园紧急情况页面懒加载
const CampusEmergencyPage = React.lazy(() => import('./components/CampusEmergencyPage'));

// 安踏防伪查询页面懒加载
const AntiCounterfeitPage = React.lazy(() => import('./components/AntiCounterfeitPage'));

// GitHub Billing Dashboard 懒加载
const GitHubBillingDashboard = React.lazy(() => import('./components/GitHubBillingDashboard'));

// 公共短链创建页面懒加载
const PublicShortLinkCreator = React.lazy(() => import('./components/PublicShortLinkCreator'));
const SpeechToTextPage = React.lazy(() => import('./components/speech-to-text/SpeechToTextPage').then((module) => ({ default: module.SpeechToTextPage })));
const GeoGebraPage = React.lazy(() => import('./components/geogebra/GeoGebraPage'));
const GeoGebraSharePage = React.lazy(() => import('./components/geogebra/GeoGebraSharePage'));
const GeoGebraEmbedShell = React.lazy(() => import('./components/geogebra/GeoGebraEmbedShell'));
const PixelWorkbenchPage = React.lazy(() => import('./components/pixel/PixelWorkbenchPage'));
// 跨设备 B 站登录态同步（云端加密凭据 + 浏览器扩展分发）。
const BilibiliSyncPage = React.lazy(() => import('./components/BilibiliSyncPage'));

// 人机验证页面懒加载（验证方式由后端 captcha-providers 选择）
const CaptchaVerificationPage = React.lazy(() => import('./components/CaptchaVerificationPage'));

// 通知测试页面懒加载
const NotificationTestPage = React.lazy(() => import('./components/NotificationTestPage'));
const CloudflareChallengePage = React.lazy(() => import('./components/CloudflareChallengePage'));

// 篡改检测演示页面懒加载
const TamperDetectionDemo = React.lazy(() => import('./components/TamperDetectionDemo'));

// UI展示页面懒加载
const DemoHub = React.lazy(() => import('./components/DemoHub'));
const XiaohongshuDemo = React.lazy(() => import('./components/XiaohongshuDemo'));
const MeditationAppDemo = React.lazy(() => import('./components/MeditationAppDemo'));
const MusicPlayerDemo = React.lazy(() => import('./components/MusicPlayerDemo'));
const FinanceAppDemo = React.lazy(() => import('./components/FinanceAppDemo'));

// NexAI 安全监控中心懒加载
const NexAISecurityDashboard = React.lazy(() => import('./components/NexAISecurityDashboard'));

// Artifact 分享页面懒加载
const ArtifactSharePage = React.lazy(() => import('./components/ArtifactSharePage'));
const TicketSystem = React.lazy(() => import('./components/TicketSystem'));

// SmartHumanCheckTestPage 已抽取到 components/SmartHumanCheckTestPage.tsx

// 页面切换动画变体：保留极轻量的纵向位移，避免横向滑动打断阅读
const pageVariants = {
  initial: {
    opacity: 0,
    y: 6,
    scale: 0.995
  },
  in: {
    opacity: 1,
    y: 0,
    scale: 1
  },
  out: {
    opacity: 0,
    y: -2,
    scale: 0.995
  }
};

// 统一过渡常量，结合 useReducedMotion 可降级
// duration 收紧到 0.22s + easeOut，让 SPA 路由切换更跟手（mode="wait" 会串联进出动画）
const PAGE_TRANSITION = { type: 'tween', ease: 'easeOut', duration: 0.22 } as const;
const NAV_SPRING = { type: 'spring', stiffness: 100, damping: 20 } as const;
const TOTP_SPRING = { type: 'spring', stiffness: 300, damping: 30 } as const;

// 背景粒子组件
const BackgroundParticles: React.FC = React.memo(() => {
  const [isDocVisible, setIsDocVisible] = React.useState(
    typeof document !== 'undefined' ? document.visibilityState === 'visible' : true
  );

  // 生成粒子（只计算一次）
  const particles = React.useMemo(() => {
    const w = typeof window !== 'undefined' ? window.innerWidth : 1200;
    const h = typeof window !== 'undefined' ? window.innerHeight : 800;

    // 根据屏幕尺寸自适应数量，尽量减小 DOM 数量
    const isMobile = w < 768;
    const count = isMobile ? 8 : 14; // 原为 20

    return Array.from({ length: count }, (_, i) => {
      const x0 = Math.random() * w;
      const y0 = Math.random() * h;
      const x1 = Math.random() * w;
      const y1 = Math.random() * h;
      return {
        id: i,
        x: x0,
        y: y0,
        dx: x1 - x0,
        dy: y1 - y0,
        duration: Math.random() * 16 + 12 // 原为 [10,30]，略微收敛以降低刷新感知
      };
    });
  }, []);

  // 页面可见性变化时暂停/恢复动画（降低后台标签页的资源占用）
  React.useEffect(() => {
    const onVisible = () => setIsDocVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  return (
    <div className="fixed inset-0 overflow-hidden pointer-events-none z-0">
      {/* 全局 keyframes（CSS 动画，避免 JS 每帧计算，降低开销） */}
      <style>
        {`
          @keyframes particleMove {
            0% { transform: translate(0, 0); opacity: 0.25; }
            50% { opacity: 0.35; }
            100% { transform: translate(var(--dx), var(--dy)); opacity: 0.25; }
          }
        `}
      </style>
      {particles.map((p) => (
        <div
          key={p.id}
          className="absolute w-2 h-2 bg-slate-300 rounded-full"
          style={{
            left: `${p.x}px`,
            top: `${p.y}px`,
            // 使用 CSS 变量传递偏移量，配合统一的 keyframes
            // 避免为每个粒子生成独立的 keyframes
            ['--dx' as any]: `${p.dx}px`,
            ['--dy' as any]: `${p.dy}px`,
            animation: `particleMove ${p.duration}s linear infinite`,
            animationPlayState: isDocVisible ? 'running' : 'paused',
            willChange: 'transform, opacity',
            opacity: 0.3
          }}
        />
      ))}
    </div>
  );
});

// 水印组件（满屏铺满）
const WatermarkOverlay: React.FC = React.memo(() => {
  const [isDocVisible, setIsDocVisible] = React.useState(
    typeof document !== 'undefined' ? document.visibilityState === 'visible' : true
  );
  const prefersReduced = useReducedMotion();

  // 生成水印网格（只在初次渲染计算一次，避免在窗口缩放时大规模重排）
  const watermarks = React.useMemo(() => {
    const w = typeof window !== 'undefined' ? window.innerWidth : 1200;
    // 根据屏幕大小控制密度，减少 DOM 数量
    const isMobile = w < 768;
    const cols = isMobile ? 10 : 16; // 原为 20
    const rows = isMobile ? 7 : 10;  // 原为 14

    const items: Array<{ id: number, left: string, top: string, rotate: number }> = [];
    let id = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        items.push({
          id: id++,
          left: `${(c + 0.5) * (100 / cols)}%`,
          top: `${(r + 0.5) * (100 / rows)}%`,
          rotate: Math.random() * 20 - 10,
        });
      }
    }
    return items;
  }, []);

  // 页面可见性变化时暂停/恢复动画
  React.useEffect(() => {
    const onVisible = () => setIsDocVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  const playState = isDocVisible && !prefersReduced ? 'running' : 'paused';

  return (
    <div className="fixed inset-0 z-[99999] pointer-events-none overflow-hidden backdrop-blur-sm">
      {/* 斜向条纹遮罩层 */}
      <div
        className="absolute inset-0"
        style={{
          backgroundImage:
            'repeating-linear-gradient(45deg, rgba(255,0,0,0.18) 0px, rgba(255,0,0,0.18) 10px, transparent 10px, transparent 22px)',
          backgroundSize: '200px 200px',
          animation: prefersReduced ? 'none' : 'wmScroll 12s linear infinite',
          animationPlayState: playState as any,
          mixBlendMode: 'multiply',
        }}
      />
      {/* 水平细线遮罩层 */}
      <div
        className="absolute inset-0"
        style={{
          backgroundImage:
            'repeating-linear-gradient(0deg, rgba(0,0,0,0.08) 0px, rgba(0,0,0,0.08) 1px, transparent 1px, transparent 6px)',
          animation: prefersReduced ? 'none' : 'wmScrollY 14s linear infinite',
          animationPlayState: playState as any,
          mixBlendMode: 'multiply',
        }}
      />
      {watermarks.map((wm) => (
        <div
          key={wm.id}
          className="absolute text-rose-500/40 font-bold select-none whitespace-nowrap"
          style={{
            left: wm.left,
            top: wm.top,
            transform: `translate(-50%, -50%) rotate(${wm.rotate}deg)`,
            fontSize: (typeof window !== 'undefined' && window.innerWidth < 768) ? '14px' : '16px',
            animation: prefersReduced ? 'none' : 'wmJitter 3s ease-in-out infinite alternate',
            animationDelay: `${(wm.id % 7) * 0.15}s`,
            animationPlayState: playState as any,
          }}
        >
          Copyright Individual Developer SynapticArch
        </div>
      ))}
      <style>
        {`
          @keyframes wmScroll {
            0% { background-position: 0 0; }
            100% { background-position: 400px 400px; }
          }
          @keyframes wmScrollY {
            0% { background-position: 0 0; }
            100% { background-position: 0 300px; }
          }
          @keyframes wmJitter {
            0% { transform: translate(-50%, -50%) rotate(-6deg); opacity: 0.9; }
            100% { transform: translate(-50%, -50%) rotate(6deg); opacity: 1; }
          }
        `}
      </style>
    </div>
  );
});

const ANNOUNCEMENT_SUPPRESSED_ROUTES = new Set([
  '/welcome',
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/verify-email',
  '/oauth/authorize',
  '/cdn-cgi',
  // /challenge 本身就是首访验证界面：公告弹窗 z-[10050] 会压在它上面，不能让用户验证到一半被弹窗顶走。
  '/challenge',
]);

const LOADING_CARD_CLASS =
  'w-full rounded-2xl border border-slate-200 bg-white/88 px-6 py-8 text-center shadow-sm backdrop-blur-xl';
const LOADING_BADGE_CLASS =
  'mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-500';
const LOADING_EYEBROW_CLASS =
  'mt-5 text-sm font-semibold uppercase tracking-[0.26em] text-slate-400';

const LoadingCard: React.FC<{
  eyebrow: string;
  title?: string;
  detail: string;
}> = ({ eyebrow, title, detail }) => (
  <div className={LOADING_CARD_CLASS}>
    <div className={LOADING_BADGE_CLASS}>
      <SimpleLoadingSpinner size={0.75} />
    </div>
    <div className={LOADING_EYEBROW_CLASS}>{eyebrow}</div>
    {title && (
      <h1 className="mt-3 text-xl font-semibold leading-tight text-slate-900 sm:text-2xl">
        {title}
      </h1>
    )}
    <p className="mt-3 text-sm leading-7 text-slate-600">{detail}</p>
  </div>
);

const RouteLoadingShell: React.FC<{ label?: string }> = ({ label = '正在加载页面内容…' }) => {
  const brand = useBrand();
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className="mx-auto flex min-h-[46vh] max-w-3xl items-center justify-center px-4 py-10"
    >
      <LoadingCard eyebrow={`${brand.name} Route`} detail={label} />
    </div>
  );
};

const AppLoadingScreen: React.FC<{ title: string; detail: string }> = ({ title, detail }) => {
  const brand = useBrand();
  return (
    <div className="relative min-h-screen overflow-hidden bg-[radial-gradient(circle_at_top,_rgba(59,130,246,0.22),_transparent_34%),linear-gradient(180deg,#f8fbff_0%,#eef2ff_55%,#f8fafc_100%)]">
      <div className="absolute inset-0 bg-[linear-gradient(135deg,rgba(255,255,255,0.3)_0%,transparent_52%)]" />
      <div className="relative mx-auto flex min-h-screen max-w-3xl items-center justify-center px-4 py-10">
        <div role="status" aria-live="polite" className="w-full">
          <LoadingCard eyebrow={`${brand.name} Runtime`} title={title} detail={detail} />
        </div>
      </div>
    </div>
  );
};

const NavSlotLoadingBadge: React.FC = () => (
  <div
    role="status"
    aria-label="导航加载中"
    className="flex h-10 w-10 items-center justify-center rounded-2xl border border-slate-200 bg-white/88 text-slate-500 shadow-sm backdrop-blur-xl"
  >
    <SimpleLoadingSpinner size={0.6} />
  </div>
);

const FooterLoadingShell: React.FC = () => {
  const brand = useBrand();
  return (
    <div
      role="status"
      aria-label="底栏加载中"
      className="mx-auto mt-10 flex max-w-7xl items-center justify-center px-4 pb-8"
    >
      <div className="inline-flex items-center gap-3 rounded-full border border-slate-200 bg-white/88 px-4 py-1.5 shadow-sm backdrop-blur-xl">
        <SimpleLoadingSpinner size={0.5} />
        <span className="text-[11px] font-semibold uppercase tracking-[0.26em] text-slate-400">
          {brand.name} Edge
        </span>
      </div>
    </div>
  );
};

const NotFoundPage: React.FC<{ path: string }> = ({ path }) => {
  const handleBack = React.useCallback(() => {
    // 仅在确认上一页是同源（或 SPA 内部导航）时才 back，避免被弹回搜索引擎/外站
    try {
      if (window.history.length > 1) {
        const referrer = document.referrer;
        const isSameOrigin = !referrer || new URL(referrer).origin === window.location.origin;
        if (isSameOrigin) {
          window.history.back();
          return;
        }
      }
    } catch (_) {
      /* 解析失败时按"不安全"处理，直接走兜底 */
    }
    window.location.assign('/');
  }, []);

  return (
    <section className="mx-auto max-w-4xl px-4 py-12 sm:py-20">
      <div className="relative overflow-hidden rounded-2xl border border-slate-200/80 bg-white/92 p-6 shadow-sm backdrop-blur-xl sm:p-10">
        <div className="absolute -right-12 top-0 h-40 w-40 rounded-full bg-[radial-gradient(circle,_rgba(59,130,246,0.22),_transparent_68%)]" />
        <div className="absolute -left-10 bottom-0 h-32 w-32 rounded-full bg-[radial-gradient(circle,_rgba(14,165,233,0.16),_transparent_70%)]" />
        <div className="relative">
          <div className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.28em] text-slate-500">
            404
          </div>
          <h1 className="mt-5 text-3xl font-semibold leading-tight text-slate-900 sm:text-5xl">
            这个入口不存在
          </h1>
          <p className="mt-4 max-w-2xl text-sm leading-7 text-slate-600 sm:text-base">
            链接可能已经失效、地址输入有误，或者这个页面还没有被正式挂载。
          </p>
          <div className="mt-6 rounded-2xl border border-dashed border-slate-200 bg-slate-50/80 px-4 py-3 text-sm text-slate-500">
            当前路径：<code className="break-all font-medium text-slate-700">{path}</code>
          </div>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <button
              type="button"
              onClick={handleBack}
              className="inline-flex items-center justify-center rounded-2xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white transition hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 focus-visible:ring-offset-2"
            >
              返回上一页
            </button>
            <Link
              to="/"
              className="inline-flex items-center justify-center rounded-2xl border border-slate-200 bg-white px-5 py-3 text-sm font-semibold text-slate-700 transition hover:border-slate-300 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 focus-visible:ring-offset-2"
            >
              回到首页
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
};

type AnimatedRouteProps = {
  children: React.ReactNode;
  transition: Transition;
};

const AnimatedRoute: React.FC<AnimatedRouteProps> = ({ children, transition }) => (
  <m.div
    variants={pageVariants}
    initial="initial"
    animate="in"
    exit="out"
    transition={transition}
  >
    {children}
  </m.div>
);

type ProtectedRouteProps = {
  isAllowed: boolean;
  redirectTo: string;
  children: React.ReactNode;
};

const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ isAllowed, redirectTo, children }) => (
  isAllowed ? <>{children}</> : <Navigate to={redirectTo} replace />
);

type AdminRouteProps = {
  userRole?: string;
  redirectTo: string;
  children: React.ReactNode;
};

const AdminRoute: React.FC<AdminRouteProps> = ({ userRole, redirectTo, children }) => (
  <ProtectedRoute isAllowed={isAdminRole(userRole)} redirectTo={redirectTo}>
    {children}
  </ProtectedRoute>
);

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

// 处于"鉴权/注册流程"中时隐藏导航的"立即登录"按钮，避免原地兜圈
const AUTH_FLOW_PATHS = new Set([
  '/welcome',
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/verify-email',
  '/oauth/authorize',
  '/cdn-cgi',
]);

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

  // React 19 文档元数据：路由配置优化，避免每次重新创建
  const routeConfig = React.useMemo(() => ({
    titles: {
      '/': 'Synapse - 综合服务平台',
      '/tts': 'Synapse - 语音合成',
      '/transcribe': 'Synapse - 语音转文本',
      '/welcome': 'Synapse - 欢迎页面',
      '/login': 'Synapse - 登录',
      '/register': 'Synapse - 注册',
      '/auth/linuxdo/callback': 'Synapse - Linux.do 登录',
      '/auth/provider/bind': 'Synapse - 绑定第三方登录',
      '/translate': 'Synapse - 翻译与朗读',
      '/policy': 'Synapse - 服务条款',
      '/api-docs': 'Synapse - API 文档',
      '/fbi-wanted': 'Synapse - FBI通缉犯查询',
      '/lottery': 'Synapse - 抽奖系统',
      '/anti-counterfeit': 'Synapse - 安踏防伪查询',
      '/admin/lottery': 'Synapse - 抽奖管理',
      '/admin/coin-flip': 'Synapse - 硬币翻转记录',
      '/admin/users': 'Synapse - 用户管理',
      '/admin': 'Synapse - 管理后台',
      '/github-billing': 'Synapse - GitHub账单查询',
      '/logshare': 'Synapse - 日志分享',
      '/case-converter': 'Synapse - 大小写转换',
      '/word-count': 'Synapse - 字数统计',
      '/age-calculator': 'Synapse - 年龄计算器',
      '/tianshi': 'Synapse - 天时',
      '/geogebra': 'Synapse - GeoGebra 工作台',
      '/geogebra/share': 'Synapse - GeoGebra 分享',
      '/bilibili-sync': 'Synapse - B 站登录态同步',
      '/pixel': 'Synapse - Pixel 自助折扣链接',
      '/vt-ratios': 'Synapse - v-t 图六个比例',
      '/email-sender': 'Synapse - 邮件发送',
      '/profile': 'Synapse - 个人资料',
      '/outemail': 'Synapse - 外部邮件',
      '/support': 'Synapse - 支持中心',
      '/admin/support': 'Synapse - 支持中心（管理端）',
      '/admin/page-access': 'Synapse - 页面可见性',
      '/modlist': 'Synapse - 模组列表',
      '/smart-human-check': 'Synapse - 智能人机验证',
      '/notification-test': 'Synapse - 通知测试',
      '/cdn-cgi': 'Synapse - Cloudflare 验证',
      '/captcha-verify': 'Synapse - 人机验证',
      '/hcaptcha-verify': 'Synapse - 人机验证',
      '/challenge': 'Synapse - 人机验证',
      '/artifacts': 'NexAI Artifacts',
      '/image-upload': 'Synapse - 图片上传',
      '/librechat': 'Synapse - LibreChat',
      '/tiger-adventure': 'Synapse - 老虎冒险',
      '/coin-flip': 'Synapse - 硬币翻转',
      '/markdown-export': 'Synapse - Markdown导出',
      '/doc-convert': 'Synapse - Markdown 转 Word',
      '/articles': 'Synapse - Markdown 文章',
      '/campus-emergency': 'Synapse - 校园紧急情况',
      '/tamper-detection-demo': 'Synapse - 篡改检测演示',
      '/demo': 'Synapse - 演示中心',
      '/demo/xiaohongshu': 'Synapse - 小红书演示',
      '/demo/meditation': 'Synapse - 冥想应用演示',
      '/demo/music': 'Synapse - 音乐播放器演示',
      '/demo/finance': 'Synapse - 金融应用演示',
      '/store': 'Synapse - 资源商店',
      '/admin/store': 'Synapse - 商店管理',
      '/admin/store/resources': 'Synapse - 资源管理',
      '/admin/store/cdks': 'Synapse - CDK管理',
      '/admin/mobile-token-lineage': 'Synapse - 登录令牌血缘',
      '/admin/policy-consents': 'Synapse - 政策同意记录',
      '/public-shortlink': 'Synapse - 公共短链创建',
    },
    descriptions: {
      '/': 'Synapse综合服务平台，汇集语音合成、文本翻译、资源商店、效率工具与信息查询',
      '/tts': '使用Synapse进行高质量的文本转语音合成',
      '/transcribe': '上传录音即可转写为文字,支持纯文本、带时间线文本与 SRT 字幕三种产物',
      '/translate': '使用 CDict 或 DeepLX 翻译文本，查看音标与词典释义，并朗读原文和译文',
      '/lottery': '参与Synapse抽奖活动，赢取丰厚奖励',
      '/word-count': '精确统计文本字数、字符数、段落数等信息',
      '/age-calculator': '精确计算年龄，支持多种日期格式和时区',
      '/tianshi': '诊断你对中国传统时间文化的真实理解：按误解给出动画补救、知识卡与变式复测',
      '/geogebra': '编写数学脚本、运行交互画布并管理项目',
      '/geogebra/share': '查看 GeoGebra 公开分享的画布',
      '/bilibili-sync': '在设备之间同步 B 站登录态，下载配套浏览器扩展',
      '/pixel': '用卡密提交账号，自助获取折扣链接与绑卡结果',
      '/vt-ratios': '用 v-t 图交互演示初速度为零的匀变速直线运动的六条比例推论',
      '/logshare': '安全分享和查看日志文件，支持加密传输',
      '/artifacts': 'View a shared NexAI Artifact.',
      '/store': '浏览和下载优质资源，提升开发效率',
    }
  }), []);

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
      import('./components/HomeHub');
      import('./components/TtsPage');
      import('./components/MobileNav');
      import('./components/Footer');
      import('./components/WelcomePage');
    });
    return () => cancel(id);
  }, []);

  // Microsoft Clarity 初始化状态
  const [clarityInitialized, setClarityInitialized] = useState(false);

  // Microsoft Clarity 初始化（G9-22：带超时 + 卸载取消）
  useEffect(() => {
    const controller = new AbortController();
    const initializeClarity = async () => {
      if (typeof window === 'undefined') return;

      // 人机验证页不采集：这里的主线程/CPU 要留给 cap PoW 与控件渲染。
      if (isClarityDisabledPath(window.location.pathname)) return;

      try {
        // 先让首帧渲染完，再到空闲时段初始化，避免 Clarity 的脚本求值和首屏抢主线程。
        await afterFirstPaintIdle(1500);
        if (controller.signal.aborted) return;

        // 从后端获取 Clarity 配置
        const response = await fetchWithTimeout(`${getApiBaseUrl()}/api/tts/clarity/config`, {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest'
          },
          credentials: 'include',
          signal: controller.signal,
        });

        if (response.ok) {
          const config = await response.json();

          if (config.enabled && config.projectId) {
            const c = await loadClarity();
            if (c) {
              c.default.init(config.projectId);
              setClarityInitialized(true);
            }
          }
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        console.warn('Failed to initialize Microsoft Clarity:', error);
      }
    };

    initializeClarity();
    return () => controller.abort();
  }, []);
  // 用户状态变化时更新 Clarity 用户标识
  useEffect(() => {
    if (typeof window === 'undefined' || !clarityInitialized || !clarityModule) return;

    try {
      const c = clarityModule.default;
      if (user) {
        // G9-20：只上报匿名 userId，不向第三方遥测传邮箱/邮箱域名等 PII。
        c.identify(
          user.id || user.username || 'unknown-user',
          undefined, // customSessionId
          undefined, // customPageId
          'Synapse User' // friendlyName：保持匿名，不传 username/email
        );

        c.setTag('user_role', user.role || 'user');
        c.setTag('user_status', 'logged_in');
      } else {
        c.identify('anonymous-user');
        c.setTag('user_status', 'anonymous');
      }
    } catch (error) {
      console.warn('Failed to update Clarity user identification:', error);
    }
  }, [user, clarityInitialized]);

  // 路由变化时设置页面标签
  useEffect(() => {
    if (typeof window === 'undefined' || !clarityInitialized || !clarityModule) return;

    try {
      const c = clarityModule.default;
      const routePath = location.pathname;
      const routeName = routePath === '/' ? 'home' : routePath.replace(/^\//, '').replace(/\//g, '_');

      c.setTag('current_route', routeName);
      c.setTag('route_path', routePath);

      if (routePath.startsWith('/admin')) {
        c.setTag('page_type', 'admin');
      } else if (routePath === '/welcome') {
        c.setTag('page_type', 'auth');
      } else if (routePath === '/') {
        c.setTag('page_type', 'main_app');
      } else {
        c.setTag('page_type', 'feature');
      }
    } catch (error) {
      console.warn('Failed to set Clarity route tags:', error);
    }
  }, [location.pathname, clarityInitialized]);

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

  // 公告弹窗相关状态
  const [announcement, setAnnouncement] = useState<{ content: string; format: 'markdown' | 'html'; updatedAt: string } | null>(null);
  const [showAnnouncement, setShowAnnouncement] = useState(false);
  // 公告hash
  const [announcementHash, setAnnouncementHash] = useState('');

  // 公告弹窗关闭逻辑（G9-22：带超时 + 卸载取消）
  useEffect(() => {
    const controller = new AbortController();
    // 获取公告内容
    const fetchAnnouncement = async () => {
      try {
        const res = await fetchWithTimeout(getApiBaseUrl() + '/api/admin/announcement', {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest'
          },
          credentials: 'include',
          signal: controller.signal,
        });

        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }

        const data = await res.json();

        // 验证响应数据结构
        if (data &&
          typeof data === 'object' &&
          data.success &&
          data.announcement &&
          typeof data.announcement === 'object' &&
          data.announcement.content &&
          typeof data.announcement.content === 'string') {

          // 限制内容长度，防止过大的内容影响性能
          const maxContentLength = 10000; // 10KB
          const content = data.announcement.content.length > maxContentLength
            ? data.announcement.content.substring(0, maxContentLength) + '...'
            : data.announcement.content;

          setAnnouncement({
            content: content,
            format: data.announcement.format === 'html' ? 'html' : 'markdown',
            updatedAt: data.announcement.updatedAt || ''
          });

          // 计算hash
          const hash = md5(content + (data.announcement.updatedAt || ''));
          setAnnouncementHash(hash);
        } else {
          setAnnouncement(null);
          setAnnouncementHash('');
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error('公告获取失败:', error);
        setAnnouncement(null);
        setAnnouncementHash('');
      }
    };
    fetchAnnouncement();
    return () => controller.abort();
  }, []);

  // 判断是否需要弹窗
  useEffect(() => {
    if (!announcement || !announcementHash) return;

    const key = `announcement_closed_${announcementHash}`;
    let closeInfo: string | null = null;

    try {
      closeInfo = localStorage.getItem(key);
    } catch (error) {
      console.error('localStorage访问失败:', error);
      setShowAnnouncement(true);
      return;
    }

    if (!closeInfo) {
      setShowAnnouncement(true);
      return;
    }

    try {
      const info = JSON.parse(closeInfo);

      // 验证数据结构
      if (!info || typeof info !== 'object') {
        setShowAnnouncement(true);
        return;
      }

      if (info.type === 'permanent') {
        setShowAnnouncement(false);
      } else if (info.type === 'date' && typeof info.date === 'string') {
        const today = new Date().toISOString().slice(0, 10);
        if (info.date !== today) {
          setShowAnnouncement(true);
        } else {
          setShowAnnouncement(false);
        }
      } else {
        setShowAnnouncement(true);
      }
    } catch (error) {
      console.error('公告关闭信息解析失败:', error);
      setShowAnnouncement(true);
    }
  }, [announcement, announcementHash]);

  // 公告弹窗关闭操作
  const handleCloseAnnouncement = () => {
    setShowAnnouncement(false);
  };

  const handleCloseToday = () => {
    if (!announcementHash) return;
    try {
      const today = new Date().toISOString().slice(0, 10);
      const closeInfo = JSON.stringify({ type: 'date', date: today });
      localStorage.setItem(`announcement_closed_${announcementHash}`, closeInfo);
      setShowAnnouncement(false);
    } catch (error) {
      console.error('保存公告关闭信息失败:', error);
      setShowAnnouncement(false);
    }
  };

  const handleCloseForever = () => {
    if (!announcementHash) return;
    try {
      const closeInfo = JSON.stringify({ type: 'permanent' });
      localStorage.setItem(`announcement_closed_${announcementHash}`, closeInfo);
      setShowAnnouncement(false);
    } catch (error) {
      console.error('保存公告关闭信息失败:', error);
      setShowAnnouncement(false);
    }
  };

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

// ErrorBoundary 组件
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { hasError: boolean, error?: Error }> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(error: Error) {
    // 记录错误但不暴露敏感信息
    console.error('React Error Boundary caught an error:', error);
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    // 可以在这里发送错误报告到监控服务
    console.error('Error caught by boundary:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white/80 p-8 shadow-sm backdrop-blur-xl">
            <div className="w-20 h-20 mx-auto mb-6 bg-rose-50 rounded-2xl flex items-center justify-center">
              <svg className="w-12 h-12 text-rose-500" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
            </div>
            <h2 className="text-2xl font-semibold text-center text-slate-900 mb-4">页面加载失败</h2>
            <p className="text-slate-600 text-center mb-8">抱歉，页面出现了一些问题。请尝试刷新页面或稍后重试。</p>
            <button
              type="button"
              onClick={() => {
                try {
                  window.location.reload();
                } catch (error) {
                  console.error('页面刷新失败:', error);
                  this.setState({ hasError: false });
                }
              }}
              className={cn(studioPrimaryButtonClassName, "w-full")}
            >
              刷新页面
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// 包装 App 组件以使用 useLocation
const AppWithRouter: React.FC = () => (
  <ErrorBoundary>
    <Router>
      <App />
    </Router>
  </ErrorBoundary>
);

export default AppWithRouter;

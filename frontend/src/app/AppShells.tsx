import React from 'react';
import { m, type Transition } from 'framer-motion';
import { Navigate, Link } from 'react-router-dom';
import { SimpleLoadingSpinner } from '../components/shared/LoadingSpinner';
import { useBrand } from '../utils/brand';
import { isAdminRole } from '../utils/rbac';
import { pageVariants } from './routeConfig';

const LOADING_CARD_CLASS =
  'w-full rounded-2xl border border-slate-200 bg-white/88 px-6 py-8 text-center shadow-sm backdrop-blur-xl';
const LOADING_BADGE_CLASS =
  'mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-500';
const LOADING_EYEBROW_CLASS =
  'mt-5 text-sm font-semibold uppercase tracking-[0.26em] text-slate-400';

export const LoadingCard: React.FC<{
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

export const RouteLoadingShell: React.FC<{ label?: string }> = ({ label = '正在加载页面内容…' }) => {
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

export const AppLoadingScreen: React.FC<{ title: string; detail: string }> = ({ title, detail }) => {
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

export const NavSlotLoadingBadge: React.FC = () => (
  <div
    role="status"
    aria-label="导航加载中"
    className="flex h-10 w-10 items-center justify-center rounded-2xl border border-slate-200 bg-white/88 text-slate-500 shadow-sm backdrop-blur-xl"
  >
    <SimpleLoadingSpinner size={0.6} />
  </div>
);

export const FooterLoadingShell: React.FC = () => {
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

export const NotFoundPage: React.FC<{ path: string }> = ({ path }) => {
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

export type AnimatedRouteProps = {
  children: React.ReactNode;
  transition: Transition;
};

export const AnimatedRoute: React.FC<AnimatedRouteProps> = ({ children, transition }) => (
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

export type ProtectedRouteProps = {
  isAllowed: boolean;
  redirectTo: string;
  children: React.ReactNode;
};

export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ isAllowed, redirectTo, children }) => (
  isAllowed ? <>{children}</> : <Navigate to={redirectTo} replace />
);

export type AdminRouteProps = {
  userRole?: string;
  redirectTo: string;
  children: React.ReactNode;
};

export const AdminRoute: React.FC<AdminRouteProps> = ({ userRole, redirectTo, children }) => (
  <ProtectedRoute isAllowed={isAdminRole(userRole)} redirectTo={redirectTo}>
    {children}
  </ProtectedRoute>
);

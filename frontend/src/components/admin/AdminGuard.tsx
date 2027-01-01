import React, { useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';

import { getApiBaseUrl } from '@/api/api';
import { useAuth } from '@/hooks/useAuth';
import { isAdminRole } from '@/utils/rbac';
import {
  hasFreshVerify,
  rememberVerify,
  resetAdminVerifyCache,
  VERIFY_TTL_MS,
} from '@/utils/adminVerifyCache';
import { SimpleLoadingSpinner } from '@/components/shared/LoadingSpinner';
import { InfoPanel, InfoPrimaryButton, InfoQueryShell } from '@/components/studioTheme';
import { useSecuritySession } from '@/hooks/useSecuritySession';
import { useLocation } from 'react-router-dom';
import { getAdminNavGroups } from '@/navigation/navConfig';
import { resolveActiveAdminItem } from '@/navigation/adminNavIndex';
import { SecurityGate } from './SecurityGate';
import { useNotification } from '@/components/shared/Notification';
import { FaShieldAlt, FaExclamationCircle } from 'react-icons/fa';

type AdminGuardProps = {
  children: React.ReactNode;
};

export { resetAdminVerifyCache };

const VERIFY_TIMEOUT_MS = 8000;

async function postVerifyAccess(
  userId?: string,
  username?: string,
  role?: string,
  signal?: AbortSignal,
): Promise<Response> {
  return fetch(`${getApiBaseUrl()}/api/admin/verify-access`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ userId, username, role }),
    signal,
  });
}

/**
 * Shared admin access gate for every `/admin/*` route.
 *
 * Extracts the multi-layer verification previously embedded in
 * `AdminDashboard.tsx` (role check + `/api/admin/verify-access` + 5-min poll)
 * so the hub and every module page reuse one guard.
 */
export const AdminGuard: React.FC<AdminGuardProps> = ({ children }) => {
  const { user, loading } = useAuth();
  const { setNotification } = useNotification();
  const navigate = useNavigate();
  const cachedOk = hasFreshVerify(user?.id);
  const { isActive: securitySessionActive } = useSecuritySession();
  // 用导航里的中文名当标题，比「进入管理后台前请先验证身份」更具体；命中不到时回退为空。
  const { pathname } = useLocation();
  const pageLabel = React.useMemo(() => {
    try {
      const groups = getAdminNavGroups({
        isAdmin: isAdminRole(user?.role),
        isSuperAdmin: user?.role === 'superadmin',
        canUseTranslation: user?.isTranslationEnabled !== false,
        grantedAdminPages: [],
      });
      return resolveActiveAdminItem(pathname, groups)?.title ?? '';
    } catch {
      return '';
    }
  }, [pathname, user?.role, user?.isTranslationEnabled]);
  const [isAuthorized, setIsAuthorized] = useState(cachedOk);
  const [isLoading, setIsLoading] = useState(!cachedOk);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), VERIFY_TIMEOUT_MS);

    const verifyAdminAccess = async () => {
      try {
        if (loading) return;

        if (!user) {
          setVerifyError(null);
          setNotification({ message: '请先登录', type: 'warning' });
          navigate('/login');
          return;
        }

        if (!isAdminRole(user.role)) {
          setVerifyError(null);
          setNotification({
            message: '权限不足，仅限管理员访问',
            type: 'error',
          });
          navigate('/');
          return;
        }

        // Skip full-page loader when we verified this admin recently.
        if (hasFreshVerify(user.id)) {
          if (!cancelled) {
            setIsAuthorized(true);
            setIsLoading(false);
            setVerifyError(null);
          }
          return;
        }

        if (!cancelled) setIsLoading(true);

        const response = await postVerifyAccess(
          user.id,
          user.username,
          user.role,
          controller.signal,
        );
        if (cancelled) return;

        if (response.status === 401 || response.status === 403) {
          resetAdminVerifyCache();
          setNotification({
            message: '权限验证失败，请重新登录',
            type: 'error',
          });
          navigate('/login');
          return;
        }

        if (!response.ok) {
          setVerifyError('权限服务暂时不可用，请稍后重试');
          return;
        }

        const result = await response.json();
        if (!result.success) {
          setVerifyError(result.message || '权限验证失败，请稍后重试');
          return;
        }

        rememberVerify(user.id);
        setVerifyError(null);
        if (!cancelled) setIsAuthorized(true);
      } catch (error) {
        if (cancelled) return;
        if (controller.signal.aborted) {
          console.warn('[AdminGuard] 权限验证超时:', error);
          setVerifyError('权限验证超时，请检查网络后重试');
          return;
        }
        console.error('[AdminGuard] 权限验证失败:', error);
        setVerifyError('网络异常，无法连接权限服务');
      } finally {
        if (!cancelled) {
          setIsLoading(false);
          window.clearTimeout(timer);
        }
      }
    };

    void verifyAdminAccess();

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [loading, user, navigate, setNotification, retryTick]);

  // Re-check periodically while authorized. On a transient network/backend
  // failure, back off exponentially instead of silently retrying at the same
  // cadence (G11-09); on HTTP non-2xx clear the soft-cache and bounce to login.
  useEffect(() => {
    if (!isAuthorized) return undefined;

    let cancelled = false;
    let timer: number;
    let consecutiveFailures = 0;
    const MAX_BACKOFF_MS = VERIFY_TTL_MS * 4; // 封顶 20 分钟

    const scheduleNext = (delayMs: number) => {
      if (cancelled) return;
      timer = window.setTimeout(async () => {
        if (cancelled) return;
        const controller = new AbortController();
        const ptimer = window.setTimeout(() => controller.abort(), VERIFY_TIMEOUT_MS);
        try {
          const response = await postVerifyAccess(
            user?.id,
            user?.username,
            user?.role,
            controller.signal,
          );
          if (cancelled) return;

          if (!response.ok) {
            resetAdminVerifyCache();
            setNotification({
              message: '权限已失效，请重新登录',
              type: 'warning',
            });
            navigate('/login');
            return;
          }

          if (user?.id) rememberVerify(user.id);
          consecutiveFailures = 0;
          scheduleNext(VERIFY_TTL_MS);
        } catch (error) {
          console.error('[AdminGuard] 定期权限检查失败:', error);
          consecutiveFailures += 1;
          const backoffMs = Math.min(
            VERIFY_TTL_MS * 2 ** (consecutiveFailures - 1),
            MAX_BACKOFF_MS,
          );
          setNotification({
            message: '权限复查暂时失败，将自动重试',
            type: 'warning',
          });
          scheduleNext(backoffMs);
        } finally {
          window.clearTimeout(ptimer);
        }
      }, delayMs);
    };

    scheduleNext(VERIFY_TTL_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isAuthorized, user, navigate, setNotification]);

  if (loading || isLoading) {
    return (
      <InfoQueryShell>
        <InfoPanel>
          <div className='flex min-h-[360px] items-center justify-center'>
            <div className='text-center'>
              <div className='mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-500'>
                <SimpleLoadingSpinner size={0.75} />
              </div>
              <div className='mt-5 text-sm font-semibold uppercase tracking-[0.26em] text-slate-400'>
                Admin Access
              </div>
              <p className='mt-3 text-sm leading-7 text-slate-600'>
                正在验证管理员权限...
              </p>
            </div>
          </div>
        </InfoPanel>
      </InfoQueryShell>
    );
  }

  if (verifyError && !isAuthorized) {
    return (
      <InfoQueryShell>
        <InfoPanel className='border-amber-100'>
          <div className='flex min-h-[360px] items-center justify-center'>
            <div className='max-w-md text-center'>
              <div className='mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-700 ring-1 ring-amber-100'>
                <FaExclamationCircle className='h-6 w-6' />
              </div>
              <div className='mt-5 text-sm font-semibold uppercase tracking-[0.26em] text-slate-400'>
                Admin Access
              </div>
              <h2 className='mt-3 text-2xl font-semibold text-slate-900'>
                权限验证失败
              </h2>
              <p className='mt-3 text-sm leading-7 text-slate-600'>
                {verifyError}
              </p>
              <InfoPrimaryButton
                className='mt-6'
                onClick={() => {
                  setVerifyError(null);
                  setRetryTick((v) => v + 1);
                }}
              >
                重试
              </InfoPrimaryButton>
            </div>
          </div>
        </InfoPanel>
      </InfoQueryShell>
    );
  }

  if (!isAuthorized) {
    return (
      <InfoQueryShell>
        <InfoPanel className='border-rose-100'>
          <div className='flex min-h-[360px] items-center justify-center'>
            <div className='max-w-md text-center'>
              <div className='mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-50 text-rose-700 ring-1 ring-rose-100'>
                <FaShieldAlt className='h-6 w-6' />
              </div>
              <div className='mt-5 text-sm font-semibold uppercase tracking-[0.26em] text-slate-400'>
                Access Denied
              </div>
              <h2 className='mt-3 text-2xl font-semibold text-slate-900'>
                访问被拒绝
              </h2>
              <p className='mt-3 text-sm leading-7 text-slate-600'>
                您没有权限访问管理后台。
              </p>
              <InfoPrimaryButton className='mt-6' onClick={() => navigate('/')}>
                返回首页
              </InfoPrimaryButton>
            </div>
          </div>
        </InfoPanel>
      </InfoQueryShell>
    );
  }

  // 管理端统一安全会话门禁（RC-32 / RC-41）：角色与页面授权通过之后，还要有一次二次验证。
  // 放在这里而不是每个页面各写一遍：`/admin/*` 全部经 AdminGuard，新增页面自动受保护；
  // 验证之前**不挂载**子页面，因此环境变量、密钥、导出按钮这类内容不会被渲染、也不会各自发请求。
  // 后端在同一批端点上有 requireAdminSecuritySession 兜底，这里只是把验证提前到用户眼前。
  if (!securitySessionActive) {
    return (
      <InfoQueryShell>
        <SecurityGate
          title={`进入${pageLabel ? `「${pageLabel}」` : '管理后台'}前请先验证身份`}
          description="管理端包含密钥、用户数据与系统开关。验证一次后会复用同一枚安全会话（几分钟内有效），验证前不会加载任何管理数据。"
        />
      </InfoQueryShell>
    );
  }

  return <>{children}</>;
};

/**
 * Convenience wrapper that redirects non-admins via the shared guard.
 * Prefer nesting routes under `<Route element={<AdminGuard>...</AdminGuard>}>`.
 */
export const RequireAdmin: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to='/login' replace />;
  if (!isAdminRole(user.role)) return <Navigate to='/' replace />;
  return <AdminGuard>{children}</AdminGuard>;
};

export default AdminGuard;

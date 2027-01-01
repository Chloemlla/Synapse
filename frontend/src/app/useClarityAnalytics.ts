import { useState, useEffect } from 'react';
import getApiBaseUrl from '../api';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { afterFirstPaintIdle } from '../utils/scheduleAfterPaint';
import { isClarityDisabledPath } from './routeConfig';

// 动态导入 clarity 以减少主 bundle 体积，避免与 FirstVisitVerification 的动态导入冲突
// 性能：只在非验证类页面启用。Clarity 的脚本求值 + 会话回放采集会占用主线程
// （trace 实测 124 ms）+ 持续产生逐帧 DOM 变更，和 /captcha-verify 的 cap PoW 直接抢 CPU。
// 见 docs/perf/2026-10-01-captcha-verify-trace-analysis.md。
let clarityModule: typeof import('@microsoft/clarity') | null = null;
const loadClarity = async () => {
  if (!clarityModule) {
    try {
      clarityModule = await import('@microsoft/clarity');
    } catch (_) {
      /* ignore */
    }
  }
  return clarityModule;
};

type ClarityUser = {
  id?: string;
  username?: string;
  role?: string;
} | null | undefined;

export function useClarityAnalytics(user: ClarityUser, pathname: string) {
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
            'X-Requested-With': 'XMLHttpRequest',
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
          'Synapse User', // friendlyName：保持匿名，不传 username/email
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
      const routeName = pathname === '/' ? 'home' : pathname.replace(/^\//, '').replace(/\//g, '_');

      c.setTag('current_route', routeName);
      c.setTag('route_path', pathname);

      if (pathname.startsWith('/admin')) {
        c.setTag('page_type', 'admin');
      } else if (pathname === '/welcome') {
        c.setTag('page_type', 'auth');
      } else if (pathname === '/') {
        c.setTag('page_type', 'main_app');
      } else {
        c.setTag('page_type', 'feature');
      }
    } catch (error) {
      console.warn('Failed to set Clarity route tags:', error);
    }
  }, [pathname, clarityInitialized]);
}

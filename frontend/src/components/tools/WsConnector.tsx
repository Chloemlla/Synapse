import { useCallback, useEffect, useRef, useState } from 'react';
import { useWsNotifications } from '../../hooks/useWsNotifications';
import { useReducedMotion } from '../../hooks/useReducedMotion';

const COLLISION_INSET = 4;
const MOBILE_VIEWPORT_WIDTH = 640;
// G12-03：碰撞检测改为 200ms 去抖，而不是每帧（rAF）跑一次
const CHECK_DEBOUNCE_MS = 200;

// PERF-10：后台标签页里 WS 推送仍会改 DOM，触发 observer 去跑 elementsFromPoint +
// getComputedStyle，而这些结果没人看得到。隐藏期间直接不排期，回到前台时补一次。
const isDocumentHidden = (): boolean =>
  typeof document !== "undefined" && document.visibilityState === "hidden";

function isHiddenByStyle(element: Element) {
  const style = window.getComputedStyle(element);
  return style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0;
}

function isImportantPageControl(element: Element) {
  if (element instanceof HTMLHtmlElement || element instanceof HTMLBodyElement) return false;
  if (isHiddenByStyle(element)) return false;

  const candidate = element.closest(
    [
      'button',
      'a[href]',
      'input',
      'select',
      'textarea',
      '[role="button"]',
      '[role="link"]',
      '[role="dialog"]',
      '[role="menu"]',
      '[role="navigation"]',
      '[role="tablist"]',
      '[role="toolbar"]',
      '.Toastify',
      '.Toastify__toast',
    ].join(','),
  ) ?? element;

  if (candidate instanceof HTMLHtmlElement || candidate instanceof HTMLBodyElement) return false;
  if (isHiddenByStyle(candidate)) return false;

  const rect = candidate.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return false;

  const style = window.getComputedStyle(candidate);
  const isFloatingLayer = style.position === 'fixed' || style.position === 'sticky';
  const isInteractive = candidate.matches(
    'button,a[href],input,select,textarea,[role="button"],[role="link"],[role="menu"],[role="navigation"],[role="tablist"],[role="toolbar"]',
  );
  const isDialogOrToast = candidate.matches('[role="dialog"],.Toastify,.Toastify__toast');
  const isNarrowScreenBottomControl =
    window.innerWidth <= MOBILE_VIEWPORT_WIDTH &&
    rect.bottom > window.innerHeight - 96 &&
    rect.right > window.innerWidth - 96;

  return isFloatingLayer || isInteractive || isDialogOrToast || isNarrowScreenBottomControl;
}

function getSamplePoints(rect: DOMRect) {
  const left = rect.left + COLLISION_INSET;
  const right = rect.right - COLLISION_INSET;
  const top = rect.top + COLLISION_INSET;
  const bottom = rect.bottom - COLLISION_INSET;
  const centerX = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;

  return [
    [centerX, centerY],
    [left, top],
    [right, top],
    [left, bottom],
    [right, bottom],
  ] as const;
}

/**
 * WebSocket 连接指示器组件。
 * 在页面右下角显示连接状态圆点。
 */
export default function WsConnector() {
  const { connected, reconnectLimitReached, connect } = useWsNotifications();
  const reducedMotion = useReducedMotion();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const checkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [shouldFadeOut, setShouldFadeOut] = useState(false);

  const checkIfCoveringPageControl = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;

    const rect = root.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    // G12-03：根节点常驻 pointer-events-none（纯指示器），
    // 不再临时改 root.style.pointerEvents，从根上消除「自身写 style 触发自身 observer」的自碰撞循环。
    const coveringPageControl = getSamplePoints(rect).some(([x, y]) => {
      const stack = document.elementsFromPoint(x, y);
      return stack.some((element) => {
        if (root.contains(element)) return false;
        return isImportantPageControl(element);
      });
    });
    setShouldFadeOut((current) => (current === coveringPageControl ? current : coveringPageControl));
  }, []);

  const scheduleCheck = useCallback(() => {
    // PERF-10: 隐藏标签页不排期；visibilitychange 回前台时会补排一次。
    if (isDocumentHidden()) return;
    if (checkTimerRef.current !== null) return;
    checkTimerRef.current = setTimeout(() => {
      checkTimerRef.current = null;
      checkIfCoveringPageControl();
    }, CHECK_DEBOUNCE_MS);
  }, [checkIfCoveringPageControl]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (!isDocumentHidden()) scheduleCheck();
    };

    scheduleCheck();

    const viewport = window.visualViewport;
    const observer = new MutationObserver(scheduleCheck);
    const resizeObserver = new ResizeObserver(scheduleCheck);

    observer.observe(document.body, {
      attributes: true,
      childList: true,
      subtree: true,
      attributeFilter: ['class', 'hidden', 'aria-hidden'],
    });
    if (rootRef.current) resizeObserver.observe(rootRef.current);

    window.addEventListener('resize', scheduleCheck);
    window.addEventListener('scroll', scheduleCheck, true);
    document.addEventListener('visibilitychange', onVisibilityChange);
    viewport?.addEventListener('resize', scheduleCheck);
    viewport?.addEventListener('scroll', scheduleCheck);

    return () => {
      if (checkTimerRef.current !== null) {
        clearTimeout(checkTimerRef.current);
        checkTimerRef.current = null;
      }
      observer.disconnect();
      resizeObserver.disconnect();
      window.removeEventListener('resize', scheduleCheck);
      window.removeEventListener('scroll', scheduleCheck, true);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      viewport?.removeEventListener('resize', scheduleCheck);
      viewport?.removeEventListener('scroll', scheduleCheck);
    };
  }, [scheduleCheck]);

  return (
    <div
      ref={rootRef}
      className={`pointer-events-none fixed bottom-4 right-4 z-50 transition-all duration-300 max-sm:bottom-2 max-sm:right-2 ${
        shouldFadeOut ? 'scale-95 opacity-0' : 'opacity-100'
      }`}
      aria-hidden={shouldFadeOut}
    >
      <div className="flex items-center gap-2">
        {/* F5-33：断线不能只靠灰点表达，且重连耗尽后必须给出手动重连入口 */}
        {!connected && (
          <button
            type="button"
            onClick={() => connect()}
            className="pointer-events-auto min-h-11 rounded-full border border-slate-300 bg-white/95 px-3 text-xs font-semibold text-slate-700 shadow-lg transition hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
          >
            {reconnectLimitReached ? '实时通知已断开，点击重新连接' : '正在重连实时通知，可点击立即重试'}
          </button>
        )}
        <div
          className={`h-10 w-10 rounded-full shadow-lg flex items-center justify-center transition-colors ${
            connected
              ? 'bg-emerald-500'
              : 'bg-slate-400'
          }`}
          title={connected ? '实时通知已连接' : '实时通知未连接'}
          aria-label={connected ? '实时通知已连接' : '实时通知未连接'}
        >
          {/* 循环脉冲在 reduced motion 下停用，避免持续动效 */}
          <div className={`w-3 h-3 rounded-full ${connected ? 'bg-white/90' : 'bg-slate-200'} ${connected && !reducedMotion ? 'animate-pulse' : ''}`} />
        </div>
      </div>
    </div>
  );
}

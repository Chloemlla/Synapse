import { getSecuritySessionToken } from '../hooks/useSecuritySession';
import { getApiBaseUrl } from './api';

/**
 * 带安全会话的 `fetch`。
 *
 * 管理端与其它「二次验证」保护的接口要求 `x-verification-token`：
 * 共享的 axios 实例（`api.ts`）会自动附带，但直接用原生 `fetch` 的组件不会——
 * 现象是「页面能打开、点保存却 403」，而错误文案只说「安全会话无效」，从调用点完全看不出是漏了请求头。
 *
 * 只对**本服务的 API** 附带令牌：传入外部 URL 时原样透传，避免把令牌发给第三方。
 * 判断依据是「同源，或 URL 以 API 基址开头」，其余一律按外部处理。
 */
function isOwnApiUrl(input: string | URL): boolean {
  const raw = typeof input === 'string' ? input : input.toString();
  try {
    const base = getApiBaseUrl();
    if (raw.startsWith('/')) return true; // 站内相对路径
    const target = new URL(raw, typeof window === 'undefined' ? undefined : window.location.origin);
    const apiBase = new URL(base, typeof window === 'undefined' ? undefined : window.location.origin);
    return target.origin === apiBase.origin;
  } catch {
    return false;
  }
}

export function secureFetch(input: string | URL, init?: RequestInit): Promise<Response> {
  const token = getSecuritySessionToken();
  if (!token || !isOwnApiUrl(input)) return fetch(input, init);

  const headers = new Headers(init?.headers || {});
  if (!headers.has('x-verification-token')) headers.set('x-verification-token', token);
  return fetch(input, { ...init, headers });
}

export default secureFetch;

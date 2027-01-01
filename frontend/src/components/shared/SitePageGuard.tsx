import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { FaLock, FaShieldAlt } from 'react-icons/fa';
import { useAuth } from '../../hooks/useAuth';
import { usePageAccess } from '../../hooks/usePageAccess';
import { InfoPanel, InfoQueryShell, studioPrimaryButtonClassName } from '../studioTheme';

/**
 * 站点页面深链守卫。
 *
 * 侧栏与移动端导航只负责「不显示入口」；直接粘 URL 仍然能进页面，所以这里再挡一层：
 * 当前路径命中受管页面、而该账号的可见集合里没有它时，渲染一张说明页，**不挂载页面组件**。
 * 不挂载是关键——页面一旦挂载就会各自发请求，遮罩拦不住它们。
 *
 * 判定口径：
 *  - 未登录 / 配置未拿到 → 放行（登录流程与匿名页各自有自己的守卫，配置抖动也不该白屏）；
 *  - 未登记的路径 → 放行（管理端 `/admin/*` 由 AdminGuard + 后端页面授权管）；
 *  - 只有「明确不在可见集合」时拒绝。后端接口侧另有同一套判定。
 */
export const SitePageGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const { visiblePaths, registryPaths, disabledPaths } = usePageAccess();

  if (!user || !registryPaths || !visiblePaths) return <>{children}</>;

  const matched = registryPaths.filter((path) => pathname === path || pathname.startsWith(`${path}/`));
  if (matched.length === 0) return <>{children}</>;
  if (matched.some((path) => visiblePaths.includes(path))) return <>{children}</>;

  // 「整页下线」与「没授权给这个账号」是两回事：前者谁都没有（超管除外），
  // 后者找管理员开一下就能用。分开说，用户才知道下一步该做什么。
  const offline = matched.some((path) => disabledPaths.includes(path));

  return (
    <InfoQueryShell>
      <InfoPanel className="border-amber-200 bg-amber-50/60">
        <div className="mx-auto max-w-lg py-12 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-200 bg-white/80 text-amber-700">
            <FaLock className="h-5 w-5" aria-hidden />
          </div>
          <h1 className="mt-5 text-xl font-semibold text-slate-900">
            {offline ? '这个功能已暂停对外开放' : '这个页面当前没有开给这个账号'}
          </h1>
          <p className="mt-2 break-words text-sm leading-6 text-slate-600">
            {offline
              ? '管理员暂时下线了这个页面，稍后再来或联系管理员了解恢复时间。'
              : '还没有授予当前角色这个页面，需要的话请联系管理员开通。'}
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            <Link to="/" className={studioPrimaryButtonClassName}>
              <FaShieldAlt className="h-3.5 w-3.5" aria-hidden />
              回到首页
            </Link>
          </div>
        </div>
      </InfoPanel>
    </InfoQueryShell>
  );
};

export default SitePageGuard;

import type { Request, Response } from "express";
import { resolveSitePageForApiPath, isSiteGateExempt } from "../config/sitePages";
import { checkApiPageAccess } from "../services/admin/pageAccessConfigService";

/**
 * 站点页面权限的**请求侧**执行点。
 *
 * 为什么挂在认证中间件里（`authenticateToken` / `authMiddlewareV2`）：本仓没有全局认证层，
 * JWT 是路由级中间件；只有那里既拿得到 `req.user`，又位于业务处理器之前。
 * 在这里拦下，页面被下线/收回后即使有人用旧书签直接打接口也拿不到数据。
 *
 * 判定范围刻意收窄：
 *  - 只处理 `/api/**`，且跳过 `/api/admin/**`（管理端另有一套页面授权 + 安全会话）；
 *  - 跳过登录、会话、自助资料、健康检查等「没有就不成站点」的路径（`SITE_GATE_EXEMPT_PREFIXES`）；
 *  - 只有登记了 `apiPrefixes` 的页面才会命中，公开接口与页面共用同一前缀的（商店、政策等）不会被误伤。
 */
export async function enforceSitePageAccess(req: Request, res: Response): Promise<boolean> {
  const user = (req as Request & { user?: { id?: string; role?: string } }).user;
  if (!user?.id) return false;

  const pathname = `${req.baseUrl || ""}${req.path || ""}` || req.path || "";
  if (!pathname.startsWith("/api/")) return false;
  if (pathname === "/api/admin" || pathname.startsWith("/api/admin/")) return false;
  if (!resolveSitePageForApiPath(pathname)) return false;
  if (isSiteGateExempt(pathname)) return false;

  try {
    const denied = await checkApiPageAccess(pathname, { id: user.id, role: user.role });
    if (!denied) return false;

    const offline = denied.reason === "offline";
    res.status(403).json({
      error: offline ? "该功能已暂停对外开放" : "当前账号没有该功能的访问权限",
      // 稳定 code：前端据此区分「下线」与「没授权」，不要靠文案匹配。
      code: offline ? "PAGE_OFFLINE" : "PAGE_ACCESS_DENIED",
      pageKey: denied.pageKey,
    });
    return true;
  } catch {
    // 判定本身失败时放行：配置读取已有「读不到用默认值」的兜底，这里再抛异常只会变成整站 500。
    return false;
  }
}

export default enforceSitePageAccess;

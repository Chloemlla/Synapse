import type { NextFunction, Request, Response } from "express";
import { isAdminAnyRolePath, isAdminUserSelfServicePath } from "./adminScope";
import { requireSecuritySession } from "../utils/securitySession";

/**
 * `/api/admin` 子树的**统一**安全会话门禁（RC-32 / RC-41 的收口）。
 *
 * 为什么放在挂载层而不是每个路由各写一遍：
 * - 管理端有近两百个端点，逐个 `requireSecuritySession` 的结局是「新加的漏了」——
 *   而漏掉的往往是刚上线的密钥/导出类端点，正好是最该挡的那类；
 * - 这里的判据是**默认拒绝**：除了「建立会话」与「确认自己是不是管理员」这两类自检端点，
 *   一律要求已建立安全会话。新增管理端点无需记得加守卫就自动受保护。
 *
 * 放行的三类（都是「没有会话也必须能用」的）：
 * 1. `OPTIONS` 预检：浏览器预检不带自定义请求头，拦掉会让真实请求根本发不出去；
 * 2. 用户自助端点（`/api/admin/user/profile|avatar|fingerprint`）：它们属于登录用户自己的资料，
 *    不是管理面；其中 `/user/profile/verify` 正是**建立安全会话的入口**，拦了谁都进不来；
 * 3. 只要求管理员身份的自检端点（`/api/admin/verify-access`、`/api/admin/admin-scope/me`）：
 *    它们决定「导航上能看到哪些页面」，本身不带出任何业务数据。
 *
 * 与页面授权的关系：本守卫挂在 `adminAuthMiddleware`（含 `requireAdminScope`）**之后**，
 * 因此顺序是「是不是管理员 → 有没有这一页的授权 → 有没有安全会话」。先判身份与授权，
 * 可以让「不该看见这页的人」拿到的仍是权限错误，而不是「验证一下就能看」的暗示。
 */
export async function requireAdminSecuritySession(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (req.method === "OPTIONS") {
    next();
    return;
  }

  const fullPath = `${req.baseUrl || ""}${req.path || ""}`;
  if (isAdminUserSelfServicePath(fullPath) || isAdminAnyRolePath(fullPath)) {
    next();
    return;
  }

  await requireSecuritySession(req, res, next);
}

export default requireAdminSecuritySession;

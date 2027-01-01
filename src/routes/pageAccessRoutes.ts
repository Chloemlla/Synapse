import { Router } from "express";
import type { Request, Response } from "express";
import { authenticateToken } from "../middleware/authenticateToken";
import { pageAccessLimiter } from "../middleware/routeLimiters";
import { getPageAccessConfig, resolveSitePagesForAccount } from "../services/admin/pageAccessConfigService";
import { SITE_PAGES } from "../config/sitePages";

/**
 * 当前账号的页面可见性（`GET /api/page-access/me`）。
 *
 * 任何已登录用户都能读自己的这一份：前端侧栏、移动端导航与路由守卫都靠它决定
 * 「这一页要不要出现 / 能不能进」。返回的是页面 key 与路径两份，前端不必再维护映射。
 *
 * 为什么单独挂 `/api/page-access` 而不是塞进 `/api/admin`：普通用户也要读，
 * 而 `/api/admin` 整个子树要求管理员身份。读取本身不区分角色，写入才在管理端。
 */
const router = Router();

router.get("/me", pageAccessLimiter, authenticateToken, async (req: Request, res: Response) => {
  const user = req.user;
  if (!user?.id) {
    res.status(401).json({ error: "未授权", code: "UNAUTHENTICATED" });
    return;
  }

  try {
    const config = await getPageAccessConfig();
    const pages = resolveSitePagesForAccount(config, { id: user.id, role: user.role });
    const visible = new Set(pages);
    res.json({
      role: user.role,
      isSuperAdmin: user.role === "superadmin",
      pages,
      // 只下发可见页面的路径：前端按路径过滤导航，比按 key 过滤少一层映射。
      paths: SITE_PAGES.filter((page) => visible.has(page.key)).map((page) => page.path),
      // 登记表里全部受管路径：前端据此判断「这个入口受不受管」，未登记的入口保持原行为。
      registryPaths: SITE_PAGES.map((page) => page.path),
      disabled: user.role === "superadmin" ? [] : config.disabled,
      // 下线的页面路径：前端守卫要区分「整页下线」与「没授权给这个账号」，
      // 又不该在浏览器里再复制一份登记表，所以由服务端算好一起下发。
      disabledPaths:
        user.role === "superadmin"
          ? []
          : SITE_PAGES.filter((page) => config.disabled.includes(page.key)).map((page) => page.path),
      version: config.updatedAt ?? "default",
    });
  } catch {
    // 读不到配置时按登记表默认值返回（与后端判定同一口径），不把导航打成空白。
    res.json({
      role: user.role,
      isSuperAdmin: user.role === "superadmin",
      pages: SITE_PAGES.filter((page) => page.defaultRoles.includes(user.role === "admin" ? "admin" : "user")).map(
        (page) => page.key,
      ),
      paths: SITE_PAGES.filter((page) =>
        page.defaultRoles.includes(user.role === "admin" ? "admin" : "user"),
      ).map((page) => page.path),
      registryPaths: SITE_PAGES.map((page) => page.path),
      disabled: [],
      version: "fallback",
    });
  }
});

export default router;

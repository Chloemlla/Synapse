import { Router } from "express";
import type { Request, Response } from "express";
import logger from "../../utils/logger";
import { isSuperAdmin } from "../../middleware/auth";
import {
  getPageAccessView,
  resetPageAccessConfig,
  updatePageAccessConfig,
} from "../../services/admin/pageAccessConfigService";

/**
 * 页面可见性配置（仅超管）。挂在 `/api/admin/page-access`：
 *  - `GET /setting`    —— 当前配置 + 全部站点页面（含默认角色与接口范围数）+ 可下线的管理页；
 *  - `PUT /setting`    —— 覆盖式更新（未传字段保持原值）；
 *  - `DELETE /setting` —— 恢复登记表默认值。
 *
 * 「页面授权」自己永远不参与授权：本路由所在的管理页不会被登记进 `adminPages`，
 * 也不允许被写进 `disabled`（由服务层按 key 白名单过滤），否则一次误操作就把门锁死了。
 */
const router = Router();

function requireSuperAdmin(req: Request, res: Response): boolean {
  if (!isSuperAdmin(req)) {
    res.status(403).json({ error: "该功能仅超级管理员可用", code: "ADMIN_SCOPE_FORBIDDEN" });
    return false;
  }
  return true;
}

// 管理端限流由挂载层的 adminLimiter 统一承担（G11-06），这里不再挂第二个实例。
router.get("/setting", async (req: Request, res: Response) => {
  if (!requireSuperAdmin(req, res)) return;
  res.json(await getPageAccessView());
});

router.put("/setting", async (req: Request, res: Response) => {
  const user = req.user;
  if (!requireSuperAdmin(req, res) || !user?.id) return;
  try {
    res.json(
      await updatePageAccessConfig(
        {
          disabled: req.body?.disabled,
          rolePages: req.body?.rolePages,
          perUser: req.body?.perUser,
          perUserRevoked: req.body?.perUserRevoked,
        },
        { userId: user.id },
      ),
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "更新页面可见性失败";
    logger.warn("[PageAccess] 更新失败", { actor: user.id, error: message });
    res.status(400).json({ error: message });
  }
});

router.delete("/setting", async (req: Request, res: Response) => {
  const user = req.user;
  if (!requireSuperAdmin(req, res) || !user?.id) return;
  res.json(await resetPageAccessConfig({ userId: user.id }));
});

export default router;

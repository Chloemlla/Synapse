import type { Request, Response } from "express";
import { isAdminRole, isSuperAdmin } from "../../middleware/auth";
import { mongoose } from "../../services/infra/mongoService";
import logger from "../../utils/logger";

export interface RuntimeSettingHandlerOptions<TGetResult extends object, TSetResult> {
  get: () => Promise<TGetResult>;
  set: (body: Record<string, unknown>) => Promise<TSetResult>;
  remove: () => Promise<unknown>;
  getError: string;
  setError: string;
  deleteError: string;
  noStore?: boolean;
}

export interface RuntimeSettingHandlers {
  get: (req: Request, res: Response) => Promise<Response | undefined>;
  set: (req: Request, res: Response) => Promise<Response | undefined>;
  remove: (req: Request, res: Response) => Promise<Response | undefined>;
}

/**
 * 通用运行时配置 CRUD 处理器工厂：
 * 统一「管理员读 / 超管写删 + 数据库就绪校验 + 错误码与响应信封」口径，
 * 避免每个配置项重复抄三段几乎相同的控制器方法。
 */
export function createRuntimeSettingHandlers<TGetResult extends object, TSetResult>(
  options: RuntimeSettingHandlerOptions<TGetResult, TSetResult>,
): RuntimeSettingHandlers {
  const { get, set, remove, getError, setError, deleteError, noStore = false } = options;

  return {
    async get(req: Request, res: Response) {
      try {
        if (!req.user || !isAdminRole(req.user.role)) return res.status(403).json({ error: "无权限" });
        if (mongoose.connection.readyState !== 1) return res.status(500).json({ error: "数据库未连接" });
        const result = await get();
        if (noStore) res.setHeader("Cache-Control", "no-store");
        return res.json({ success: true, ...result });
      } catch (error) {
        logger.error(getError, { error });
        return res.status(500).json({
          success: false,
          error: getError,
        });
      }
    },

    async set(req: Request, res: Response) {
      try {
        if (!req.user || !isSuperAdmin(req)) return res.status(403).json({ error: "需要超级管理员权限" });
        if (mongoose.connection.readyState !== 1) return res.status(500).json({ error: "数据库未连接" });
        const result = await set(req.body || {});
        return res.json({ success: true, setting: result });
      } catch (error) {
        return res.status(400).json({
          success: false,
          error: error instanceof Error ? error.message : setError,
        });
      }
    },

    async remove(req: Request, res: Response) {
      try {
        if (!req.user || !isSuperAdmin(req)) return res.status(403).json({ error: "需要超级管理员权限" });
        if (mongoose.connection.readyState !== 1) return res.status(500).json({ error: "数据库未连接" });
        await remove();
        return res.json({ success: true });
      } catch (_error) {
        return res.status(500).json({ success: false, error: deleteError });
      }
    },
  };
}

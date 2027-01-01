import type { Request, Response } from "express";
import { isAdminRole, isSuperAdmin } from "../../middleware/auth";
import { AnnouncementModel } from "../../models/announcementModel";
import { BilibiliSyncModel } from "../../models/bilibiliSyncModel";
import { ProjectLumenConfigModel } from "../../models/projectLumenConfigModel";
import { WebhookSecretModel } from "../../models/webhookSecretModel";
import { applyAccountRiskAction } from "../../services/risk/accountRiskService";
import { setApiKeyPenalty } from "../../services/apiKey/apiKeyService";
import { getGithubTarget, pushRepoSecret } from "../../services/githubBilling/githubSecretService";
import { mongoose } from "../../services/infra/mongoService";
import { TranslationLogService } from "../../services/cdict/translationLogService";
import { sanitizeAnnouncementForOutput } from "../../utils/announcementHtml";
import logger from "../../utils/logger";
import { escapeRegexLiteral } from "../../utils/regexEscape";
import { UserStorage } from "../../utils/userStorage";
import { isValidUserId, VALID_ANNOUNCEMENT_FORMATS } from "./adminUserListHelpers";

// 自动初始化公告集合（仅 mongo）
async function ensureMongoAnnouncementCollection() {
  if (mongoose.connection.readyState === 1) {
    const db = (mongoose.connection.db ?? undefined) as typeof mongoose.connection.db | undefined;
    if (!db) return;
    const collections = await db.listCollections().toArray();
    if (!collections.find((c: any) => c.name === "announcements")) {
      await db.createCollection("announcements");
    }
  }
}

async function listLumenConfigDocs(): Promise<Array<{ key: string; value: string; desc?: string; updatedAt?: string }>> {
  const docs = await ProjectLumenConfigModel.find({}).sort({ key: 1 }).lean();
  return docs.map((d) => ({
    key: d.key,
    value: d.value,
    desc: (d as any).desc || undefined,
    updatedAt: d.updatedAt ? d.updatedAt.toISOString() : undefined,
  }));
}

/** 目标是否为唯一的超级管理员(降级/封停/删除会锁死系统)。 */
async function isLastSuperadmin(targetUser: { role?: string }): Promise<boolean> {
  if (targetUser.role !== "superadmin") return false;
  const allUsers = await UserStorage.getAllUsers();
  return allUsers.filter((u) => u.role === "superadmin").length <= 1;
}

export const adminMiscHandlers = {
  getTranslationLogs: async (req: Request, res: Response) => {
    try {
      if (mongoose.connection.readyState !== 1) {
        return res.status(500).json({ error: "数据库未连接" });
      }

      const result = await TranslationLogService.query({
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 20,
        userId: typeof req.query.userId === "string" ? req.query.userId : "",
        keyword: typeof req.query.keyword === "string" ? req.query.keyword : "",
        startDate: typeof req.query.startDate === "string" ? req.query.startDate : "",
        endDate: typeof req.query.endDate === "string" ? req.query.endDate : "",
      });

      return res.json({ success: true, ...result });
    } catch (error) {
      logger.error("获取翻译日志失败:", error);
      return res.status(500).json({ error: "获取翻译日志失败" });
    }
  },

  getTranslationLogStats: async (_req: Request, res: Response) => {
    try {
      if (mongoose.connection.readyState !== 1) {
        return res.status(500).json({ error: "数据库未连接" });
      }

      const stats = await TranslationLogService.getStats();
      return res.json({ success: true, ...stats });
    } catch (error) {
      logger.error("获取翻译日志统计失败:", error);
      return res.status(500).json({ error: "获取翻译日志统计失败" });
    }
  },

  applyTranslationPenalty: async (req: Request, res: Response) => {
    try {
      if (!isValidUserId(req.params.id)) {
        return res.status(400).json({ error: "非法的用户 ID" });
      }

      if (req.params.id === "public-api") {
        return res.status(400).json({ error: "公共翻译 API 用户不可执行惩戒操作" });
      }

      const targetUser = await UserStorage.getUserById(req.params.id);
      if (!targetUser) {
        return res.status(404).json({ error: "用户不存在" });
      }

      const action = typeof req.body?.action === "string" ? req.body.action : "";
      const until = typeof req.body?.until === "string" ? req.body.until.trim() : "";

      if (action === "LIMIT_TRANSLATION") {
        if (!until) {
          return res.status(400).json({ error: "请提供翻译限制截止时间" });
        }
        await UserStorage.updateUser(targetUser.id, {
          translationAccessUntil: until,
        });
        return res.json({ success: true, message: "已设置翻译权限限制" });
      }

      if (action === "REVOKE_PAGE_ACCESS") {
        await UserStorage.updateUser(targetUser.id, {
          isTranslationEnabled: false,
        });
        return res.json({ success: true, message: "已停用翻译页面访问权限" });
      }

      if (action === "SUSPEND_ACCOUNT") {
        if (await isLastSuperadmin(targetUser)) {
          return res.status(409).json({ error: "无法封停最后一个超级管理员" });
        }
        // RC-07：封停必须走统一风险出口（写档位 + 落 security_events + 写审计 + 撤销存量会话），
        // 不再直接 updateUser({accountStatus})——那样只改一个字段，事后无法回答
        // 「谁、什么时候、因为什么封的」，且存量会话不会被踢掉。
        const suspended = await applyAccountRiskAction({
          userId: targetUser.id,
          action: "suspend",
          reason: typeof req.body?.reason === "string" && req.body.reason.trim()
            ? req.body.reason.trim()
            : "管理员封停账户",
          operatorId: req.user?.id || "unknown-admin",
        });
        if (!suspended.ok) {
          return res.status(suspended.code === "TARGET_IS_SUPERADMIN" ? 403 : 400).json({
            error: suspended.error,
            code: suspended.code,
          });
        }
        return res.json({ success: true, message: "账户已封停" });
      }

      // RC-07 新增的中间态动作：标记观察 / 受限 / 强制逐步验证 / 解除 / 清旗标。
      // 与封停共用同一个出口，因此都自带事件与审计；这里只负责参数校验与响应形状。
      if (action === "MARK_WATCH" || action === "RESTRICT_ACCOUNT" || action === "REQUIRE_STEP_UP") {
        const mapped = action === "MARK_WATCH"
          ? "mark_watch"
          : action === "RESTRICT_ACCOUNT"
            ? "restrict"
            : "require_step_up";
        const durationHours = Number(req.body?.durationHours);
        const result = await applyAccountRiskAction({
          userId: targetUser.id,
          action: mapped,
          reason: typeof req.body?.reason === "string" && req.body.reason.trim()
            ? req.body.reason.trim()
            : "管理员标记账户风险",
          operatorId: req.user?.id || "unknown-admin",
          ...(Number.isFinite(durationHours) && durationHours > 0 ? { durationHours } : {}),
        });
        if (!result.ok) {
          return res.status(400).json({ error: result.error, code: result.code });
        }
        return res.json({ success: true, message: "已更新账户风险档", risk: result });
      }

      if (action === "UNBAN_ACCOUNT" || action === "CLEAR_RISK_FLAGS") {
        const result = await applyAccountRiskAction({
          userId: targetUser.id,
          action: action === "UNBAN_ACCOUNT" ? "unban" : "clear_flags",
          reason: typeof req.body?.reason === "string" && req.body.reason.trim()
            ? req.body.reason.trim()
            : "管理员人工复核后解除",
          operatorId: req.user?.id || "unknown-admin",
        });
        if (!result.ok) {
          return res.status(400).json({ error: result.error, code: result.code });
        }
        return res.json({ success: true, message: "已解除风险处置", risk: result });
      }

      if (action === "DELETE_USER") {
        if (req.user?.id === targetUser.id) {
          return res.status(403).json({ error: "不允许删除自身账户" });
        }
        if (await isLastSuperadmin(targetUser)) {
          return res.status(409).json({ error: "无法删除最后一个超级管理员" });
        }
        await UserStorage.deleteUser(targetUser.id, { by: req.user?.id, reason: "admin_delete_batch" });
        return res.json({ success: true, message: "用户已删除" });
      }

      if (action === "CLEAR_TRANSLATION_RESTRICTIONS") {
        await UserStorage.updateUser(targetUser.id, {
          translationAccessUntil: "",
          isTranslationEnabled: true,
          accountStatus: "active",
        });
        return res.json({ success: true, message: "已清除翻译相关限制" });
      }

      // RC-19：API Key 三态处罚（降速 / 暂停 / 恢复）。管理员手工处置走同一个服务入口，
      // 归因写成 `manual:<operatorId>`，申诉时能回答“是谁、因为什么调的”。
      if (action === "API_KEY_THROTTLE" || action === "API_KEY_SUSPEND" || action === "API_KEY_RESTORE") {
        const durationHours = Number(req.body?.durationHours);
        const result = await setApiKeyPenalty({
          userId: targetUser.id,
          status: action === "API_KEY_THROTTLE" ? "throttled" : action === "API_KEY_SUSPEND" ? "suspended" : "active",
          reason:
            typeof req.body?.reason === "string" && req.body.reason.trim()
              ? req.body.reason.trim()
              : "管理员手工调整 API Key 处罚",
          source: `manual:${req.user?.id || "unknown-admin"}`,
          ...(Number.isFinite(durationHours) && durationHours > 0 ? { durationHours } : {}),
        });
        return res.json({ success: true, message: "已调整该用户全部 API Key 的可用状态", apiKeys: result });
      }

      return res.status(400).json({ error: "不支持的惩戒动作" });
    } catch (error) {
      logger.error("执行翻译惩戒失败:", error);
      return res.status(500).json({ error: "执行翻译惩戒失败" });
    }
  },

  // 获取当前公告
  async getAnnouncement(_req: Request, res: Response) {
    try {
      if (mongoose.connection.readyState !== 1) return res.status(500).json({ error: "数据库未连接" });
      await ensureMongoAnnouncementCollection();
      const ann = await AnnouncementModel.findOne().sort({ updatedAt: -1 }).lean();
      return res.json({ success: true, announcement: sanitizeAnnouncementForOutput(ann) });
    } catch (_e) {
      res.status(500).json({ success: false, error: "获取公告失败" });
    }
  },

  // 设置/更新公告（仅管理员）
  async setAnnouncement(req: Request, res: Response) {
    try {
      if (!req.user || !isSuperAdmin(req)) return res.status(403).json({ error: "需要超级管理员权限" });
      const { content, format } = req.body;
      if (typeof content !== "string" || !content.trim() || content.length > 2000)
        return res.status(400).json({ error: "公告内容不能为空且不超过2000字" });
      // format 枚举校验：只允许 markdown 或 html
      const safeFormat = VALID_ANNOUNCEMENT_FORMATS.has(format) ? format : "markdown";
      if (mongoose.connection.readyState !== 1) return res.status(500).json({ error: "数据库未连接" });
      await ensureMongoAnnouncementCollection();
      const ann = await AnnouncementModel.create({
        content: content.trim(),
        format: safeFormat,
        updatedAt: new Date(),
      });
      logger.info(`[公告] 管理员${req.user.username} 更新公告`);
      return res.json({ success: true, announcement: sanitizeAnnouncementForOutput(ann.toObject()) });
    } catch (_e) {
      res.status(500).json({ success: false, error: "设置公告失败" });
    }
  },

  // 删除所有公告（仅管理员）
  async deleteAnnouncements(req: Request, res: Response) {
    try {
      if (!req.user || !isSuperAdmin(req)) return res.status(403).json({ error: "需要超级管理员权限" });
      if (mongoose.connection.readyState !== 1) return res.status(500).json({ error: "数据库未连接" });
      await ensureMongoAnnouncementCollection();
      await AnnouncementModel.deleteMany({});
      return res.json({ success: true });
    } catch (_e) {
      res.status(500).json({ success: false, error: "删除公告失败" });
    }
  },

  // ========== Project Lumen 配置管理（仅管理员）===========
  async getLumenConfig(req: Request, res: Response) {
    try {
      if (!req.user || !isAdminRole(req.user.role)) return res.status(403).json({ error: "无权限" });
      if (mongoose.connection.readyState !== 1) return res.status(500).json({ error: "数据库未连接" });
      const items = await listLumenConfigDocs();
      const target = getGithubTarget();
      return res.json({
        success: true,
        items,
        github: { owner: target.owner, repo: target.repo, tokenConfigured: Boolean(target.token) },
      });
    } catch (_e) {
      return res.status(500).json({ success: false, error: "获取 Lumen 配置失败" });
    }
  },

  async setLumenConfig(req: Request, res: Response) {
    try {
      if (!req.user || !isSuperAdmin(req)) return res.status(403).json({ error: "需要超级管理员权限" });
      if (mongoose.connection.readyState !== 1) return res.status(500).json({ error: "数据库未连接" });
      const { key, value, desc } = req.body;
      if (typeof key !== "string" || !key.trim() || key.length > 64 || /[<>\s]/.test(key))
        return res.status(400).json({ error: "key 不能为空，不能包含空格/<>，且不超过 64 字" });
      if (typeof value !== "string" || !value.trim() || value.length > 2_000_000)
        return res.status(400).json({ error: "value 不能为空且不超过 2,000,000 字" });
      const safeDesc = typeof desc === "string" ? desc.trim().slice(0, 500) : "";
      const now = new Date();
      await ProjectLumenConfigModel.findOneAndUpdate(
        { key },
        { value, desc: safeDesc, updatedAt: now },
        { upsert: true },
      );
      logger.info(`[环境变量] 管理员${req.user.username} 设置/更新 key=${key}`);
      const items = await listLumenConfigDocs();
      return res.json({ success: true, items });
    } catch (_e) {
      return res.status(500).json({ success: false, error: "保存 Lumen 配置失败" });
    }
  },

  async deleteLumenConfig(req: Request, res: Response) {
    try {
      if (!req.user || !isSuperAdmin(req)) return res.status(403).json({ error: "需要超级管理员权限" });
      if (mongoose.connection.readyState !== 1) return res.status(500).json({ error: "数据库未连接" });
      const key = req.params.key || req.body.key;
      if (typeof key !== "string" || !key.trim()) return res.status(400).json({ error: "key 不能为空" });
      await ProjectLumenConfigModel.deleteOne({ key });
      logger.info(`[环境变量] 管理员${req.user.username} 删除 key=${key}`);
      const items = await listLumenConfigDocs();
      return res.json({ success: true, items });
    } catch (_e) {
      return res.status(500).json({ success: false, error: "删除 Lumen 配置失败" });
    }
  },

  async syncLumenConfigGithub(req: Request, res: Response) {
    try {
      if (!req.user || !isSuperAdmin(req)) return res.status(403).json({ error: "需要超级管理员权限" });
      const target = getGithubTarget();
      if (!target.configured) {
        return res.status(400).json({
          error:
            "请先在服务端配置 PROJECT_LUMEN_GITHUB_OWNER / PROJECT_LUMEN_GITHUB_REPO / PROJECT_LUMEN_GITHUB_TOKEN（token 需具备该仓库 Actions secrets 写入权限）",
        });
      }
      const rawKeys = Array.isArray(req.body?.keys) ? req.body.keys : undefined;
      // 每个 key 都要走一趟 GitHub API（GET public-key + PUT secret）：无上限的数组
      // 会把一次请求变成上千次外部调用（拉长请求、刷爆 token 配额）。封顶并丢弃非字符串项。
      const MAX_SYNC_KEYS = 200;
      if (rawKeys && rawKeys.length > MAX_SYNC_KEYS) {
        return res.status(400).json({ error: `一次最多同步 ${MAX_SYNC_KEYS} 个 key` });
      }
      const keysToSync: string[] | undefined = rawKeys
        ?.filter((item: unknown): item is string => typeof item === "string" && item.trim().length > 0)
        .map((item: string) => item.trim());
      if (keysToSync && keysToSync.length === 0) {
        return res.status(400).json({ error: "keys 里没有有效的 key" });
      }
      let docs: Array<{ key: string; value: string }>;
      if (keysToSync) {
        docs = await ProjectLumenConfigModel.find({ key: { $in: keysToSync } })
          .select("key value")
          .lean();
      } else {
        docs = await ProjectLumenConfigModel.find({})
          .select("key value")
          .lean();
      }
      const results: Array<{ key: string; ok: boolean; status?: number; error?: string }> = [];
      for (const doc of docs) {
        if (!doc.value) {
          results.push({ key: doc.key, ok: false, error: "值为空，跳过" });
          continue;
        }
        try {
          const { status } = await pushRepoSecret(target, doc.key, doc.value);
          results.push({ key: doc.key, ok: true, status });
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          const statusMatch = msg.match(/\((\d+)\)/);
          const status = statusMatch ? parseInt(statusMatch[1], 10) : undefined;
          results.push({ key: doc.key, ok: false, status, error: msg });
        }
      }
      const okCount = results.filter((r) => r.ok).length;
      logger.info(
        `[环境变量] 管理员${req.user.username} 同步 GitHub secrets: 共 ${results.length} 个，成功 ${okCount} 个`,
      );
      return res.json({ success: true, total: results.length, okCount, results });
    } catch (_e) {
      return res.status(500).json({ success: false, error: "同步 GitHub secrets 失败" });
    }
  },

  // ========== Webhook Secret 设置管理（仅管理员）===========
  async getWebhookSecret(req: Request, res: Response) {
    try {
      if (!req.user || !isAdminRole(req.user.role)) return res.status(403).json({ error: "无权限" });
      if (mongoose.connection.readyState !== 1) return res.status(500).json({ error: "数据库未连接" });
      const routeKey =
        typeof req.query.key === "string" && req.query.key ? String(req.query.key).trim().toUpperCase() : "DEFAULT";
      const doc = await WebhookSecretModel.findOne({ provider: "resend", key: routeKey }).lean();
      if (!doc) return res.json({ success: true, secret: null, updatedAt: null });
      const value = (doc as any).secret || "";
      const masked = value.length > 8 ? `${value.slice(0, 2)}***${value.slice(-4)}` : "***";
      return res.json({ success: true, secret: masked, updatedAt: (doc as any).updatedAt, key: routeKey });
    } catch (_e) {
      return res.status(500).json({ success: false, error: "获取 Webhook 密钥失败" });
    }
  },

  async setWebhookSecret(req: Request, res: Response) {
    try {
      if (!req.user || !isSuperAdmin(req)) return res.status(403).json({ error: "需要超级管理员权限" });
      if (mongoose.connection.readyState !== 1) return res.status(500).json({ error: "数据库未连接" });
      const { key, secret } = req.body || {};
      const routeKey = typeof key === "string" && key ? String(key).trim().toUpperCase() : "DEFAULT";
      if (typeof secret !== "string" || !secret.trim() || secret.length > 1024) {
        return res.status(400).json({ success: false, error: "无效的密钥" });
      }
      const now = new Date();
      await WebhookSecretModel.findOneAndUpdate(
        { provider: "resend", key: routeKey },
        { secret: secret.trim(), updatedAt: now },
        { upsert: true },
      );
      return res.json({ success: true });
    } catch (_e) {
      return res.status(500).json({ success: false, error: "保存 Webhook 密钥失败" });
    }
  },

  async deleteWebhookSecret(req: Request, res: Response) {
    try {
      if (!req.user || !isSuperAdmin(req)) return res.status(403).json({ error: "需要超级管理员权限" });
      if (mongoose.connection.readyState !== 1) return res.status(500).json({ error: "数据库未连接" });
      const { key } = req.body || {};
      const routeKey = typeof key === "string" && key ? String(key).trim().toUpperCase() : "DEFAULT";
      await WebhookSecretModel.deleteOne({ provider: "resend", key: routeKey });
      return res.json({ success: true });
    } catch (_e) {
      return res.status(500).json({ success: false, error: "删除 Webhook 密钥失败" });
    }
  },

  async getBilibiliSyncRecords(req: Request, res: Response) {
    try {
      if (!req.user || !isAdminRole(req.user.role)) return res.status(403).json({ error: "无权限" });
      const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string, 10) || 20));
      const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
      const skip = (page - 1) * limit;

      const filter: Record<string, unknown> = {};
      if (search) {
        // 关键词当字面量再进 `$regex`（同 B 站其它列表接口的口径）。
        const keyword = escapeRegexLiteral(search);
        filter.$or = [
          { userId: { $regex: keyword, $options: "i" } },
          { bilibiliUid: { $regex: keyword, $options: "i" } },
        ];
      }

      const [records, total] = await Promise.all([
        BilibiliSyncModel.find(filter)
          .sort({ updatedAt: -1 })
          .skip(skip)
          .limit(limit)
          .lean(),
        BilibiliSyncModel.countDocuments(filter),
      ]);

      return res.json({
        success: true,
        data: records,
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      });
    } catch (error) {
      logger.error("[AdminController] 获取 Bilibili 同步记录失败", error);
      return res.status(500).json({ success: false, error: "获取 Bilibili 同步记录失败" });
    }
  },

  async getBilibiliSearchRecords(req: Request, res: Response) {
    try {
      if (!req.user || !isAdminRole(req.user.role)) return res.status(403).json({ error: "无权限" });
      const { userId } = req.params;
      if (!userId) return res.status(400).json({ error: "缺少 userId 参数" });

      const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
      const limit = Math.min(200, Math.max(1, parseInt(req.query.limit as string, 10) || 50));
      const skip = (page - 1) * limit;

      const doc = await BilibiliSyncModel.findOne({ userId }).select("searchRecords").lean();
      if (!doc) return res.json({ success: true, data: [], pagination: { page, limit, total: 0, totalPages: 0 } });

      const records = doc.searchRecords || [];
      const total = records.length;
      const sorted = [...records].sort(
        (a, b) => new Date((b.serverUpdatedAt as Date) || 0).getTime() - new Date((a.serverUpdatedAt as Date) || 0).getTime(),
      );
      const paged = sorted.slice(skip, skip + limit);

      return res.json({
        success: true,
        data: paged,
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      });
    } catch (error) {
      logger.error("[AdminController] 获取 Bilibili 搜索记录失败", error);
      return res.status(500).json({ success: false, error: "获取 Bilibili 搜索记录失败" });
    }
  },
};

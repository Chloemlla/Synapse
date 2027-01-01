import type { Request, Response } from "express";
import { isAdminRole, isSuperAdmin } from "../../middleware/auth";
import { sendEmail } from "../../services/email/emailSender";
import logger from "../../utils/logger";
import { type User, UserStorage } from "../../utils/userStorage";
import {
  ADMIN_USER_BULK_ACTIONS,
  getAdminUserBulkActionUpdates,
  isTruthyQueryFlag,
  isValidUserId,
  parseAdminUserListQuery,
  sanitizeAdminUserForList,
  stripSensitiveUserFields,
  validateAndSanitizeUserUpdates,
} from "./adminUserListHelpers";

export const adminUserHandlers = {
  getUsers: async (req: Request, res: Response) => {
    try {
      if (!req.user || !isAdminRole(req.user.role)) {
        return res.status(403).json({ error: "无权限" });
      }

      const includeFingerprints = isTruthyQueryFlag(req.query.includeFingerprints);
      const listQuery = parseAdminUserListQuery(req.query);
      // G4-19: 筛选/排序/分页下推到 aggregation，不再把整张 users 表读进内存
      const pageResult = await UserStorage.getAdminUserListPage(listQuery, includeFingerprints);
      const usersSanitized = pageResult.users.map((user) => sanitizeAdminUserForList(user, includeFingerprints));
      const totalPages = Math.max(1, Math.ceil(pageResult.total / listQuery.pageSize));
      const page = Math.min(listQuery.page, totalPages);

      // G4-19: envelope 缺省时也必须分页，不能返回全量
      const responsePayload = listQuery.envelope
        ? {
            users: usersSanitized,
            pagination: {
              page,
              pageSize: listQuery.pageSize,
              total: pageResult.total,
              totalPages,
            },
            filters: {
              keyword: listQuery.keyword,
              role: listQuery.role,
              accountStatus: listQuery.accountStatus,
              security: listQuery.security,
              ticket: listQuery.ticket,
              translation: listQuery.translation,
              sortBy: listQuery.sortBy,
              sortOrder: listQuery.sortOrder,
            },
            stats: pageResult.stats,
            filteredStats: pageResult.filteredStats,
          }
        : usersSanitized;

      logger.info("[UserManagement] 用户列表读取完成", {
        total: pageResult.total,
        page,
        pageSize: listQuery.pageSize,
        includeFingerprints,
      });

      return res.json(responsePayload);
    } catch (error) {
      logger.error("获取用户列表失败:", error);
      return res.status(500).json({ error: "获取用户列表失败" });
    }
  },

  getUser: async (req: Request, res: Response) => {
    try {
      if (!isValidUserId(req.params.id)) {
        return res.status(400).json({ error: "非法的用户 ID" });
      }

      // 处理公共翻译 API 产生的伪用户 ID
      if (req.params.id === "public-api") {
        return res.json({
          success: true,
          user: {
            id: "public-api",
            username: "公共翻译 API",
            email: "",
            role: "public",
            createdAt: new Date(0).toISOString(),
          },
        });
      }

      const user = await UserStorage.getUserById(req.params.id);
      if (!user) {
        return res.status(404).json({ error: "用户不存在" });
      }

      const safeUser = stripSensitiveUserFields(user);
      return res.json({ success: true, user: safeUser });
    } catch (error) {
      logger.error("获取用户详情失败:", error);
      return res.status(500).json({ error: "获取用户详情失败" });
    }
  },

  createUser: async (req: Request, res: Response) => {
    try {
      const { username, email, password } = req.body;
      if (!username || !email || !password) {
        return res.status(400).json({ error: "参数不全" });
      }
      if (typeof password !== "string" || password.length < 8 || password.length > 256) {
        return res.status(400).json({ error: "密码长度须在 8-256 字符之间" });
      }

      // 校验并净化可选字段（username/email 由 createUser 内部再次校验）
      let extraUpdates: Partial<User>;
      try {
        extraUpdates = validateAndSanitizeUserUpdates(req.body);
        // 这两个字段由 createUser 处理，避免重复覆写
        delete extraUpdates.username;
        delete extraUpdates.email;
      } catch (validationError: unknown) {
        return res.status(400).json({
          error: validationError instanceof Error ? validationError.message : "字段校验失败",
        });
      }

      const exist = await UserStorage.getUserByUsername(username);
      if (exist) {
        return res.status(400).json({ error: "用户名已存在" });
      }
      const user = await UserStorage.createUser(username, email, password);
      if (!user) return res.status(500).json({ error: "创建用户失败" });

      if (Object.keys(extraUpdates).length > 0) {
        await UserStorage.updateUser(user.id, extraUpdates);
      }

      const updated = await UserStorage.getUserById(user.id);
      const newUser = stripSensitiveUserFields(updated || user);
      res.status(201).json(newUser);
    } catch (error) {
      logger.error("创建用户失败:", error);
      res.status(500).json({ error: "创建用户失败" });
    }
  },

  updateUser: async (req: Request, res: Response) => {
    try {
      // 路径参数格式校验（防 NoSQL/路径注入）
      if (!isValidUserId(req.params.id)) {
        return res.status(400).json({ error: "非法的用户 ID" });
      }

      const user = await UserStorage.getUserById(req.params.id);
      if (!user) {
        return res.status(404).json({ error: "用户不存在" });
      }

      // 供 PUT /api/admin/users/:id 的审计中间件读取旧角色(role.change 审计用)
      (req as any).__targetOldRole = user.role;

      // 禁止管理员修改自身角色（防止意外降权/误操作锁死系统）
      if (req.user?.id === user.id && req.body.role !== undefined && req.body.role !== user.role) {
        return res.status(403).json({ error: "不允许修改自身角色" });
      }

      // 校验并净化字段（token 在函数内不会出现在白名单）
      let updates: Partial<User>;
      try {
        updates = validateAndSanitizeUserUpdates(req.body);
      } catch (validationError: unknown) {
        return res.status(400).json({
          error: validationError instanceof Error ? validationError.message : "字段校验失败",
        });
      }

      // 禁止降级最后一个超级管理员（防止锁死系统）
      // 触发场景：将 superadmin 改为更低角色，或封停/禁用 superadmin
      if (user.role === "superadmin") {
        const isDemotion = updates.role !== undefined && updates.role !== "superadmin";
        const isLockout = updates.accountStatus === "suspended";
        if (isDemotion || isLockout) {
          const allUsers = await UserStorage.getAllUsers();
          const superadminCount = allUsers.filter((u) => u.role === "superadmin").length;
          if (superadminCount <= 1) {
            return res.status(409).json({ error: "无法降级或封停最后一个超级管理员" });
          }
        }
      }

      // 密码单独处理：仅在传入非空字符串时才更新
      const newPassword = req.body.password;
      if (newPassword !== undefined) {
        if (typeof newPassword !== "string" || newPassword.trim().length < 8 || newPassword.trim().length > 256) {
          return res.status(400).json({ error: "密码长度须在 8-256 字符之间" });
        }
        updates.password = newPassword.trim();
      }

      // token 字段禁止通过此接口直接覆写（防 session 固定攻击）
      delete updates.token;

      if (Object.keys(updates).length === 0) {
        return res.status(400).json({ error: "没有提供任何可更新的字段" });
      }

      const updated = await UserStorage.updateUser(user.id, updates);
      // G2-02: 管理员改密后撤销该用户全部会话，旧 JWT 立即失效。
      if (updates.password) {
        const { revokeAllAuthSessions } = require("../../services/auth/authSessionService");
        await revokeAllAuthSessions(user.id);
      }
      const updatedUser = stripSensitiveUserFields(updated || {});

      // 管理员修改用户信息后，发送通知邮件给用户
      // 需要通知的关键字段
      const NOTIFY_FIELDS = new Set([
        "username",
        "email",
        "role",
        "password",
        "dailyUsage",
        "totpEnabled",
        "passkeyEnabled",
        "avatarUrl",
      ]);

      // 检测实际变更的字段
      const changes: Array<{ field: string; oldValue: string; newValue: string }> = [];
      for (const [field, newVal] of Object.entries(updates)) {
        if (!NOTIFY_FIELDS.has(field)) continue;
        const oldVal = user[field as keyof User];
        // 密码：只要提交了新密码就算变更（无法比对哈希值）
        if (field === "password") {
          changes.push({ field, oldValue: "******", newValue: "******（已重置）" });
          continue;
        }
        // 其他字段：值确实发生了变化才记录
        if (String(newVal ?? "") !== String(oldVal ?? "")) {
          changes.push({
            field,
            oldValue: String(oldVal ?? ""),
            newValue: String(newVal ?? ""),
          });
        }
      }

      // 有变更才发送邮件
      if (changes.length > 0 && user.email) {
        try {
          const {
            generateAdminUserUpdatedEmailHtml,
            generateRoleChangedEmailHtml,
            generateEmailChangeOldNoticeHtml,
            generateEmailChangeNewNoticeHtml,
          } = require("../../templates/emailTemplates");
          const { getClientIP } = require("../../utils/ipUtils");
          const changeTime = new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" });
          const adminUsername = req.user?.username || "管理员";
          const clientIP = getClientIP(req);
          const deviceName = req.headers["user-agent"] || "未知设备";

          const emailHtml = generateAdminUserUpdatedEmailHtml(
            user.username,
            changeTime,
            adminUsername,
            changes,
            newPassword !== undefined,
          );

          // 确定邮件主题
          const changedFieldNames = changes.map((c: { field: string; oldValue: string; newValue: string }) => {
            const labels: Record<string, string> = {
              username: "用户名",
              email: "邮箱",
              role: "角色",
              password: "密码",
              dailyUsage: "用量",
              totpEnabled: "两步验证",
              passkeyEnabled: "Passkey",
              avatarUrl: "头像",
            };
            return labels[c.field] || c.field;
          });
          const subject = `Synapse 账号${changedFieldNames.join("、")}被管理员修改通知`;

          // 1. 发送通用变更通知到当前邮箱
          sendEmail({
            to: user.email,
            subject,
            html: emailHtml,
            logTag: "管理员修改用户信息通知",
            // 安全/账户事件通知（由合法操作触发，不可被匿名滥用），不占用也不受验证码发送配额限制。
            checkQuota: false,
          })
            .then((result) => {
              if (result.success) {
                logger.info(`[管理员修改用户] 通知邮件成功发送到: ${user.email}`);
              } else {
                logger.warn(`[管理员修改用户] 通知邮件发送失败: ${user.email} - ${result.error}`);
              }
            })
            .catch((e) => {
              logger.warn(`[管理员修改用户] 通知邮件发送异常: ${user.email}`, e);
            });

          // 2. 针对特定字段变更发送专门模板通知
          // 2.1 角色变更通知
          const roleChange = changes.find((c) => c.field === "role");
          if (roleChange) {
            const roleEmailHtml = generateRoleChangedEmailHtml(
              user.username,
              roleChange.newValue,
              changeTime,
              clientIP,
              deviceName,
            );
            sendEmail({
              to: user.email,
              subject: "Synapse 账户权限变更通知",
              html: roleEmailHtml,
              logTag: "角色变更专门通知",
              // 安全/账户事件通知（由合法操作触发，不可被匿名滥用），不占用也不受验证码发送配额限制。
              checkQuota: false,
            })
              .then((result) => {
                if (result.success) {
                  logger.info(`[角色变更专门通知] 成功发送到: ${user.email}`);
                } else {
                  logger.warn(`[角色变更专门通知] 发送失败: ${user.email} - ${result.error}`);
                }
              })
              .catch((e) => {
                logger.warn(`[角色变更专门通知] 发送异常: ${user.email}`, e);
              });
          }

          // 2.2 邮箱变更通知 (旧邮箱和新邮箱)
          const emailChange = changes.find(
            (c: { field: string; oldValue: string; newValue: string }) => c.field === "email",
          );
          if (emailChange?.oldValue && emailChange.oldValue !== emailChange.newValue) {
            // 通知旧邮箱
            const oldEmailHtml = generateEmailChangeOldNoticeHtml(
              user.username,
              emailChange.newValue,
              changeTime,
              clientIP,
              deviceName,
            );
            sendEmail({
              to: emailChange.oldValue,
              subject: "Synapse 账户邮箱地址变更安全通知",
              html: oldEmailHtml,
              logTag: "邮箱变更安全通知(旧邮箱)",
              // 安全/账户事件通知（由合法操作触发，不可被匿名滥用），不占用也不受验证码发送配额限制。
              checkQuota: false,
            })
              .then((result) => {
                if (result.success) {
                  logger.info(`[管理员修改用户] 旧邮箱安全通知成功发送到: ${emailChange.oldValue}`);
                } else {
                  logger.warn(`[管理员修改用户] 旧邮箱安全通知发送失败: ${emailChange.oldValue} - ${result.error}`);
                }
              })
              .catch((e) => {
                logger.warn(`[管理员修改用户] 旧邮箱安全通知发送异常: ${emailChange.oldValue}`, e);
              });

            // 通知新邮箱
            const newEmailHtml = generateEmailChangeNewNoticeHtml(
              user.username,
              emailChange.oldValue,
              changeTime,
              clientIP,
              deviceName,
            );
            sendEmail({
              to: emailChange.newValue,
              subject: "Synapse 账户邮箱绑定成功通知",
              html: newEmailHtml,
              logTag: "新邮箱绑定通知",
              // 安全/账户事件通知（由合法操作触发，不可被匿名滥用），不占用也不受验证码发送配额限制。
              checkQuota: false,
            })
              .then((result) => {
                if (result.success) {
                  logger.info(`[管理员修改用户] 新邮箱通知成功发送到: ${emailChange.newValue}`);
                } else {
                  logger.warn(`[管理员修改用户] 新邮箱通知发送失败: ${emailChange.newValue} - ${result.error}`);
                }
              })
              .catch((e) => {
                logger.warn(`[管理员修改用户] 新邮箱通知发送异常: ${emailChange.newValue}`, e);
              });
          }

          logger.info(
            `[管理员修改用户] 已发送通知邮件至 ${user.email}，变更字段: ${changedFieldNames.join(", ")}，操作者: ${adminUsername}`,
          );
        } catch (notifyError) {
          logger.warn("[管理员修改用户] 发送通知邮件失败:", notifyError);
        }
      }

      // 账号停用/恢复状态变更通知（独立于通用变更邮件，仅修改 accountStatus 时也会触发）
      const statusChangedToSuspended = updates.accountStatus === "suspended" && user.accountStatus !== "suspended";
      const statusChangedToActive = updates.accountStatus === "active" && user.accountStatus === "suspended";
      if ((statusChangedToSuspended || statusChangedToActive) && user.email) {
        try {
          const { generateAccountSuspendedEmailHtml, generateAccountRestoredEmailHtml } = require(
            "../../templates/emailTemplates",
          );
          const changeTime = new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" });

          if (statusChangedToSuspended) {
            // 停用通知只发账号状态与生效时间：原因/操作者 IP/UA 属管理端信息，不外发给普通用户。
            const emailHtml = generateAccountSuspendedEmailHtml(user.username, changeTime);
            sendEmail({
              to: user.email,
              subject: "Synapse 账号已被停用通知",
              html: emailHtml,
              logTag: "账号停用通知",
              // 安全/账户事件通知（由合法操作触发，不可被匿名滥用），不占用也不受验证码发送配额限制。
              checkQuota: false,
            })
              .then((result) => {
                if (result.success) {
                  logger.info(`[管理员修改用户] 停用通知邮件成功发送到: ${user.email}`);
                } else {
                  logger.warn(`[管理员修改用户] 停用通知邮件发送失败: ${user.email} - ${result.error}`);
                }
              })
              .catch((e) => {
                logger.warn(`[管理员修改用户] 停用通知邮件发送异常: ${user.email}`, e);
              });
          } else {
            const emailHtml = generateAccountRestoredEmailHtml(user.username, changeTime);
            sendEmail({
              to: user.email,
              subject: "Synapse 账号已恢复使用通知",
              html: emailHtml,
              logTag: "账号恢复通知",
              // 安全/账户事件通知（由合法操作触发，不可被匿名滥用），不占用也不受验证码发送配额限制。
              checkQuota: false,
            })
              .then((result) => {
                if (result.success) {
                  logger.info(`[管理员修改用户] 恢复通知邮件成功发送到: ${user.email}`);
                } else {
                  logger.warn(`[管理员修改用户] 恢复通知邮件发送失败: ${user.email} - ${result.error}`);
                }
              })
              .catch((e) => {
                logger.warn(`[管理员修改用户] 恢复通知邮件发送异常: ${user.email}`, e);
              });
          }
        } catch (notifyError) {
          logger.warn("[管理员修改用户] 发送账号状态变更通知失败:", notifyError);
        }
      }

      res.json(updatedUser);
    } catch (error) {
      logger.error("更新用户失败:", error);
      res.status(500).json({ error: "更新用户失败" });
    }
  },

  bulkUpdateUsers: async (req: Request, res: Response) => {
    try {
      if (!req.user || !isSuperAdmin(req)) {
        return res.status(403).json({ error: "需要超级管理员权限" });
      }

      const action = typeof req.body?.action === "string" ? req.body.action.trim() : "";
      if (!ADMIN_USER_BULK_ACTIONS.has(action)) {
        return res.status(400).json({ error: "不支持的批量操作" });
      }

      if (!Array.isArray(req.body?.userIds)) {
        return res.status(400).json({ error: "userIds 必须为数组" });
      }

      const rawUserIds = req.body.userIds as unknown[];
      const userIds: string[] = Array.from(
        new Set(
          rawUserIds
            .map((id: unknown) => (typeof id === "string" ? id.trim() : ""))
            .filter((id): id is string => id.length > 0),
        ),
      );

      if (userIds.length === 0) {
        return res.status(400).json({ error: "请选择至少一个用户" });
      }

      if (userIds.length > 100) {
        return res.status(400).json({ error: "单次批量操作最多处理 100 个用户" });
      }

      // Batch-fetch all target users in one query, then bulkWrite updates.
      // Avoids N+1 round-trips over up to 100 users.
      const targetUsers = (await UserStorage.getUsersByIds(userIds)).reduce<Record<string, User>>((map, u) => {
        map[u.id] = u;
        return map;
      }, {});

      // 禁止批量封停最后一个超级管理员(防止锁死系统)
      if (action === "suspend") {
        const allUsers = await UserStorage.getAllUsers();
        const superadminCount = allUsers.filter((u) => u.role === "superadmin").length;
        if (superadminCount <= 1 && userIds.some((id) => targetUsers[id]?.role === "superadmin")) {
          return res.status(409).json({ error: "无法封停最后一个超级管理员" });
        }
      }

      const now = Date.now();
      const bulkOps: Array<{ updateOne: { filter: Record<string, unknown>; update: Record<string, unknown> } }> = [];
      const wsNotifyTargets: Array<{ id: string; require: boolean }> = [];
      let processed = 0;
      let failed = 0;
      const results: Array<Record<string, unknown>> = [];

      for (const id of userIds) {
        try {
          if (!isValidUserId(id)) {
            throw new Error("非法的用户 ID");
          }

          const targetUser = targetUsers[id];
          if (!targetUser) {
            throw new Error("用户不存在");
          }

          if (req.user.id === targetUser.id && ["suspend", "resetMfa"].includes(action)) {
            throw new Error("不允许对当前管理员执行该操作");
          }

          const updates = getAdminUserBulkActionUpdates(action, now);
          if (!updates) {
            throw new Error("不支持的批量操作");
          }

          bulkOps.push({ updateOne: { filter: { id }, update: { $set: updates } } });

          if (action === "requireFingerprint" || action === "clearFingerprintRequirement") {
            wsNotifyTargets.push({ id, require: action === "requireFingerprint" });
          }

          processed += 1;
          results.push({
            id,
            success: true,
            user: stripSensitiveUserFields(targetUser),
          });
        } catch (itemError: unknown) {
          failed += 1;
          results.push({
            id,
            success: false,
            error: itemError instanceof Error ? itemError.message : "操作失败",
          });
        }
      }

      if (bulkOps.length > 0) {
        await UserStorage.bulkUpdateUsers(bulkOps);
      }

      // Send WebSocket notifications after all DB writes
      for (const { id, require: requireFingerprint } of wsNotifyTargets) {
        try {
          const { wsService } = require("../../services/ws/wsService");
          wsService.notifyFingerprintRequired(id, requireFingerprint);
        } catch (notifyError) {
          logger.warn("[管理员批量用户操作] 指纹 WebSocket 通知失败:", notifyError);
        }
      }

      // 批量封停/解封后发送账号状态通知邮件（仅成功处理且带邮箱的用户，fire-and-forget）
      if (action === "suspend" || action === "activate") {
        try {
          const { generateAccountSuspendedEmailHtml, generateAccountRestoredEmailHtml } = require(
            "../../templates/emailTemplates",
          );
          const changeTime = new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" });

          for (const resultItem of results) {
            if (!resultItem.success) continue;
            const targetUser = targetUsers[resultItem.id as string];
            if (!targetUser || !targetUser.email) continue;

            if (action === "suspend") {
              // 同上：批量停用也不带原因/操作者环境。
              const emailHtml = generateAccountSuspendedEmailHtml(targetUser.username, changeTime);
              sendEmail({
                to: targetUser.email,
                subject: "Synapse 账号已被停用通知",
                html: emailHtml,
                logTag: "账号停用通知",
                // 安全/账户事件通知（由合法操作触发，不可被匿名滥用），不占用也不受验证码发送配额限制。
                checkQuota: false,
              })
                .then((result) => {
                  if (result.success) {
                    logger.info(`[管理员批量操作] 停用通知邮件成功发送到: ${targetUser.email}`);
                  } else {
                    logger.warn(`[管理员批量操作] 停用通知邮件发送失败: ${targetUser.email} - ${result.error}`);
                  }
                })
                .catch((e) => {
                  logger.warn(`[管理员批量操作] 停用通知邮件发送异常: ${targetUser.email}`, e);
                });
            } else {
              const emailHtml = generateAccountRestoredEmailHtml(targetUser.username, changeTime);
              sendEmail({
                to: targetUser.email,
                subject: "Synapse 账号已恢复使用通知",
                html: emailHtml,
                logTag: "账号恢复通知",
                // 安全/账户事件通知（由合法操作触发，不可被匿名滥用），不占用也不受验证码发送配额限制。
                checkQuota: false,
              })
                .then((result) => {
                  if (result.success) {
                    logger.info(`[管理员批量操作] 恢复通知邮件成功发送到: ${targetUser.email}`);
                  } else {
                    logger.warn(`[管理员批量操作] 恢复通知邮件发送失败: ${targetUser.email} - ${result.error}`);
                  }
                })
                .catch((e) => {
                  logger.warn(`[管理员批量操作] 恢复通知邮件发送异常: ${targetUser.email}`, e);
                });
            }
          }
        } catch (notifyError) {
          logger.warn("[管理员批量用户操作] 发送账号状态通知邮件失败:", notifyError);
        }
      }

      logger.warn("[Admin] 批量用户操作", {
        adminId: req.user.id,
        adminUsername: req.user.username,
        action,
        requested: userIds.length,
        processed,
        failed,
      });

      return res.json({
        success: failed === 0,
        action,
        requested: userIds.length,
        processed,
        failed,
        results,
      });
    } catch (error) {
      logger.error("批量用户操作失败:", error);
      return res.status(500).json({ error: "批量用户操作失败" });
    }
  },

  deleteUser: async (req: Request, res: Response) => {
    try {
      // 路径参数格式校验
      if (!isValidUserId(req.params.id)) {
        return res.status(400).json({ error: "非法的用户 ID" });
      }

      const user = await UserStorage.getUserById(req.params.id);
      if (!user) {
        return res.status(404).json({ error: "用户不存在" });
      }

      // 禁止管理员自我删除（防止锁死系统）
      if (req.user?.id === user.id) {
        return res.status(403).json({ error: "不允许删除自身账户" });
      }

      // 禁止删除最后一个超级管理员（防止锁死系统）
      if (user.role === "superadmin") {
        const allUsers = await UserStorage.getAllUsers();
        const superadminCount = allUsers.filter((u) => u.role === "superadmin").length;
        if (superadminCount <= 1) {
          return res.status(409).json({ error: "无法删除最后一个超级管理员" });
        }
      }

      // RC-01: 软删除（打 deletedAt 标记 + 凭据失效），并记下操作者，供后续调查调取。
      await UserStorage.deleteUser(user.id, { by: req.user?.id, reason: "admin_delete_single" });

      // 发送账号删除通知
      if (user.email) {
        const { generateAccountDeletedEmailHtml } = require("../../templates/emailTemplates");
        const changeTime = new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" });
        const emailHtml = generateAccountDeletedEmailHtml(user.username, changeTime);
        sendEmail({
          to: user.email,
          subject: "Synapse 账户注销成功通知",
          html: emailHtml,
          logTag: "账户删除通知",
          // 安全/账户事件通知（由合法操作触发，不可被匿名滥用），不占用也不受验证码发送配额限制。
          checkQuota: false,
        })
          .then((result) => {
            if (result.success) {
              logger.info(`[账户删除通知] 成功发送到: ${user.email}`);
            } else {
              logger.warn(`[账户删除通知] 发送失败: ${user.email} - ${result.error}`);
            }
          })
          .catch((e) => {
            logger.warn(`[账户删除通知] 发送异常: ${user.email}`, e);
          });
      }

      const deletedUser = stripSensitiveUserFields(user);
      res.json(deletedUser);
    } catch (error) {
      logger.error("删除用户失败:", error);
      res.status(500).json({ error: "删除用户失败" });
    }
  },
};

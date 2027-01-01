import logger from "./logger";
import {
  type AccountSecurityFacts,
  getPrimaryAdminAuthUser,
  getUserAuthByEmail,
  getUserAuthByUsername,
  incrementUserDailyUsageAtomic,
  getUserUsageDay,
  verifyAndMigrateUserPassword,
  type AdminUserListPageResult,
  type AdminUserListQueryParams,
  type AdminUserListStats,
} from "../services/account/userService";
import { sendEmail } from "../services/email/emailSender";
import { generateUsageAlertEmailHtml } from "../templates/emailTemplates";
import { getUserStorageProvider } from "./userStorageProvider";
import { isIdentityRetired, normalizeEmailCanonical } from "../services/account/blockedIdentityService";
import type { User } from "./userStorageTypes";
import { userValidationService } from "./userValidationService";
import { syncCapAccountDeleted, syncCapAccountUser } from "../services/capAccountProtection/capAccountSyncService";

const CAP_SYNC_RELEVANT_FIELDS: ReadonlyArray<keyof User> = [
  "email",
  "username",
  "totpEnabled",
  "passkeyEnabled",
  "passkeyCredentials",
  "backupCodes",
  "role",
  "accountStatus",
  "avatarUrl",
  "riskTier",
  "authProvider",
];

const DAILY_LIMIT = 5;

const buildNewUser = (username: string, email: string, password: string): User => ({
  id: Date.now().toString(),
  username,
  email,
  // RC-05：注册查重要按规范化邮箱做，创建时就把键写下来（否则下次注册无法命中）。
  emailCanonical: normalizeEmailCanonical(email),
  password,
  role: "user",
  dailyUsage: 0,
  lastUsageDate: new Date().toISOString(),
  createdAt: new Date().toISOString(),
  isTranslationEnabled: true,
  translationAccessUntil: "",
  accountStatus: "active",
});

const getUserById = async (userId: string): Promise<User | null> => getUserStorageProvider().getUserById(userId);
const getUserByEmail = async (email: string): Promise<User | null> => getUserStorageProvider().getUserByEmail(email);
const getUserByEmailCanonical = async (canonical: string): Promise<User | null> => {
  const provider = getUserStorageProvider();
  // 声明为可选：旧替身/自定义 provider 可能没实现；缺失时按“查不到”处理（新键的兼容路径）。
  if (typeof provider.getUserByEmailCanonical !== "function") return null;
  return provider.getUserByEmailCanonical(canonical);
};
const getUserByUsername = async (username: string): Promise<User | null> =>
  getUserStorageProvider().getUserByUsername(username);
const updateUser = async (userId: string, updates: Partial<User>): Promise<User | null> =>
  getUserStorageProvider().updateUser(userId, updates);

const maybeSendUsageAlert = async (user: User, dailyUsage: number): Promise<void> => {
  if (!user.email || user.role === "admin" || user.role === "superadmin") {
    return;
  }

  const usagePercent = (dailyUsage / DAILY_LIMIT) * 100;
  if (usagePercent !== 80 && usagePercent !== 100) {
    return;
  }

  try {
    const time = new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" });
    const emailHtml = generateUsageAlertEmailHtml(user.username, `${usagePercent}%`, dailyUsage, DAILY_LIMIT, time);
    sendEmail({
      to: user.email,
      subject: `Synapse 每日用量警报 (${usagePercent}%)`,
      html: emailHtml,
      logTag: "用量警报通知",
      // 安全/账户事件通知（由合法操作触发，不可被匿名滥用），不占用也不受验证码发送配额限制。
      checkQuota: false,
    })
      .then((result) => {
        if (result.success) {
          logger.info(`[用量警报通知] 成功发送到 ${user.email}`);
        } else {
          logger.warn(`[用量警报通知] 发送失败: ${user.email} - ${result.error}`);
        }
      })
      .catch((error: unknown) => {
        logger.warn(`[用量警报通知] 发送异常: ${user.email}`, error);
      });
  } catch (error) {
    logger.warn("[用量警报通知] 发送通知邮件失败:", error);
  }
};

export const userRepository = {
  getDailyLimit(): number {
    return DAILY_LIMIT;
  },

  async getAllUsers(): Promise<User[]> {
    return getUserStorageProvider().getAllUsers();
  },

  async getAdminUserList(opts: { includeFingerprints?: boolean } = {}): Promise<User[]> {
    const provider = getUserStorageProvider();
    if (typeof provider.getAdminUserList === "function") {
      return provider.getAdminUserList(opts);
    }
    return provider.getAllUsers();
  },

  async getAdminUserListPage(
    query: AdminUserListQueryParams,
    includeFingerprints: boolean,
  ): Promise<AdminUserListPageResult> {
    const provider = getUserStorageProvider();
    if (typeof provider.getAdminUserListPage === "function") {
      return provider.getAdminUserListPage(query, includeFingerprints);
    }
    // 兜底：provider 不支持分页时退化为全量读取 + 内存分页（stats 为空，不影响主链路）
    const all =
      typeof provider.getAdminUserList === "function"
        ? await provider.getAdminUserList({ includeFingerprints })
        : [];
    const total = all.length;
    const start = (query.page - 1) * query.pageSize;
    const users = all.slice(start, start + query.pageSize);
    const emptyStats: AdminUserListStats = {
      total: 0, users: 0, admins: 0, superadmins: 0, trusted: 0, active: 0, suspended: 0,
      totpEnabled: 0, passkeyEnabled: 0, fingerprintRequired: 0, withFingerprints: 0,
      ticketViolated: 0, ticketBanned: 0, translationDisabled: 0, translationLimited: 0, totalDailyUsage: 0,
    };
    return { users, total, stats: emptyStats, filteredStats: emptyStats };
  },

  async getPrimaryAdminAuthUser() {
    return getPrimaryAdminAuthUser();
  },

  async createUser(username: string, email: string, password: string): Promise<User | null> {
    const existUserByName = await getUserByUsername(username);
    const existUserByEmail = await getUserByEmail(email);
    // RC-05：规范化邮箱也查一遍 —— 只查原值会被 `+tag` / gmail 点号变体绕过（同一信箱可重复注册）。
    const existUserByCanonical = await getUserByEmailCanonical(normalizeEmailCanonical(email));
    if (existUserByName || existUserByEmail || existUserByCanonical) {
      return null;
    }

    // RC-47：已退役身份不得再次用于注册 —— 防“注销再注册洗白风险档”的关键闸门。
    // 放在这一层（而不是只在控制器）是因为所有建号路径都经过它：
    // 本地注册、邮箱验证链接、Google/LinuxDo 首次登录建号。
    // 失败语义 fail-closed：读墓碑出错就直接抛（不让上层当成“没墓碑”而放行）。
    if (await isIdentityRetired(email)) {
      logger.warn("[UserRepository] 拒绍已退役身份注册（RC-47）", { username });
      return null;
    }

    try {
      const created = await getUserStorageProvider().createUser(buildNewUser(username, email, password));
      if (created) {
        void syncCapAccountUser(created);
      }
      return created;
    } catch (error) {
      // Two concurrent registrations can both pass the check above and race on the
      // DB unique index; surface the same "already exists" semantics instead of a raw E11000.
      if (error && typeof error === "object" && "code" in error && (error as { code?: number }).code === 11000) {
        return null;
      }
      throw error;
    }
  },

  async authenticateUser(identifier: string, password: string): Promise<User | null> {
    const sanitizedIdentifier = userValidationService.sanitizeInput(identifier);
    // 邮箱账号包含 @，而 getUserAuthByUsername 对非用户名字符串直接抛"非法的用户名"；
    // 必须先按形态分流，否则邮箱登录会抛错而不是走邮箱查询。
    const user = sanitizedIdentifier.includes("@")
      ? await getUserAuthByEmail(sanitizedIdentifier)
      : await getUserAuthByUsername(sanitizedIdentifier);

    if (!user) {
      return null;
    }

    const result = await verifyAndMigrateUserPassword(user, password);
    return result.valid ? result.user : null;
  },

  async getUserById(id: string): Promise<User | null> {
    return getUserById(id);
  },

  async getUserSecretsById(id: string): Promise<User | null> {
    const provider = getUserStorageProvider();
    if (typeof provider.getUserSecretsById === "function") {
      return provider.getUserSecretsById(id);
    }
    return provider.getUserById(id);
  },

  /**
   * 账号安全总览的窄事实。provider 不支持时返回 `null`，调用方按「未知」处理
   * （而不是当成「没有密码 / 恢复码为 0」）。
   */
  async getAccountSecurityFacts(id: string): Promise<AccountSecurityFacts | null> {
    const provider = getUserStorageProvider();
    if (typeof provider.getAccountSecurityFacts === "function") {
      return provider.getAccountSecurityFacts(id);
    }
    return null;
  },

  async consumeTotpCounter(id: string, counter: number): Promise<boolean> {
    const provider = getUserStorageProvider();
    // G2-13 / TOTP 重放：**必须 fail-closed**。
    // 原先这里缺方法时 `return true` —— 那等于「存储层不支持重放防护 ⇒ 所有验证码都能重复用」，
    // 而且没有任何日志能看出这件事发生了。改为抛错，由调用方（totpVerificationService）
    // 明确回 503 + 稳定 code，既不放行也可诊断。
    if (typeof provider.consumeTotpCounter !== "function") {
      throw new Error("用户存储未实现 consumeTotpCounter：拒绝 TOTP 验证以避免验证码可重复使用");
    }
    return provider.consumeTotpCounter(id, counter);
  },

  async consumePendingChallenge(id: string, expectedChallenge: string): Promise<User | null> {
    const provider = getUserStorageProvider();
    if (typeof provider.consumePendingChallenge === "function") {
      return provider.consumePendingChallenge(id, expectedChallenge);
    }
    return provider.getUserById(id);
  },

  async getUserByEmail(email: string): Promise<User | null> {
    return getUserByEmail(email);
  },

  async getUserByEmailCanonical(canonical: string): Promise<User | null> {
    return getUserByEmailCanonical(canonical);
  },

  async getUserByEmailCaseInsensitive(email: string): Promise<User | null> {
    if (!email || typeof email !== "string") {
      return null;
    }
    const provider = getUserStorageProvider();
    if (typeof provider.getUserByEmailCaseInsensitive === "function") {
      return provider.getUserByEmailCaseInsensitive(email);
    }
    return null;
  },

  async getUserByUsername(username: string): Promise<User | null> {
    return getUserByUsername(username);
  },

  async getUserByToken(token: string): Promise<User | null> {
    if (!token || typeof token !== "string") {
      return null;
    }
    const provider = getUserStorageProvider();
    if (typeof provider.getUserByToken === "function") {
      return provider.getUserByToken(token);
    }
    return null;
  },

  async getUsersByIds(ids: string[]): Promise<User[]> {
    if (!ids || ids.length === 0) return [];
    const provider = getUserStorageProvider();
    if (typeof provider.getUsersByIds === "function") {
      return provider.getUsersByIds(ids);
    }
    return provider.getAllUsers().then((users) => users.filter((u) => ids.includes(u.id)));
  },

  async bulkUpdateUsers(ops: Array<{ updateOne: { filter: Record<string, unknown>; update: Record<string, unknown> } }>): Promise<void> {
    if (!ops || ops.length === 0) return;
    const provider = getUserStorageProvider();
    if (typeof provider.bulkUpdateUsers === "function") {
      await provider.bulkUpdateUsers(ops);
    } else {
      // Fallback: sequential updates
      for (const op of ops) {
        const id = op.updateOne.filter.id as string;
        const updates = op.updateOne.update.$set as Partial<User>;
        if (id && updates) {
          await provider.updateUser(id, updates);
        }
      }
    }
  },

  async getUserByLinuxDoId(linuxdoId: string): Promise<User | null> {
    if (!linuxdoId || typeof linuxdoId !== "string") {
      return null;
    }
    return getUserStorageProvider().getUserByLinuxDoId(linuxdoId);
  },

  async updateUser(userId: string, updates: Partial<User>): Promise<User | null> {
    const updated = await getUserStorageProvider().updateUser(userId, updates);
    if (updated && CAP_SYNC_RELEVANT_FIELDS.some((field) => Object.prototype.hasOwnProperty.call(updates, field))) {
      void syncCapAccountUser(updated);
    }
    return updated;
  },

  async deleteUser(userId: string, options: { by?: string; reason?: string } = {}): Promise<boolean> {
    const deleted = await getUserStorageProvider().deleteUser(userId, options);
    if (deleted) {
      void syncCapAccountDeleted(userId);
    }
    return deleted;
  },

  /**
   * 物理删除：仅限注册流程回滚。provider 未实现时 fail-closed 抛错，
   * 不能静默回退到软删除（那会留下占着邮箱的幽灵账号）。
   */
  async hardDeleteUser(userId: string): Promise<boolean> {
    const provider = getUserStorageProvider();
    if (typeof provider.hardDeleteUser !== "function") {
      throw new Error("当前存储后端不支持 hardDeleteUser");
    }
    const deleted = await provider.hardDeleteUser(userId);
    if (deleted) {
      void syncCapAccountDeleted(userId);
    }
    return deleted;
  },

  async getRemainingUsage(userId: string): Promise<number> {
    const user = await getUserById(userId);
    if (!user) return 0;
    if (user.role === "admin" || user.role === "superadmin") return Infinity;

    const today = getUserUsageDay();
    let lastUsageDate = "";
    try {
      lastUsageDate = getUserUsageDay(new Date(user.lastUsageDate));
    } catch {
      return DAILY_LIMIT;
    }

    if (!user.lastUsageDate || lastUsageDate === "Invalid Date") return DAILY_LIMIT;
    if (today !== lastUsageDate) return DAILY_LIMIT;
    return DAILY_LIMIT - user.dailyUsage;
  },

  async incrementUsage(userId: string): Promise<boolean> {
    const user = await getUserById(userId);
    if (!user) return false;
    if (user.role === "admin" || user.role === "superadmin") return true;
    const result = await incrementUserDailyUsageAtomic(userId, DAILY_LIMIT);
    if (!result.success || !result.user) {
      return false;
    }
    await maybeSendUsageAlert(result.user, result.user.dailyUsage);
    return true;
  },
};

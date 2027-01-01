import logger from "./logger";
import { emitUserAuthorityChanged } from "./userAuthorityEvents";
import { userBootstrapService } from "./userBootstrapService";
import { userRepairService } from "./userRepairService";
import { userRepository } from "./userRepository";
import type { AccountSecurityFacts, AdminUserListPageResult, AdminUserListQueryParams } from "../services/account/userService";
import type { User, ValidationError } from "./userStorageTypes";
import { InputValidationError, userValidationService } from "./userValidationService";

export type { User, ValidationError } from "./userStorageTypes";
export { InputValidationError } from "./userValidationService";

export class UserStorage {
  public static sanitizeInput(input: string | undefined): string {
    return userValidationService.sanitizeInput(input);
  }

  public static validateUserInput(
    username: string,
    password: string,
    email?: string,
    isRegistration: boolean = false,
  ): ValidationError[] {
    return userValidationService.validateUserInput(username, password, email, isRegistration);
  }

  public static async checkPassword(user: User, password: string): Promise<boolean> {
    return userValidationService.checkPassword(user, password);
  }

  public static async isHealthy(): Promise<boolean> {
    return userRepairService.isHealthy();
  }

  public static async tryFix(): Promise<boolean> {
    return userRepairService.tryFix();
  }

  public static async getAllUsers(): Promise<User[]> {
    return userRepository.getAllUsers();
  }

  public static async getAdminUserList(opts: { includeFingerprints?: boolean } = {}): Promise<User[]> {
    return userRepository.getAdminUserList(opts);
  }

  public static async getAdminUserListPage(
    query: AdminUserListQueryParams,
    includeFingerprints: boolean,
  ): Promise<AdminUserListPageResult> {
    return userRepository.getAdminUserListPage(query, includeFingerprints);
  }

  public static async getPrimaryAdminAuthUser() {
    return userRepository.getPrimaryAdminAuthUser();
  }

  public static async createUser(username: string, email: string, password: string): Promise<User | null> {
    const errors = this.validateUserInput(username, password, email, true);
    if (errors.length > 0) {
      logger.error("[UserStorage] 创建用户失败: 输入验证失败", { username, email, errors });
      throw new InputValidationError(errors);
    }

    const user = await userRepository.createUser(username, email, password);
    if (!user) {
      throw new InputValidationError([{ field: "username", message: "用户名或邮箱已存在" }]);
    }
    return user;
  }

  public static async authenticateUser(identifier: string, password: string): Promise<User | null> {
    const sanitizedIdentifier = this.sanitizeInput(identifier);
    const errors: ValidationError[] = [];

    if (!sanitizedIdentifier) {
      errors.push({ field: "username", message: "用户名不能为空" });
    }
    if (!password) {
      errors.push({ field: "password", message: "密码不能为空" });
    }

    if (sanitizedIdentifier && !sanitizedIdentifier.includes("@")) {
      errors.push(...this.validateUserInput(sanitizedIdentifier, password, undefined, false));
    }

    if (errors.length > 0) {
      logger.error("[UserStorage] authenticateUser 输入验证失败", { identifier: sanitizedIdentifier, errors });
      throw new InputValidationError(errors);
    }
    return userRepository.authenticateUser(sanitizedIdentifier, password);
  }

  public static async getUserById(id: string): Promise<User | null> {
    return userRepository.getUserById(id);
  }

  public static async getUserSecretsById(id: string): Promise<User | null> {
    return userRepository.getUserSecretsById(id);
  }

  /** 账号安全总览的窄事实（有没有密码材料 / 恢复码余量），不透出秘密本体。 */
  public static async getAccountSecurityFacts(id: string): Promise<AccountSecurityFacts | null> {
    return userRepository.getAccountSecurityFacts(id);
  }

  public static async consumeTotpCounter(id: string, counter: number): Promise<boolean> {
    return userRepository.consumeTotpCounter(id, counter);
  }

  public static async consumePendingChallenge(id: string, expectedChallenge: string): Promise<User | null> {
    return userRepository.consumePendingChallenge(id, expectedChallenge);
  }

  public static async getUserByEmail(email: string): Promise<User | null> {
    return userRepository.getUserByEmail(email);
  }

  /** RC-05：按规范化邮箱查活跃账号（注册查重用）。 */
  public static async getUserByEmailCanonical(canonical: string): Promise<User | null> {
    return userRepository.getUserByEmailCanonical(canonical);
  }

  public static async getUserByEmailCaseInsensitive(email: string): Promise<User | null> {
    return userRepository.getUserByEmailCaseInsensitive(email);
  }

  public static async getUserByUsername(username: string): Promise<User | null> {
    return userRepository.getUserByUsername(username);
  }

  public static async getUserByToken(token: string): Promise<User | null> {
    return userRepository.getUserByToken(token);
  }

  public static async getUsersByIds(ids: string[]): Promise<User[]> {
    return userRepository.getUsersByIds(ids);
  }

  public static async bulkUpdateUsers(ops: Array<{ updateOne: { filter: Record<string, unknown>; update: Record<string, unknown> } }>): Promise<void> {
    return userRepository.bulkUpdateUsers(ops);
  }

  public static async getUserByLinuxDoId(linuxdoId: string): Promise<User | null> {
    return userRepository.getUserByLinuxDoId(linuxdoId);
  }

  public static async updateUser(userId: string, updates: Partial<User>): Promise<User | null> {
    const updated = await userRepository.updateUser(userId, updates);
    const authorityChanged = ["role", "accountStatus", "disabled"].some((field) =>
      Object.prototype.hasOwnProperty.call(updates, field),
    );
    if (updated && authorityChanged) {
      emitUserAuthorityChanged(userId, "updated");
    }
    return updated;
  }

  public static async deleteUser(
    userId: string,
    options: { by?: string; reason?: string } = {},
  ): Promise<boolean> {
    // RC-01: 语义已改为软删除（打标记 + 凭据失效），仍会广播权限变更事件，
    // 使下游缓存（权限、名额）立刻失效。
    const deleted = await userRepository.deleteUser(userId, options);
    if (deleted) {
      emitUserAuthorityChanged(userId, "deleted");
    }
    return deleted;
  }

  /**
   * 物理删除用户：**仅限注册流程回滚**（邀请码消费失败、邮箱验证落库失败等）。
   * 不要用它处理用户/管理员删号 —— 那会破坏 RC-21/RC-22 要求的取证保留。
   */
  public static async hardDeleteUser(userId: string): Promise<boolean> {
    const deleted = await userRepository.hardDeleteUser(userId);
    if (deleted) {
      emitUserAuthorityChanged(userId, "deleted");
    }
    return deleted;
  }

  public static async getRemainingUsage(userId: string): Promise<number> {
    return userRepository.getRemainingUsage(userId);
  }

  public static getDailyLimit(): number {
    return userRepository.getDailyLimit();
  }

  public static async incrementUsage(userId: string): Promise<boolean> {
    return userRepository.incrementUsage(userId);
  }

  public static initializeMongoListener(): void {
    userRepairService.initializeMongoListener();
  }

  public static disableAutoSwitch(): void {
    userRepairService.disableAutoSwitch();
  }

  public static enableAutoSwitch(): void {
    userRepairService.enableAutoSwitch();
  }

  public static async autoCheckAndFix(): Promise<{ healthy: boolean; fixed: boolean; mode: string; message: string }> {
    return userRepairService.autoCheckAndFix();
  }

  public static async initializeDatabase(): Promise<{ initialized: boolean; message: string }> {
    return userBootstrapService.initializeDatabase();
  }
}

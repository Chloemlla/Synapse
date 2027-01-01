/**
 * 工作空间服务 - Workspace Service
 * 提供团队工作空间管理、成员邀请和设置功能
 *
 * Requirements: 4.1, 4.2, 4.3, 4.4, 4.5
 */

import crypto from "node:crypto";
import InvitationModel, { type IInvitation } from "../../models/invitationModel";
import WorkspaceModel, { type IWorkspace } from "../../models/workspaceModel";
import type { Invitation, Workspace, WorkspaceMember, WorkspaceSettings } from "../../types/workspace";
import logger from "../../utils/logger";
import { userRepository } from "../../utils/userRepository";

// 默认成员限制
const DEFAULT_MEMBER_LIMIT = 10;

// 邀请过期时间（7天）
const INVITATION_EXPIRY_DAYS = 7;

// 错误代码
export const WorkspaceErrorCodes = {
  WORKSPACE_NOT_FOUND: "WS_001",
  MEMBER_LIMIT_REACHED: "WS_002",
  PERMISSION_DENIED: "WS_003",
  INVITATION_EXPIRED: "WS_004",
  INVITATION_NOT_FOUND: "WS_005",
  ALREADY_MEMBER: "WS_006",
  INVALID_ROLE: "WS_007",
  MEMBER_NOT_FOUND: "WS_008",
};

/**
 * 工作空间错误类
 */
export class WorkspaceError extends Error {
  constructor(
    message: string,
    public code: string,
  ) {
    super(message);
    this.name = "WorkspaceError";
  }
}

/**
 * 工作空间服务类
 */
export class WorkspaceService {
  /**
   * 生成唯一的工作空间ID
   * @returns 唯一ID字符串
   */
  private generateUniqueId(): string {
    const timestamp = Date.now().toString(36);
    // G4-09: 邀请/空间 ID 是加入凭据，改用密码学安全随机源，禁用 Math.random()
    const randomPart = crypto.randomBytes(12).toString("base64url");
    return `ws-${timestamp}-${randomPart}`;
  }

  /**
   * 生成唯一的邀请ID
   * @returns 唯一ID字符串
   */
  private generateInvitationId(): string {
    const timestamp = Date.now().toString(36);
    const randomPart = crypto.randomBytes(12).toString("base64url");
    return `inv-${timestamp}-${randomPart}`;
  }

  /**
   * 创建工作空间
   * Requirements: 4.1
   *
   * @param creatorId 创建者用户ID
   * @param name 工作空间名称
   * @param description 工作空间描述（可选）
   * @returns 创建的工作空间
   */
  async createWorkspace(creatorId: string, name: string, description: string = ""): Promise<Workspace> {
    try {
      const now = new Date();
      const workspaceId = this.generateUniqueId();

      // 创建者自动成为管理员（Requirements 4.1）
      const creatorMember: WorkspaceMember = {
        userId: creatorId,
        role: "admin",
        joinedAt: now,
        invitedBy: creatorId, // 创建者自己邀请自己
      };

      const defaultSettings: WorkspaceSettings = {
        allowPublicSharing: false,
        defaultPermission: "viewer",
        notificationsEnabled: true,
      };

      const workspaceData = {
        id: workspaceId,
        name,
        description,
        creatorId,
        members: [creatorMember],
        settings: defaultSettings,
        memberLimit: DEFAULT_MEMBER_LIMIT,
        createdAt: now,
        updatedAt: now,
      };

      const workspace = await WorkspaceModel.create(workspaceData);

      logger.info(`[WorkspaceService] 创建工作空间成功: ${workspaceId}, 创建者: ${creatorId}`);

      return this.toWorkspace(workspace);
    } catch (error) {
      logger.error("[WorkspaceService] 创建工作空间失败:", error);
      throw error;
    }
  }

  /**
   * 获取工作空间成员列表
   * Requirements: 4.1
   *
   * @param workspaceId 工作空间ID
   * @returns 成员列表
   */
  async getWorkspaceMembers(workspaceId: string): Promise<WorkspaceMember[]> {
    try {
      const workspace = await WorkspaceModel.findOne({ id: workspaceId }).lean();

      if (!workspace) {
        throw new WorkspaceError(`工作空间不存在: ${workspaceId}`, WorkspaceErrorCodes.WORKSPACE_NOT_FOUND);
      }

      return workspace.members;
    } catch (error) {
      if (error instanceof WorkspaceError) throw error;
      logger.error("[WorkspaceService] 获取工作空间成员失败:", error);
      throw error;
    }
  }

  /**
   * 获取工作空间详情
   *
   * @param workspaceId 工作空间ID
   * @returns 工作空间详情
   */
  async getWorkspace(workspaceId: string): Promise<Workspace> {
    try {
      const workspace = await WorkspaceModel.findOne({ id: workspaceId }).lean();

      if (!workspace) {
        throw new WorkspaceError(`工作空间不存在: ${workspaceId}`, WorkspaceErrorCodes.WORKSPACE_NOT_FOUND);
      }

      return this.toWorkspace(workspace);
    } catch (error) {
      if (error instanceof WorkspaceError) throw error;
      logger.error("[WorkspaceService] 获取工作空间详情失败:", error);
      throw error;
    }
  }

  /**
   * 邀请成员加入工作空间
   * Requirements: 4.2, 4.5
   *
   * @param workspaceId 工作空间ID
   * @param inviterId 邀请者用户ID
   * @param inviteeEmail 被邀请者邮箱
   * @param role 分配的角色
   * @returns 邀请对象
   */
  async inviteMember(
    workspaceId: string,
    inviterId: string,
    inviteeEmail: string,
    role: "editor" | "reviewer" | "viewer",
  ): Promise<Invitation> {
    try {
      // 获取工作空间
      const workspace = await WorkspaceModel.findOne({ id: workspaceId }).lean();

      if (!workspace) {
        throw new WorkspaceError(`工作空间不存在: ${workspaceId}`, WorkspaceErrorCodes.WORKSPACE_NOT_FOUND);
      }

      // 检查邀请者权限（只有管理员可以邀请）
      const inviter = workspace.members.find((m: WorkspaceMember) => m.userId === inviterId);
      if (!inviter || inviter.role !== "admin") {
        throw new WorkspaceError("只有管理员可以邀请成员", WorkspaceErrorCodes.PERMISSION_DENIED);
      }

      // 检查成员数量限制（Requirements 4.5）
      if (workspace.members.length >= workspace.memberLimit) {
        throw new WorkspaceError(
          `工作空间已达到成员上限 (${workspace.memberLimit})`,
          WorkspaceErrorCodes.MEMBER_LIMIT_REACHED,
        );
      }

      // 验证角色
      if (!["editor", "reviewer", "viewer"].includes(role)) {
        throw new WorkspaceError(`无效的角色: ${role}`, WorkspaceErrorCodes.INVALID_ROLE);
      }

      const now = new Date();
      const expiresAt = new Date(now.getTime() + INVITATION_EXPIRY_DAYS * 24 * 60 * 60 * 1000);

      const invitationData = {
        id: this.generateInvitationId(),
        workspaceId,
        inviteeEmail,
        role,
        status: "pending" as const,
        createdAt: now,
        expiresAt,
      };

      const invitation = await InvitationModel.create(invitationData);

      logger.info(`[WorkspaceService] 创建邀请成功: ${invitation.id}, 工作空间: ${workspaceId}, 邮箱: ${inviteeEmail}`);

      return this.toInvitation(invitation);
    } catch (error) {
      if (error instanceof WorkspaceError) throw error;
      logger.error("[WorkspaceService] 邀请成员失败:", error);
      throw error;
    }
  }

  /**
   * 接受邀请加入工作空间
   * Requirements: 4.3
   *
   * @param invitationId 邀请ID
   * @param userId 接受邀请的用户ID
   * @returns 新成员信息
   */
  async acceptInvitation(invitationId: string, userId: string): Promise<WorkspaceMember> {
    try {
      // 读取邀请与工作空间做轻量前置检查（避免不必要的原子写）
      const existingInvitation = await InvitationModel.findOne({ id: invitationId }).lean();
      if (!existingInvitation) {
        throw new WorkspaceError(`邀请不存在: ${invitationId}`, WorkspaceErrorCodes.INVITATION_NOT_FOUND);
      }
      if (existingInvitation.status !== "pending") {
        throw new WorkspaceError(
          `邀请已${existingInvitation.status === "accepted" ? "被接受" : existingInvitation.status === "declined" ? "被拒绝" : "过期"}`,
          WorkspaceErrorCodes.INVITATION_EXPIRED,
        );
      }

      // G7-10: the invitation's invitee email must match the accepting user.
      // The invitation ID is a capability credential, so merely possessing it
      // must not grant membership — the recipient's identity has to be checked.
      if (existingInvitation.inviteeEmail) {
        const user = await userRepository.getUserById(userId);
        const userEmail = user?.email?.trim().toLowerCase();
        const inviteeEmail = existingInvitation.inviteeEmail.trim().toLowerCase();
        if (!userEmail || userEmail !== inviteeEmail) {
          throw new WorkspaceError(
            "该邀请不是发给当前用户的",
            WorkspaceErrorCodes.PERMISSION_DENIED,
          );
        }
      }

      const workspace = await WorkspaceModel.findOne({ id: existingInvitation.workspaceId }).lean();
      if (!workspace) {
        throw new WorkspaceError(`工作空间不存在: ${existingInvitation.workspaceId}`, WorkspaceErrorCodes.WORKSPACE_NOT_FOUND);
      }

      const existingMember = workspace.members.find((m: WorkspaceMember) => m.userId === userId);
      if (existingMember) {
        throw new WorkspaceError("用户已经是工作空间成员", WorkspaceErrorCodes.ALREADY_MEMBER);
      }
      if (workspace.members.length >= workspace.memberLimit) {
        throw new WorkspaceError(
          `工作空间已达到成员上限 (${workspace.memberLimit})`,
          WorkspaceErrorCodes.MEMBER_LIMIT_REACHED,
        );
      }

      // G4-10: 原子消费邀请——只有仍为 pending 的邀请会被置为 accepted，并发重复接受只有一个成功
      const invitation = await InvitationModel.findOneAndUpdate(
        { id: invitationId, status: "pending" },
        { status: "accepted" },
        { returnDocument: "after" },
      );
      if (!invitation) {
        throw new WorkspaceError("邀请已被使用或过期", WorkspaceErrorCodes.INVITATION_EXPIRED);
      }

      // 消费后再次校验过期时间（若消费瞬间恰好过期，回滚为 expired）
      if (new Date() > invitation.expiresAt) {
        await InvitationModel.updateOne({ id: invitationId }, { status: "expired" });
        throw new WorkspaceError("邀请已过期", WorkspaceErrorCodes.INVITATION_EXPIRED);
      }

      const now = new Date();

      const newMember: WorkspaceMember = {
        userId,
        role: invitation.role,
        joinedAt: now,
        invitedBy: workspace.creatorId,
      };

      // G4-10: 原子入组——members.userId 不存在才 push，且成员数未达上限，杜绝并发重复成员
      const result = await WorkspaceModel.updateOne(
        {
          id: invitation.workspaceId,
          "members.userId": { $ne: userId },
          $expr: { $lt: [{ $size: { $ifNull: ["$members", []] } }, { $ifNull: ["$memberLimit", 10] }] },
        },
        {
          $push: { members: newMember },
          $set: { updatedAt: now },
        },
      );

      if (Number(result.modifiedCount || 0) === 0) {
        // 入组条件可能在前置读取后变化；未写入成员时恢复仍有效的邀请。
        await InvitationModel.updateOne(
          { id: invitationId, status: "accepted", expiresAt: { $gt: new Date() } },
          { $set: { status: "pending" } },
        );
        throw new WorkspaceError(
          "加入工作空间失败：已是成员或成员数已达上限",
          WorkspaceErrorCodes.MEMBER_LIMIT_REACHED,
        );
      }

      logger.info(`[WorkspaceService] 用户 ${userId} 接受邀请加入工作空间 ${invitation.workspaceId}`);

      return newMember;
    } catch (error) {
      if (error instanceof WorkspaceError) throw error;
      logger.error("[WorkspaceService] 接受邀请失败:", error);
      throw error;
    }
  }

  /**
   * IN-1：被邀请人主动拒绍邀请。
   *
   * IN-2：与 `acceptInvitation` 使用同一套邮箱归属校验——invitation id 是能力凭证，
   * 仅持有它不能替他人拒绍（否则任何人拿到 id 就能把别人的邀请废掉）。
   */
  async declineInvitation(invitationId: string, userId: string): Promise<Invitation> {
    try {
      const invitation = await InvitationModel.findOne({ id: invitationId }).lean();
      if (!invitation) {
        throw new WorkspaceError(`邀请不存在: ${invitationId}`, WorkspaceErrorCodes.INVITATION_NOT_FOUND);
      }
      if (invitation.status !== "pending") {
        throw new WorkspaceError("邀请已处理", WorkspaceErrorCodes.INVITATION_EXPIRED);
      }
      if (invitation.inviteeEmail) {
        const user = await userRepository.getUserById(userId);
        const userEmail = user?.email?.trim().toLowerCase();
        const inviteeEmail = invitation.inviteeEmail.trim().toLowerCase();
        if (!userEmail || userEmail !== inviteeEmail) {
          throw new WorkspaceError("该邀请不是发给当前用户的", WorkspaceErrorCodes.PERMISSION_DENIED);
        }
      }

      const updated = await InvitationModel.findOneAndUpdate(
        { id: invitationId, status: "pending" },
        { $set: { status: "declined" } },
        { returnDocument: "after" },
      ).lean();
      if (!updated) {
        throw new WorkspaceError("邀请已处理", WorkspaceErrorCodes.INVITATION_EXPIRED);
      }

      logger.info(`[WorkspaceService] 用户 ${userId} 拒绍了邀请 ${invitationId}`);
      return this.toInvitation(updated);
    } catch (error) {
      if (error instanceof WorkspaceError) throw error;
      logger.error("[WorkspaceService] 拒绍邀请失败:", error);
      throw error;
    }
  }

  /**
   * IN-1：邀请人/工作空间管理员撤回尚未处理的邀请。
   * 只有工作空间管理员（含邀请人自己）能撤回，且已处理的邀请不能被覆盖。
   */
  async revokeInvitation(invitationId: string, actorId: string): Promise<Invitation> {
    try {
      const invitation = await InvitationModel.findOne({ id: invitationId }).lean();
      if (!invitation) {
        throw new WorkspaceError(`邀请不存在: ${invitationId}`, WorkspaceErrorCodes.INVITATION_NOT_FOUND);
      }
      const workspace = await WorkspaceModel.findOne({ id: invitation.workspaceId }).lean();
      if (!workspace) {
        throw new WorkspaceError(
          `工作空间不存在: ${invitation.workspaceId}`,
          WorkspaceErrorCodes.WORKSPACE_NOT_FOUND,
        );
      }
      const actor = workspace.members.find((m: WorkspaceMember) => m.userId === actorId);
      if (!actor || actor.role !== "admin") {
        throw new WorkspaceError("只有工作空间管理员可以撤回邀请", WorkspaceErrorCodes.PERMISSION_DENIED);
      }

      const updated = await InvitationModel.findOneAndUpdate(
        { id: invitationId, status: "pending" },
        { $set: { status: "revoked" } },
        { returnDocument: "after" },
      ).lean();
      if (!updated) {
        throw new WorkspaceError("邀请已处理，无法撤回", WorkspaceErrorCodes.INVITATION_EXPIRED);
      }

      logger.info(`[WorkspaceService] 管理员 ${actorId} 撤回了邀请 ${invitationId}`);
      return this.toInvitation(updated);
    } catch (error) {
      if (error instanceof WorkspaceError) throw error;
      logger.error("[WorkspaceService] 撤回邀请失败:", error);
      throw error;
    }
  }

  /**
   * IN-1：工作空间管理员查看本空间的邀请记录（待处理优先），并顺带惰性置为已过期。
   */
  async listWorkspaceInvitations(workspaceId: string, actorId: string): Promise<Invitation[]> {
    try {
      const workspace = await WorkspaceModel.findOne({ id: workspaceId }).lean();
      if (!workspace) {
        throw new WorkspaceError(`工作空间不存在: ${workspaceId}`, WorkspaceErrorCodes.WORKSPACE_NOT_FOUND);
      }
      const actor = workspace.members.find((m: WorkspaceMember) => m.userId === actorId);
      if (!actor || actor.role !== "admin") {
        throw new WorkspaceError("只有工作空间管理员可以查看邀请", WorkspaceErrorCodes.PERMISSION_DENIED);
      }

      const now = new Date();
      await InvitationModel.updateMany(
        { workspaceId, status: "pending", expiresAt: { $lt: now } },
        { $set: { status: "expired" } },
      );

      const docs = await InvitationModel.find({ workspaceId }).sort({ createdAt: -1 }).limit(200).lean();
      return docs.map((doc) => this.toInvitation(doc));
    } catch (error) {
      if (error instanceof WorkspaceError) throw error;
      logger.error("[WorkspaceService] 获取工作空间邀请失败:", error);
      throw error;
    }
  }

  /**
   * 更新工作空间设置
   * Requirements: 4.4
   *
   * @param workspaceId 工作空间ID
   * @param adminId 管理员用户ID
   * @param settings 要更新的设置
   * @returns 更新后的工作空间
   */
  async updateSettings(workspaceId: string, adminId: string, settings: Partial<WorkspaceSettings>): Promise<Workspace> {
    try {
      const workspace = await WorkspaceModel.findOne({ id: workspaceId });

      if (!workspace) {
        throw new WorkspaceError(`工作空间不存在: ${workspaceId}`, WorkspaceErrorCodes.WORKSPACE_NOT_FOUND);
      }

      // 检查权限（只有管理员可以修改设置）
      const admin = workspace.members.find((m: WorkspaceMember) => m.userId === adminId);
      if (!admin || admin.role !== "admin") {
        throw new WorkspaceError("只有管理员可以修改工作空间设置", WorkspaceErrorCodes.PERMISSION_DENIED);
      }

      const now = new Date();

      // 合并设置
      const updatedSettings: WorkspaceSettings = {
        ...workspace.settings,
        ...settings,
      };

      // 更新工作空间
      await WorkspaceModel.updateOne(
        { id: workspaceId },
        {
          $set: {
            settings: updatedSettings,
            updatedAt: now,
          },
        },
      );

      logger.info(`[WorkspaceService] 更新工作空间设置成功: ${workspaceId}`);

      // 返回更新后的工作空间
      const updated = await WorkspaceModel.findOne({ id: workspaceId }).lean();
      return this.toWorkspace(updated!);
    } catch (error) {
      if (error instanceof WorkspaceError) throw error;
      logger.error("[WorkspaceService] 更新工作空间设置失败:", error);
      throw error;
    }
  }

  /**
   * 获取用户的所有工作空间
   *
   * @param userId 用户ID
   * @returns 工作空间列表
   */
  async getUserWorkspaces(userId: string): Promise<Workspace[]> {
    try {
      const workspaces = await WorkspaceModel.find({
        "members.userId": userId,
      }).lean();

      return workspaces.map((ws) => this.toWorkspace(ws));
    } catch (error) {
      logger.error("[WorkspaceService] 获取用户工作空间失败:", error);
      throw error;
    }
  }

  /**
   * 获取用户的待处理邀请
   *
   * @param email 用户邮箱
   * @returns 邀请列表
   */
  async getPendingInvitations(email: string): Promise<Invitation[]> {
    try {
      const now = new Date();

      // 先更新过期的邀请
      await InvitationModel.updateMany(
        {
          inviteeEmail: email,
          status: "pending",
          expiresAt: { $lt: now },
        },
        { status: "expired" },
      );

      // 获取待处理的邀请
      const invitations = await InvitationModel.find({
        inviteeEmail: email,
        status: "pending",
      }).lean();

      return invitations.map((inv) => this.toInvitation(inv));
    } catch (error) {
      logger.error("[WorkspaceService] 获取待处理邀请失败:", error);
      throw error;
    }
  }

  /**
   * 检查用户是否是工作空间成员
   *
   * @param workspaceId 工作空间ID
   * @param userId 用户ID
   * @returns 是否是成员
   */
  async isMember(workspaceId: string, userId: string): Promise<boolean> {
    try {
      const workspace = await WorkspaceModel.findOne({
        id: workspaceId,
        "members.userId": userId,
      }).lean();

      return !!workspace;
    } catch (error) {
      logger.error("[WorkspaceService] 检查成员身份失败:", error);
      return false;
    }
  }

  /**
   * 获取用户在工作空间中的角色
   *
   * @param workspaceId 工作空间ID
   * @param userId 用户ID
   * @returns 用户角色或null
   */
  async getMemberRole(workspaceId: string, userId: string): Promise<"admin" | "editor" | "reviewer" | "viewer" | null> {
    try {
      const workspace = await WorkspaceModel.findOne({ id: workspaceId }).lean();

      if (!workspace) return null;

      const member = workspace.members.find((m: WorkspaceMember) => m.userId === userId);
      return member?.role || null;
    } catch (error) {
      logger.error("[WorkspaceService] 获取成员角色失败:", error);
      return null;
    }
  }

  // ==================== 成员角色与移除 ====================

  /**
   * 修改成员角色（GEO-19：团队角色 admin/editor/reviewer/viewer 语义）。
   *
   * 只有 admin 可操作；创建者角色不可更改；不允许把最后一个 admin 降级，
   * 否则空间会变成无人可管理的死锁状态。
   */
  async updateMemberRole(
    workspaceId: string,
    actorId: string,
    targetUserId: string,
    role: "admin" | "editor" | "reviewer" | "viewer",
  ): Promise<WorkspaceMember> {
    // 服务层也白名单校验一次：调用方漏了校验时不能变成“任意字符串写入枚举字段”。
    if (!["admin", "editor", "reviewer", "viewer"].includes(role)) {
      throw new WorkspaceError(`无效的角色: ${String(role)}`, WorkspaceErrorCodes.INVALID_ROLE);
    }
    const workspace = await WorkspaceModel.findOne({ id: workspaceId });
    if (!workspace) {
      throw new WorkspaceError(`工作空间不存在: ${workspaceId}`, WorkspaceErrorCodes.WORKSPACE_NOT_FOUND);
    }

    const actor = workspace.members.find((m: WorkspaceMember) => m.userId === actorId);
    if (!actor || actor.role !== "admin") {
      throw new WorkspaceError("只有工作空间管理员可以调整成员角色", WorkspaceErrorCodes.PERMISSION_DENIED);
    }

    const target = workspace.members.find((m: WorkspaceMember) => m.userId === targetUserId);
    if (!target) {
      throw new WorkspaceError("成员不存在", WorkspaceErrorCodes.MEMBER_NOT_FOUND);
    }
    if (targetUserId === workspace.creatorId) {
      throw new WorkspaceError("不能修改创建工作空间的成员角色", WorkspaceErrorCodes.PERMISSION_DENIED);
    }
    const remainingAdmins = workspace.members.filter((m: WorkspaceMember) => m.role === "admin" && m.userId !== targetUserId).length;
    if (target.role === "admin" && role !== "admin" && remainingAdmins === 0) {
      throw new WorkspaceError("工作空间至少需要保留一名管理员", WorkspaceErrorCodes.PERMISSION_DENIED);
    }

    target.role = role;
    workspace.updatedAt = new Date();
    await workspace.save();
    logger.info(`[WorkspaceService] 成员角色已更新: ${workspaceId}/${targetUserId} -> ${role}`);
    return { userId: target.userId, role: target.role, joinedAt: target.joinedAt, invitedBy: target.invitedBy };
  }

  /**
   * 移除成员（GEO-19）。创建者不可被移除；成员也可以主动退出自己所在的团队。
   */
  async removeMember(workspaceId: string, actorId: string, targetUserId: string): Promise<void> {
    const workspace = await WorkspaceModel.findOne({ id: workspaceId });
    if (!workspace) {
      throw new WorkspaceError(`工作空间不存在: ${workspaceId}`, WorkspaceErrorCodes.WORKSPACE_NOT_FOUND);
    }

    const actor = workspace.members.find((m: WorkspaceMember) => m.userId === actorId);
    // PRD 要求服务端校验操作者权限，不能只靠前端隐藏按钮；自己退出是允许的例外。
    if (!actor || (actor.role !== "admin" && actorId !== targetUserId)) {
      throw new WorkspaceError("只有工作空间管理员可以移除成员", WorkspaceErrorCodes.PERMISSION_DENIED);
    }
    if (targetUserId === workspace.creatorId) {
      throw new WorkspaceError("不能移除创建工作空间的成员", WorkspaceErrorCodes.PERMISSION_DENIED);
    }
    const target = workspace.members.find((m: WorkspaceMember) => m.userId === targetUserId);
    if (!target) {
      throw new WorkspaceError("成员不存在", WorkspaceErrorCodes.MEMBER_NOT_FOUND);
    }
    const remainingAdmins = workspace.members.filter((m: WorkspaceMember) => m.role === "admin" && m.userId !== targetUserId).length;
    if (target.role === "admin" && remainingAdmins === 0) {
      throw new WorkspaceError("工作空间至少需要保留一名管理员", WorkspaceErrorCodes.PERMISSION_DENIED);
    }

    workspace.members = workspace.members.filter((m: WorkspaceMember) => m.userId !== targetUserId);
    workspace.updatedAt = new Date();
    await workspace.save();
    logger.info(`[WorkspaceService] 成员已移除: ${workspaceId}/${targetUserId}`);
  }

  // ==================== 私有辅助方法 ====================

  /**
   * 将MongoDB文档转换为Workspace类型
   */
  private toWorkspace(doc: IWorkspace | any): Workspace {
    return {
      id: doc.id,
      name: doc.name,
      description: doc.description,
      creatorId: doc.creatorId,
      members: doc.members,
      settings: doc.settings,
      memberLimit: doc.memberLimit,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  /**
   * 将MongoDB文档转换为Invitation类型
   */
  private toInvitation(doc: IInvitation | any): Invitation {
    return {
      id: doc.id,
      workspaceId: doc.workspaceId,
      inviteeEmail: doc.inviteeEmail,
      role: doc.role,
      status: doc.status,
      createdAt: doc.createdAt,
      expiresAt: doc.expiresAt,
    };
  }
}

// 导出单例实例
export const workspaceService = new WorkspaceService();

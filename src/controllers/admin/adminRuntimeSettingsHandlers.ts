import type { Request, Response } from "express";
import { isAdminRole, isSuperAdmin } from "../../middleware/auth";
import { ModlistSettingModel } from "../../models/modlistSettingModel";
import { OutEmailSettingModel } from "../../models/outEmailSettingModel";
import { EmailService, getAllSenderDomains, getOutEmailServiceStatus } from "../../services/email/emailService";
import { mongoose } from "../../services/infra/mongoService";
import { RuntimeConfigService } from "../../services/runtimeConfig/runtimeConfigService";
import { validateGenerationCodeStrength } from "../../utils/generationCodePolicy";
import logger from "../../utils/logger";
import { type User, UserStorage } from "../../utils/userStorage";
import { maskSecretForDisplay } from "./adminEnvKeyHandlers";
import { createRuntimeSettingHandlers } from "./runtimeSettingHandlerFactory";

function normalizeOutEmailDomain(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim().toLowerCase();
}

function normalizeSecretInput(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLength);
}

/**
 * 工单附件「单独授权」名单的上限，与 runtimeConfigService 的归一化保持一致。
 * 两处都设上限是因为解析发生在写库之前：不设的话，一次提交 5 万个条目会打出 5 万次查库。
 */
const MAX_TICKET_ATTACHMENT_GRANT_ENTRIES = 200;

/**
 * 用户名形状：与 `UserStorage.getUserByUsername` 的入参守卫保持同一套规则。
 *
 * 为什么要在调用前先判形状：那个守卫对不合法用户名**直接抛错**，而管理员填邮箱是
 * 正常操作（邮箱必然不匹配用户名规则）。不分流的话，填邮箱会被下面的 catch 当成
 * 「查库失败」，整份名单被拒 —— 线上就是这样报的
 * `[TicketAttachment] 解析授权用户失败 { entry: 'xx@xx.com' }`。
 */
const USERNAME_ENTRY_PATTERN = /^[a-zA-Z0-9_]{3,20}$/;

/** 把提交上来的名单（数组或换行/逗号分隔的字符串）压成去重、保序的条目列表。 */
function normalizeGrantEntries(value: unknown): string[] {
  const source = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[\n,，]+/) : [];
  const seen = new Set<string>();
  const entries: string[] = [];
  for (const item of source) {
    if (typeof item !== "string") continue;
    const entry = item.trim();
    if (!entry || seen.has(entry)) continue;
    seen.add(entry);
    entries.push(entry);
    if (entries.length >= MAX_TICKET_ATTACHMENT_GRANT_ENTRIES) break;
  }
  return entries;
}

/**
 * 把「用户 ID / 用户名 / 邮箱」解析成用户 ID。
 *
 * 顺序是 ID → 用户名 → 邮箱。ID 优先是因为它精确且便宜（先批量查一次）；
 * 用户名与邮箱只能逐个查，所以数量被上面那条上限兜住。
 * 解析不到的条目**整份拒绝**（由调用方返回 400），不静默跳过。
 */
async function resolveTicketAttachmentGrantTargets(
  value: unknown,
): Promise<{ ids: string[]; unknown: string[] }> {
  const entries = normalizeGrantEntries(value);
  if (entries.length === 0) return { ids: [], unknown: [] };

  // 先批量确认哪些条目本身就是用户 ID，剩下的才逐个按用户名/邮箱查。
  const byId = new Map<string, User>();
  for (const user of await UserStorage.getUsersByIds(entries)) {
    byId.set(String(user.id), user);
  }

  const ids: string[] = [];
  const unknown: string[] = [];
  for (const entry of entries) {
    const direct = byId.get(entry);
    if (direct) {
      if (!ids.includes(String(direct.id))) ids.push(String(direct.id));
      continue;
    }

    let found: User | null = null;
    try {
      // 按形状分流：只有长得像用户名的才走用户名查询（该接口对非法入参会抛错），
      // 其余一律按邮箱查，且大小写不敏感 —— 管理员抄来的邮箱大小写常常不一致。
      if (USERNAME_ENTRY_PATTERN.test(entry)) {
        found = await UserStorage.getUserByUsername(entry);
      }
      if (!found) found = await UserStorage.getUserByEmailCaseInsensitive(entry);
    } catch (error) {
      // 查库失败不该被当成「用户不存在」：那会让管理员以为是自己填错了。
      // 记 message 而不是整个 Error：日志字段里 Error 会序列化成 `{}`，事后无从排查。
      logger.error("[TicketAttachment] 解析授权用户失败", {
        entry,
        error: error instanceof Error ? error.message : String(error),
      });
      throw new Error("解析授权用户时数据库不可用，请稍后重试");
    }

    if (!found) {
      unknown.push(entry);
      continue;
    }
    const foundId = String(found.id);
    if (!ids.includes(foundId)) ids.push(foundId);
  }

  return { ids, unknown };
}

/**
 * 读路径上把 ID 水合成可读信息。
 *
 * 已注销用户的 ID 仍然返回（带 `missing: true`），而不是从列表里消失 ——
 * 静默消失会让管理员以为授权记录丢了，进而重复添加。
 */
async function hydrateTicketAttachmentGrantedUsers(ids: string[]): Promise<
  Array<{ id: string; username: string | null; email: string | null; missing: boolean }>
> {
  if (!Array.isArray(ids) || ids.length === 0) return [];
  const found = new Map<string, User>();
  try {
    for (const user of await UserStorage.getUsersByIds(ids)) found.set(String(user.id), user);
  } catch (error) {
    logger.warn("[TicketAttachment] 读取授权用户信息失败，仅返回 ID", { error });
  }
  return ids.map((id) => {
    const user = found.get(id);
    return {
      id,
      username: user ? user.username : null,
      email: user ? user.email : null,
      missing: !user,
    };
  });
}

// ========== IPQS 设置管理（仅管理员）===========
const ipqsHandlers = createRuntimeSettingHandlers({
  get: () => RuntimeConfigService.getIpqsSetting(),
  set: (body) => RuntimeConfigService.setIpqsSetting(body),
  remove: () => RuntimeConfigService.deleteIpqsSetting(),
  getError: "获取 IPQS 配置失败",
  setError: "保存 IPQS 配置失败",
  deleteError: "删除 IPQS 配置失败",
});

const linuxDoHandlers = createRuntimeSettingHandlers({
  get: () => RuntimeConfigService.getLinuxDoSetting(),
  set: (body) => RuntimeConfigService.setLinuxDoSetting(body),
  remove: () => RuntimeConfigService.deleteLinuxDoSetting(),
  getError: "获取 LinuxDo 配置失败",
  setError: "保存 LinuxDo 配置失败",
  deleteError: "删除 LinuxDo 配置失败",
});

const googleAuthHandlers = createRuntimeSettingHandlers({
  get: () => RuntimeConfigService.getGoogleAuthSetting(),
  set: (body) => RuntimeConfigService.setGoogleAuthSetting(body),
  remove: () => RuntimeConfigService.deleteGoogleAuthSetting(),
  getError: "获取 Google Auth 配置失败",
  setError: "保存 Google Auth 配置失败",
  deleteError: "删除 Google Auth 配置失败",
});

const synapseAndroidHandlers = createRuntimeSettingHandlers({
  get: () => RuntimeConfigService.getSynapseAndroidSetting(),
  set: (body) => RuntimeConfigService.setSynapseAndroidSetting(body),
  remove: () => RuntimeConfigService.deleteSynapseAndroidSetting(),
  getError: "获取 Synapse Android / assetlinks 配置失败",
  setError: "保存 Synapse Android / assetlinks 配置失败",
  deleteError: "删除 Synapse Android / assetlinks 配置失败",
});

const deepLXHandlers = createRuntimeSettingHandlers({
  get: () => RuntimeConfigService.getDeepLXSetting(),
  set: (body) => RuntimeConfigService.setDeepLXSetting(body),
  remove: () => RuntimeConfigService.deleteDeepLXSetting(),
  getError: "获取 DeepLX 配置失败",
  setError: "保存 DeepLX 配置失败",
  deleteError: "删除 DeepLX 配置失败",
});

const nexaiHandlers = createRuntimeSettingHandlers({
  get: () => RuntimeConfigService.getNexaiSetting(),
  set: (body) => RuntimeConfigService.setNexaiSetting(body),
  remove: () => RuntimeConfigService.deleteNexaiSetting(),
  getError: "获取 NexAI 配置失败",
  setError: "保存 NexAI 配置失败",
  deleteError: "删除 NexAI 配置失败",
});

// NexAI 请求签名中间件配置；保存后当前服务进程立即使用新的运行时配置。
const nexaiSigningHandlers = createRuntimeSettingHandlers({
  get: () => RuntimeConfigService.getNexaiSigningSetting(),
  set: (body) => RuntimeConfigService.setNexaiSigningSetting(body),
  remove: () => RuntimeConfigService.deleteNexaiSigningSetting(),
  getError: "获取 NexAI 请求签名配置失败",
  setError: "保存 NexAI 请求签名配置失败",
  deleteError: "重置 NexAI 请求签名配置失败",
});

// QQ 群纪律机器人控制通道共享密钥配置；保存后当前服务进程立即使用新的运行时配置，
// 机器人侧（/opt/qq-realname-guard）需同步同一份密钥才能通过 HMAC 验签。
const qqGuardSigningHandlers = createRuntimeSettingHandlers({
  get: () => RuntimeConfigService.getQqGuardSigningSetting(),
  set: (body) => RuntimeConfigService.setQqGuardSigningSetting(body),
  remove: () => RuntimeConfigService.deleteQqGuardSigningSetting(),
  getError: "获取 QQ 群纪律机器人签名配置失败",
  setError: "保存 QQ 群纪律机器人签名配置失败",
  deleteError: "重置 QQ 群纪律机器人签名配置失败",
});

// proxycheck.io IP 风险查询 + 客户端出口探测配置；apiKey / publicApiKey / payloadVerificationKey /
// hmacSecret 一律脱敏回显，后两者是服务端专用密钥，保存后立即对新请求生效（无需重启进程）。
const proxycheckHandlers = createRuntimeSettingHandlers({
  get: () => RuntimeConfigService.getProxycheckSetting(),
  set: (body) => RuntimeConfigService.setProxycheckSetting(body),
  remove: () => RuntimeConfigService.deleteProxycheckSetting(),
  getError: "获取 proxycheck.io IP 风险配置失败",
  setError: "保存 proxycheck.io IP 风险配置失败",
  deleteError: "重置 proxycheck.io IP 风险配置失败",
  noStore: true,
});

// 注册邀请码闸门（REGISTRATION_INVITE）。仅 env-manager 的「注册邀请码」分区可改，
// 保存后 register 接口立即按新值判定，无需重启。
const registrationInviteHandlers = createRuntimeSettingHandlers({
  get: () => RuntimeConfigService.getRegistrationInviteSetting(),
  set: (body) => RuntimeConfigService.setRegistrationInviteSetting(body),
  remove: () => RuntimeConfigService.deleteRegistrationInviteSetting(),
  getError: "获取注册邀请码配置失败",
  setError: "保存注册邀请码配置失败",
  deleteError: "重置注册邀请码配置失败",
});

// 首访验证闸门（FIRST_VISIT_VERIFICATION）。仅 env-manager 的「首访验证闸门」分区可改，
// 保存后 config.enableFirstVisitVerification 立即按新值判定，无需重启。
const firstVisitVerificationHandlers = createRuntimeSettingHandlers({
  get: () => RuntimeConfigService.getFirstVisitVerificationSetting(),
  set: (body) => RuntimeConfigService.setFirstVisitVerificationSetting(body),
  remove: () => RuntimeConfigService.deleteFirstVisitVerificationSetting(),
  getError: "获取首访验证配置失败",
  setError: "保存首访验证配置失败",
  deleteError: "重置首访验证配置失败",
});

// Play Integrity 设备证明（MOBILE_TOKEN_INTEGRITY）。升档前必须先把服务账号配齐，
// 私钥只以掩码回显；保存后 ≤10s 在多实例收敛，无需重启。
const mobileTokenIntegrityHandlers = createRuntimeSettingHandlers({
  get: () => RuntimeConfigService.getMobileTokenIntegritySetting(),
  set: (body) => RuntimeConfigService.setMobileTokenIntegritySetting(body),
  remove: () => RuntimeConfigService.deleteMobileTokenIntegritySetting(),
  getError: "获取设备证明配置失败",
  setError: "保存设备证明配置失败",
  deleteError: "重置设备证明配置失败",
});

// 风险分级轮换（MOBILE_TOKEN_ROTATION_RISK）。纯阈值配置，没有机密字段，
// 因此读也要管理员、写要超管，与设备证明那一组保持一致。
const mobileTokenRotationRiskHandlers = createRuntimeSettingHandlers({
  get: () => RuntimeConfigService.getMobileTokenRotationRiskSetting(),
  set: (body) => RuntimeConfigService.setMobileTokenRotationRiskSetting(body),
  remove: () => RuntimeConfigService.deleteMobileTokenRotationRiskSetting(),
  getError: "获取风险分级轮换配置失败",
  setError: "保存风险分级轮换配置失败",
  deleteError: "重置风险分级轮换配置失败",
});

// 账户风险聚合与逐步验证（ACCOUNT_RISK）。纯阈值与开关，无机密字段；
// 读要管理员、写要超管，与设备证明/风险轮换那一组保持一致。
const accountRiskHandlers = createRuntimeSettingHandlers({
  get: () => RuntimeConfigService.getAccountRiskSetting(),
  set: (body) => RuntimeConfigService.setAccountRiskSetting(body),
  remove: () => RuntimeConfigService.deleteAccountRiskSetting(),
  getError: "获取账户风险配置失败",
  setError: "保存账户风险配置失败",
  deleteError: "重置账户风险配置失败",
  noStore: true,
});

// 安全会话（SECURITY_SESSION / RC-40 / RC-41）。TTL 与绑定开关，无机密字段。
const securitySessionHandlers = createRuntimeSettingHandlers({
  get: () => RuntimeConfigService.getSecuritySessionSetting(),
  set: (body) => RuntimeConfigService.setSecuritySessionSetting(body),
  remove: () => RuntimeConfigService.deleteSecuritySessionSetting(),
  getError: "获取安全会话配置失败",
  setError: "保存安全会话配置失败",
  deleteError: "重置安全会话配置失败",
  noStore: true,
});

// 地区限制（REGION_POLICY / RC-13）。读要管理员、写要超管。
const regionPolicyHandlers = createRuntimeSettingHandlers({
  get: () => RuntimeConfigService.getRegionPolicySetting(),
  set: (body) => RuntimeConfigService.setRegionPolicySetting(body),
  remove: () => RuntimeConfigService.deleteRegionPolicySetting(),
  getError: "获取地区限制配置失败",
  setError: "保存地区限制配置失败",
  deleteError: "重置地区限制配置失败",
  noStore: true,
});

const cdictSigningHandlers = createRuntimeSettingHandlers({
  get: () => RuntimeConfigService.getCdictSigningSetting(),
  set: (body) => RuntimeConfigService.setCdictSigningSetting(body),
  remove: () => RuntimeConfigService.deleteCdictSigningSetting(),
  getError: "获取 CDict 请求签名配置失败",
  setError: "保存 CDict 请求签名配置失败",
  deleteError: "重置 CDict 请求签名配置失败",
  noStore: true,
});

const lumenServerHandlers = createRuntimeSettingHandlers({
  get: () => RuntimeConfigService.getLumenSetting(),
  set: (body) => RuntimeConfigService.setLumenSetting(body),
  remove: () => RuntimeConfigService.deleteLumenSetting(),
  getError: "获取 Lumen 服务端配置失败",
  setError: "保存 Lumen 服务端配置失败",
  deleteError: "重置 Lumen 服务端配置失败",
  noStore: true,
});

const adminSecurityHandlers = createRuntimeSettingHandlers({
  get: () => RuntimeConfigService.getAdminSecuritySetting(),
  set: (body) => RuntimeConfigService.setAdminSecuritySetting(body),
  remove: () => RuntimeConfigService.deleteAdminSecuritySetting(),
  getError: "获取管理员安全配置失败",
  setError: "保存管理员安全配置失败",
  deleteError: "删除管理员安全配置失败",
});

export const adminRuntimeSettingsHandlers = {
  // ========== OutEmail 设置管理（仅管理员）===========
  async getOutemailSettings(req: Request, res: Response) {
    try {
      if (!req.user || !isAdminRole(req.user.role)) return res.status(403).json({ error: "无权限" });
      if (mongoose.connection.readyState !== 1) return res.status(500).json({ error: "数据库未连接" });
      const list = await OutEmailSettingModel.find({}).sort({ updatedAt: -1 }).lean();
      // 返回时对鉴权密钥做部分脱敏显示
      const safe = list.map((it: any) => ({
        domain: it.domain || "",
        code: maskSecretForDisplay(it.code),
        apiKey: maskSecretForDisplay(it.apiKey),
        hasCode: Boolean(typeof it.code === "string" && it.code.trim()),
        hasApiKey: Boolean(typeof it.apiKey === "string" && it.apiKey.trim()),
        updatedAt: it.updatedAt,
      }));
      return res.json({ success: true, settings: safe });
    } catch (_e) {
      return res.status(500).json({ success: false, error: "获取设置失败" });
    }
  },

  async setOutemailSetting(req: Request, res: Response) {
    try {
      if (!req.user || !isSuperAdmin(req)) return res.status(403).json({ error: "需要超级管理员权限" });
      if (mongoose.connection.readyState !== 1) return res.status(500).json({ error: "数据库未连接" });
      const { domain, code, apiKey } = req.body || {};
      const safeDomain = normalizeOutEmailDomain(domain);
      const nextCode = normalizeSecretInput(code, 256);
      const nextApiKey = normalizeSecretInput(apiKey, 512);
      const existing = (await OutEmailSettingModel.findOne({ domain: safeDomain }).lean()) as any;
      const preservedCode = typeof existing?.code === "string" ? existing.code : "";
      const preservedApiKey = typeof existing?.apiKey === "string" ? existing.apiKey : "";
      const finalCode = nextCode || preservedCode;
      const finalApiKey = nextApiKey || preservedApiKey;

      if (!finalCode && !finalApiKey) {
        return res.status(400).json({ error: "请至少填写校验码或外部 API Key" });
      }
      if (nextApiKey && nextApiKey.length < 8) {
        return res.status(400).json({ error: "外部 API Key 至少需要 8 位" });
      }
      const now = new Date();
      const doc = await OutEmailSettingModel.findOneAndUpdate(
        { domain: safeDomain },
        { code: finalCode, apiKey: finalApiKey, updatedAt: now },
        { upsert: true, returnDocument: "after" },
      );
      return res.json({
        success: true,
        setting: {
          domain: doc.domain,
          code: maskSecretForDisplay((doc as any).code),
          apiKey: maskSecretForDisplay((doc as any).apiKey),
          hasCode: Boolean(typeof (doc as any).code === "string" && (doc as any).code.trim()),
          hasApiKey: Boolean(typeof (doc as any).apiKey === "string" && (doc as any).apiKey.trim()),
          updatedAt: doc.updatedAt,
        },
      });
    } catch (_e) {
      return res.status(500).json({ success: false, error: "保存设置失败" });
    }
  },

  async deleteOutemailSetting(req: Request, res: Response) {
    try {
      if (!req.user || !isSuperAdmin(req)) return res.status(403).json({ error: "需要超级管理员权限" });
      if (mongoose.connection.readyState !== 1) return res.status(500).json({ error: "数据库未连接" });
      const { domain } = req.body || {};
      const safeDomain = normalizeOutEmailDomain(domain);
      await OutEmailSettingModel.deleteOne({ domain: safeDomain });
      return res.json({ success: true });
    } catch (_e) {
      return res.status(500).json({ success: false, error: "删除设置失败" });
    }
  },

  // ========== Modlist MODIFY_CODE 设置管理（仅管理员）===========
  async getModlistSetting(req: Request, res: Response) {
    try {
      if (!req.user || !isAdminRole(req.user.role)) return res.status(403).json({ error: "无权限" });
      if (mongoose.connection.readyState !== 1) return res.status(500).json({ error: "数据库未连接" });
      const doc = await ModlistSettingModel.findOne({ key: "MODIFY_CODE" }).lean();
      const setting = doc
        ? {
            code:
              typeof (doc as any).code === "string" && (doc as any).code.length > 8
                ? `${(doc as any).code.slice(0, 2)}***${(doc as any).code.slice(-4)}`
                : "***",
            updatedAt: (doc as any).updatedAt,
          }
        : null;
      return res.json({ success: true, setting });
    } catch (_e) {
      return res.status(500).json({ success: false, error: "获取修改码失败" });
    }
  },

  async setModlistSetting(req: Request, res: Response) {
    try {
      if (!req.user || !isSuperAdmin(req)) return res.status(403).json({ error: "需要超级管理员权限" });
      if (mongoose.connection.readyState !== 1) return res.status(500).json({ error: "数据库未连接" });
      const { code } = req.body || {};
      if (typeof code !== "string" || code.trim().length < 1 || code.length > 256) {
        return res.status(400).json({ error: "无效的修改码" });
      }
      const now = new Date();
      const doc = await ModlistSettingModel.findOneAndUpdate(
        { key: "MODIFY_CODE" },
        { code, updatedAt: now },
        { upsert: true, returnDocument: "after" },
      );
      return res.json({ success: true, setting: { updatedAt: doc.updatedAt } });
    } catch (_e) {
      return res.status(500).json({ success: false, error: "保存修改码失败" });
    }
  },

  async deleteModlistSetting(req: Request, res: Response) {
    try {
      if (!req.user || !isSuperAdmin(req)) return res.status(403).json({ error: "需要超级管理员权限" });
      if (mongoose.connection.readyState !== 1) return res.status(500).json({ error: "数据库未连接" });
      await ModlistSettingModel.deleteOne({ key: "MODIFY_CODE" });
      return res.json({ success: true });
    } catch (_e) {
      return res.status(500).json({ success: false, error: "删除修改码失败" });
    }
  },

  // ========== TTS GENERATION_CODE 设置管理（仅管理员）===========
  async getTtsSetting(req: Request, res: Response) {
    try {
      if (!req.user || !isAdminRole(req.user.role)) return res.status(403).json({ error: "无权限" });
      if (mongoose.connection.readyState !== 1) return res.status(500).json({ error: "数据库未连接" });
      const result = await RuntimeConfigService.getTtsSetting();
      const setting = result.setting
        ? {
            code: result.setting.config.generationCode,
            updatedAt: result.setting.updatedAt,
          }
        : null;
      return res.json({ success: true, setting });
    } catch (_e) {
      return res.status(500).json({ success: false, error: "获取生成码失败" });
    }
  },

  async setTtsSetting(req: Request, res: Response) {
    try {
      if (!req.user || !isSuperAdmin(req)) return res.status(403).json({ error: "需要超级管理员权限" });
      if (mongoose.connection.readyState !== 1) return res.status(500).json({ error: "数据库未连接" });
      const { code } = req.body || {};
      if (typeof code !== "string" || code.trim().length < 1 || code.length > 256) {
        return res.status(400).json({ error: "无效的生成码" });
      }
      const validation = validateGenerationCodeStrength(code);
      if (!validation.ok) {
        return res.status(400).json({
          success: false,
          error: validation.reason.replace(/^GENERATION_CODE/, "生成码"),
        });
      }
      const result = await RuntimeConfigService.setTtsSetting({ generationCode: code });
      return res.json({ success: true, setting: { updatedAt: result.updatedAt } });
    } catch (error) {
      logger.error("保存生成码失败:", error instanceof Error ? error.message : String(error));
      return res.status(500).json({ success: false, error: "保存生成码失败" });
    }
  },

  async deleteTtsSetting(req: Request, res: Response) {
    try {
      if (!req.user || !isSuperAdmin(req)) return res.status(403).json({ error: "需要超级管理员权限" });
      if (mongoose.connection.readyState !== 1) return res.status(500).json({ error: "数据库未连接" });
      await RuntimeConfigService.deleteTtsSetting();
      return res.json({ success: true });
    } catch (_e) {
      return res.status(500).json({ success: false, error: "删除生成码失败" });
    }
  },

  // ========== Backend email system runtime config management (admin) ===========
  async getEmailSystemSetting(req: Request, res: Response) {
    try {
      if (!req.user || !isAdminRole(req.user.role)) return res.status(403).json({ error: "无权限" });
      if (mongoose.connection.readyState !== 1) return res.status(500).json({ error: "数据库未连接" });
      const result = await RuntimeConfigService.getEmailSetting();
      const emailStatus = await EmailService.getServiceStatus();
      const outemailStatus = getOutEmailServiceStatus();
      return res.json({
        success: true,
        ...result,
        status: {
          email: emailStatus,
          outemail: outemailStatus,
        },
        domains: getAllSenderDomains(),
      });
    } catch (error) {
      logger.error("获取邮件系统配置失败", { error });
      return res.status(500).json({
        success: false,
        error: "获取邮件系统配置失败",
      });
    }
  },

  async setEmailSystemSetting(req: Request, res: Response) {
    try {
      if (!req.user || !isSuperAdmin(req)) return res.status(403).json({ error: "需要超级管理员权限" });
      if (mongoose.connection.readyState !== 1) return res.status(500).json({ error: "数据库未连接" });
      const result = await RuntimeConfigService.setEmailSetting(req.body || {});
      const emailStatus = await EmailService.getServiceStatus();
      const outemailStatus = getOutEmailServiceStatus();
      return res.json({
        success: true,
        setting: result,
        status: {
          email: emailStatus,
          outemail: outemailStatus,
        },
        domains: getAllSenderDomains(),
      });
    } catch (error) {
      return res.status(400).json({
        success: false,
        error: error instanceof Error ? error.message : "保存邮件系统配置失败",
      });
    }
  },

  async deleteEmailSystemSetting(req: Request, res: Response) {
    try {
      if (!req.user || !isSuperAdmin(req)) return res.status(403).json({ error: "需要超级管理员权限" });
      if (mongoose.connection.readyState !== 1) return res.status(500).json({ error: "数据库未连接" });
      await RuntimeConfigService.deleteEmailSetting();
      const emailStatus = await EmailService.getServiceStatus();
      const outemailStatus = getOutEmailServiceStatus();
      return res.json({
        success: true,
        status: {
          email: emailStatus,
          outemail: outemailStatus,
        },
        domains: getAllSenderDomains(),
      });
    } catch (_error) {
      return res.status(500).json({ success: false, error: "重置邮件系统配置失败" });
    }
  },

  getIpqsSetting: ipqsHandlers.get,
  setIpqsSetting: ipqsHandlers.set,
  deleteIpqsSetting: ipqsHandlers.remove,

  getLinuxDoSetting: linuxDoHandlers.get,
  setLinuxDoSetting: linuxDoHandlers.set,
  deleteLinuxDoSetting: linuxDoHandlers.remove,

  getGoogleAuthSetting: googleAuthHandlers.get,
  setGoogleAuthSetting: googleAuthHandlers.set,
  deleteGoogleAuthSetting: googleAuthHandlers.remove,

  getSynapseAndroidSetting: synapseAndroidHandlers.get,
  setSynapseAndroidSetting: synapseAndroidHandlers.set,
  deleteSynapseAndroidSetting: synapseAndroidHandlers.remove,

  getDeepLXSetting: deepLXHandlers.get,
  setDeepLXSetting: deepLXHandlers.set,
  deleteDeepLXSetting: deepLXHandlers.remove,

  getNexaiSetting: nexaiHandlers.get,
  setNexaiSetting: nexaiHandlers.set,
  deleteNexaiSetting: nexaiHandlers.remove,

  getNexaiSigningSetting: nexaiSigningHandlers.get,
  setNexaiSigningSetting: nexaiSigningHandlers.set,
  deleteNexaiSigningSetting: nexaiSigningHandlers.remove,

  getQqGuardSigningSetting: qqGuardSigningHandlers.get,
  setQqGuardSigningSetting: qqGuardSigningHandlers.set,
  deleteQqGuardSigningSetting: qqGuardSigningHandlers.remove,

  getProxycheckSetting: proxycheckHandlers.get,
  setProxycheckSetting: proxycheckHandlers.set,
  deleteProxycheckSetting: proxycheckHandlers.remove,

  getRegistrationInviteSetting: registrationInviteHandlers.get,
  setRegistrationInviteSetting: registrationInviteHandlers.set,
  deleteRegistrationInviteSetting: registrationInviteHandlers.remove,

  // 工单附件开关（TICKET_ATTACHMENTS）。读要管理员、写要超管；默认关闭：
  // 普通用户只能提交附件链接，开启后上传接口才放行。保存后立即生效（多实例 ≤ 10s 收敛）。
  async getTicketAttachmentSetting(req: Request, res: Response) {
    try {
      if (!req.user || !isAdminRole(req.user.role)) return res.status(403).json({ error: "无权限" });
      if (mongoose.connection.readyState !== 1) return res.status(500).json({ error: "数据库未连接" });
      const result = await RuntimeConfigService.getTicketAttachmentSetting();
      const config = result.setting.config;
      // 配置里只有稳定主键（用户 ID）。管理端要看得懂「这个人是谁」，所以在读路径上
      // 一次性把名单水合出来；查不到的用户（已注销）保留 ID 并标 missing，
      // 而不是悄悄吞掉 —— 否则管理员会以为记录丢了。
      const grantedUsers = await hydrateTicketAttachmentGrantedUsers(config.userUploadAllowedUserIds);
      return res.json({
        success: true,
        setting: {
          ...result.setting,
          config: { ...config, userUploadAllowedUsers: grantedUsers },
        },
      });
    } catch (error) {
      logger.error("获取工单附件配置失败", { error });
      return res.status(500).json({ success: false, error: "获取工单附件配置失败" });
    }
  },

  async setTicketAttachmentSetting(req: Request, res: Response) {
    try {
      if (!req.user || !isSuperAdmin(req)) return res.status(403).json({ error: "需要超级管理员权限" });
      if (mongoose.connection.readyState !== 1) return res.status(500).json({ error: "数据库未连接" });

      const body = (req.body || {}) as Record<string, unknown>;
      let payload: Record<string, unknown> = body;

      // 允许管理员填用户名 / 邮箱：他手里通常没有用户的内部 ID。这里统一解析成 ID 再落库，
      // 库里的名单因此只含稳定主键（改名、换邮箱都不会把授权漂到别人身上）。
      // 解析失败整份拒绝并指出是哪一项 —— 静默跳过会让管理员以为已经加上了。
      if (Object.prototype.hasOwnProperty.call(body, "userUploadAllowedUserIds")) {
        const resolved = await resolveTicketAttachmentGrantTargets(body.userUploadAllowedUserIds);
        if (resolved.unknown.length > 0) {
          return res.status(400).json({
            success: false,
            error: `找不到这些用户：${resolved.unknown.join("、")}`,
            code: "TICKET_ATTACHMENT_GRANT_UNKNOWN_USER",
            unknown: resolved.unknown,
          });
        }
        payload = { ...body, userUploadAllowedUserIds: resolved.ids };
      }

      const result = await RuntimeConfigService.setTicketAttachmentSetting(payload);
      return res.json({ success: true, setting: result });
    } catch (error) {
      return res.status(400).json({
        success: false,
        error: error instanceof Error ? error.message : "保存工单附件配置失败",
      });
    }
  },

  async deleteTicketAttachmentSetting(req: Request, res: Response) {
    try {
      if (!req.user || !isSuperAdmin(req)) return res.status(403).json({ error: "需要超级管理员权限" });
      if (mongoose.connection.readyState !== 1) return res.status(500).json({ error: "数据库未连接" });
      await RuntimeConfigService.deleteTicketAttachmentSetting();
      return res.json({ success: true });
    } catch (_error) {
      return res.status(500).json({ success: false, error: "重置工单附件配置失败" });
    }
  },

  getFirstVisitVerificationSetting: firstVisitVerificationHandlers.get,
  setFirstVisitVerificationSetting: firstVisitVerificationHandlers.set,
  deleteFirstVisitVerificationSetting: firstVisitVerificationHandlers.remove,

  getMobileTokenIntegritySetting: mobileTokenIntegrityHandlers.get,
  setMobileTokenIntegritySetting: mobileTokenIntegrityHandlers.set,
  deleteMobileTokenIntegritySetting: mobileTokenIntegrityHandlers.remove,

  getMobileTokenRotationRiskSetting: mobileTokenRotationRiskHandlers.get,
  setMobileTokenRotationRiskSetting: mobileTokenRotationRiskHandlers.set,
  deleteMobileTokenRotationRiskSetting: mobileTokenRotationRiskHandlers.remove,

  getAccountRiskSetting: accountRiskHandlers.get,
  setAccountRiskSetting: accountRiskHandlers.set,
  deleteAccountRiskSetting: accountRiskHandlers.remove,

  getSecuritySessionSetting: securitySessionHandlers.get,
  setSecuritySessionSetting: securitySessionHandlers.set,
  deleteSecuritySessionSetting: securitySessionHandlers.remove,

  getRegionPolicySetting: regionPolicyHandlers.get,
  setRegionPolicySetting: regionPolicyHandlers.set,
  deleteRegionPolicySetting: regionPolicyHandlers.remove,

  getCdictSigningSetting: cdictSigningHandlers.get,
  setCdictSigningSetting: cdictSigningHandlers.set,
  deleteCdictSigningSetting: cdictSigningHandlers.remove,

  getLumenServerSetting: lumenServerHandlers.get,
  setLumenServerSetting: lumenServerHandlers.set,
  deleteLumenServerSetting: lumenServerHandlers.remove,

  getAdminSecuritySetting: adminSecurityHandlers.get,
  setAdminSecuritySetting: adminSecurityHandlers.set,
  deleteAdminSecuritySetting: adminSecurityHandlers.remove,
};

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Request, Response } from "express";
import { KL, deriveSecretHex, fingerprintOfSource, masterIkm, masterKeyInfo } from "../../config/keyDerivation";
import { PROTECTED_ENV_KEYS, isDataAtRestEncryptionKey } from "../../config/protectedEnvKeys";
import { isAdminRole, isSuperAdmin } from "../../middleware/auth";
import { LEGACY_BILIBILI_EXTENSION_ENV } from "../../services/bilibili/bilibiliExtensionBundle";
import { sendEmail } from "../../services/email/emailSender";
import { mongoose } from "../../services/infra/mongoService";
import { clearAllProfileVerificationSessions } from "../../services/auth/profileUpdateVerificationService";
import logger from "../../utils/logger";
import { hasValidSecuritySession, requestVerificationToken } from "../../utils/securitySession";
import { UserStorage } from "../../utils/userStorage";
import { isUserStorageModeKey, USER_STORAGE_MODE } from "../../utils/userStorageMode";

const ENV_FILE = path.join(__dirname, "../../../data/env.admin.json");
const MIGRATED_EXTENSION_ENV_KEYS = new Set<string>(Object.values(LEGACY_BILIBILI_EXTENSION_ENV));

// G4-05: 可读环境变量白名单（只回显这些键，且值脱敏），防止把整个 process.env 导出。
const ENV_READ_WHITELIST: string[] = [
  "NODE_ENV",
  "PORT",
  "HOST",
  "API_BASE_URL",
  "FRONTEND_URL",
  "BASE_URL",
  "USER_STORAGE_MODE",
  "STORAGE_MODE",
  "LOG_LEVEL",
  "CORS_ORIGIN",
  "RATE_LIMIT_WINDOW",
  "RATE_LIMIT_MAX",
  "RESEND_DOMAIN",
  "RESEND_QUOTA_TOTAL",
  "OUTEMAIL_DOMAIN",
  "OUTEMAIL_QUOTA_TOTAL",
  "DEFAULT_TTS_PROVIDER",
  "DEFAULT_TTS_MODEL",
  "TTS_REQUIRE_POLICY_CONSENT",
  "AUTH_REQUIRE_POLICY_CONSENT",
  "TURNSTILE_SITE_KEY",
  "HCAPTCHA_SITE_KEY",
  "GOOGLE_CLIENT_ID",
  "NEXAI_GOOGLE_CLIENT_ID",
  "NEXAI_GITHUB_CLIENT_ID",
  "NEXAI_FRONTEND_URL",
  // 安全密钥隔离 / 数据采集加密：白名单不含这些 key 时 getEnvs 永不返回，面板恒显“未设置”。
  "DATA_COLLECTION_RAW_SECRET",
  "BILIBILI_COOKIE_ENCRYPTION_KEY",
  "PASSWORD_ENCRYPTION_KEY",
  "POLICY_SECRET_SALT",
  "VERIFICATION_TOKEN_SECRET",
  "TTS_ASSET_ACCESS_SECRET",
  "LEGACY_API_CHOICE_SECRET",
  "LUMEN_ADMIN_AUTOMATION_TOKEN",
  // EcoEnchants 令牌 / 支付 Webhook 密钥：前端 EcoEnchantsTokenSection / WebhookSection 亦从
  // getEnvs 读取并匹配（含 alt 旧名），缺白名单时已配置 key 同样恒显“未设置”。
  "ECOENCHANTS_LICENSE_PEPPER",
  "LICENSE_KEY_PEPPER",
  "ECOENCHANTS_ACTIVATION_TOKEN_SECRET",
  "ECOENCHANTS_RUNTIME_TOKEN_SECRET",
  "ECOENCHANTS_OPS_TOKEN_SECRET",
  "ECOENCHANTS_DOWNLOAD_TOKEN_SECRET",
  "ECOENCHANTS_DOWNLOAD_URL_SIGNING_SECRET",
  "ECOENCHANTS_STRIPE_WEBHOOK_SECRET",
  "STRIPE_WEBHOOK_SECRET",
  "ECOENCHANTS_POLYMART_WEBHOOK_SECRET",
  "POLYMART_WEBHOOK_SECRET",
  "ECOENCHANTS_PAYPAL_WEBHOOK_SECRET",
  "PAYPAL_WEBHOOK_SECRET",
  // 语音转文本 / 媒体工具:只登记「换机器就得改」的那几个键(开关/接地址/身份/密钥/目录)。
  // 其余参数写死在 src/mediaTool/types.ts,调它们走「媒体工具 → 设置」(存库),不走环境变量。
  "MEDIA_TOOL_DISABLED",
  "MEDIA_TOOL_WORK_DIR",
  "MEDIA_TOOL_LASR_URL",
  "MEDIA_TOOL_APP_ID",
  "MEDIA_TOOL_APP_KEY",
  "MEDIA_TOOL_VIVO_TOKEN",
  "MEDIA_TOOL_VIVO_OPENID",
  "MEDIA_TOOL_YTDLP",
  "MEDIA_TOOL_COOKIES",
  "MEDIA_TOOL_PROXY",
  "MEDIA_TOOL_BILI_API_FALLBACK",
  "MEDIA_TOOL_DOWNLOAD_DIR",
];

// G4-06: 禁止通过运行时 envs 接口改写的键，清单见 config/protectedEnvKeys.ts。
// 大小写归一化跟重放侧（config/env.ts）保持一致，否则写 `jwt_secret` 能过写入侧的判断。
function isProtectedEnvKey(key: string): boolean {
  const normalizedKey = key.toUpperCase();
  // 旧 env 仅供升级导入，不能再由通用环境变量接口写入第二份配置。
  // 迁移后的字段由扩展设置入口直接写入 MongoDB。
  return PROTECTED_ENV_KEYS.has(normalizedKey) || MIGRATED_EXTENSION_ENV_KEYS.has(normalizedKey);
}

function readEnvFile() {
  if (!fs.existsSync(ENV_FILE)) return [];
  try {
    return JSON.parse(fs.readFileSync(ENV_FILE, "utf-8"));
  } catch {
    return [];
  }
}

// G4-06: 写盘改异步 + 先写临时文件再 rename，避免请求线程同步 IO 与半写文件。
async function writeEnvFile(envs: any[]) {
  const tmpPath = `${ENV_FILE}.${process.pid}.${Date.now()}.tmp`;
  await fs.promises.writeFile(tmpPath, JSON.stringify(envs, null, 2), "utf-8");
  await fs.promises.rename(tmpPath, ENV_FILE);
}

export function maskSecretForDisplay(value: unknown): string {
  const secret = typeof value === "string" ? value.trim() : "";
  if (!secret) return "未配置";
  if (secret.length > 8) return `${secret.slice(0, 2)}***${secret.slice(-4)}`;
  return "***";
}

export const adminEnvKeyHandlers = {
  // 获取所有环境变量
  // G4-05: 只回显白名单键，值做掩码；删除自研 AES 响应加密（密钥由 userId 派生，零安全增益），依赖 TLS。
  async getEnvs(req: Request, res: Response) {
    try {
      if (!req.user || !isAdminRole(req.user.role)) {
        return res.status(403).json({ error: "无权限" });
      }

      const envs: Array<{
        key: string;
        value: string;
        length: number;
        configured: boolean;
      }> = [];

      for (const key of ENV_READ_WHITELIST) {
        const rawValue = process.env[key] ?? "";
        const value = isUserStorageModeKey(key) ? USER_STORAGE_MODE : rawValue;
        const configured = typeof rawValue === "string" && rawValue.length > 0;
        envs.push({
          key,
          value: configured ? maskSecretForDisplay(value) : "",
          length: configured ? value.length : 0,
          configured,
        });
      }

      logger.info("[EnvManager] 读取环境变量白名单完成", { count: envs.length });
      res.json({ success: true, envs });
    } catch (e) {
      logger.error("获取环境变量失败:", e);
      res.status(500).json({ success: false, error: "获取环境变量失败" });
    }
  },

  // 查看密钥明文（D-5）：返回单一主密钥 AES_KEY 及各用途派生子密钥。
  // 需 superadmin + 全站统一的安全会话校验；审计日志由路由层 auditLog 中间件留痕。
  async revealKey(req: Request, res: Response) {
    try {
      if (!req.user || !isSuperAdmin(req)) return res.status(403).json({ success: false, error: "需要超级管理员权限" });
      const userId = req.user.id;
      const body = (req.body ?? {}) as { label?: unknown };
      // 复用个人资料页同一套「安全会话」：校验不消耗（查看是读操作，可在 TTL 内重复查看）。
      if (!hasValidSecuritySession(req)) {
        logger.warn("[EnvManager] 查看密钥：安全会话校验失败", {
          userId,
          tokenProvided: requestVerificationToken(req).length > 0,
        });
        return res.status(403).json({ success: false, error: "安全会话无效或已过期，请先建立安全会话" });
      }

      // 敏感操作通知：查看密钥后即时邮件告知管理员本人（失败不阻断查看）。
      void (async () => {
        try {
          const actor = await UserStorage.getUserById(userId);
          if (!actor?.email) return;
          const { generateSensitiveKeyViewedEmailHtml } = require("../../templates/emailTemplates");
          const { getClientIP } = require("../../utils/ipUtils");
          const time = new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" });
          const scope = typeof body.label === "string" && body.label ? body.label : "全部密钥";
          await sendEmail({
            to: actor.email,
            subject: "Synapse 安全事件：查看服务器密钥",
            html: generateSensitiveKeyViewedEmailHtml(
              actor.username,
              time,
              getClientIP(req),
              (req.headers["user-agent"] as string) || "未知设备",
              scope,
            ),
            logTag: "查看密钥通知",
            // 安全事件通知（由已过安全会话校验的操作触发），不占用也不受验证码发送配额限制。
            checkQuota: false,
          });
        } catch (notifyErr) {
          logger.warn("[EnvManager] 查看密钥通知邮件发送失败", {
            error: notifyErr instanceof Error ? notifyErr.message : String(notifyErr),
          });
        }
      })();

      const master = masterKeyInfo();
      const derived: Record<string, string> = {};
      for (const label of Object.values(KL)) derived[label] = deriveSecretHex(label);

      logger.warn("[EnvManager] 超管查看密钥明文", {
        userId,
        label: typeof body.label === "string" ? body.label : "all",
      });

      if (typeof body.label === "string" && body.label) {
        const one = derived[body.label];
        if (!one) return res.status(400).json({ success: false, error: "未知的密钥标签" });
        return res.json({ success: true, label: body.label, key: one });
      }

      // 语义统一：主密钥从运行时实际生效源读取（AES_KEY → 过渡回退 JWT_SECRET → 临时源），
      // 与子密钥派生（masterIkm）同源，避免“AES_KEY 显示为空但派生子密钥非空”的不一致。
      const aes = (process.env.AES_KEY || "").trim();
      const jwt = (process.env.JWT_SECRET || "").trim();
      const masterSources = [
        { name: "AES_KEY", configured: aes.length > 0, fingerprint: aes ? fingerprintOfSource(aes) : null, active: master.origin === "AES_KEY" },
        { name: "JWT_SECRET（过渡回退源）", configured: jwt.length > 0, fingerprint: jwt ? fingerprintOfSource(jwt) : null, active: master.origin === "JWT_SECRET" },
      ];

      // 之前迁移完成的记录（若已跑过密钥统一迁移）：读 security_migrations，不存在则为 null，不报错。
      let lastMigration: {
        schemeVersion: number | null;
        masterFingerprint: string | null;
        phase: string | null;
        finishedAt: string | null;
      } | null = null;
      try {
        const doc = (await mongoose.connection
          .collection("security_migrations")
          // biome-ignore lint/suspicious/noExplicitAny: 原生集合按字符串 _id 查询，避开默认 ObjectId 过滤类型
          .findOne({ _id: "key-scheme" } as any)) as Record<string, unknown> | null;
        if (doc) {
          const finishedAtRaw = doc.finishedAt;
          lastMigration = {
            schemeVersion: typeof doc.version === "number" ? doc.version : (typeof doc.schemeVersion === "number" ? doc.schemeVersion : null),
            masterFingerprint: typeof doc.masterFingerprint === "string" ? doc.masterFingerprint : null,
            phase: typeof doc.phase === "string" ? doc.phase : null,
            finishedAt: finishedAtRaw instanceof Date ? finishedAtRaw.toISOString() : (typeof finishedAtRaw === "string" ? finishedAtRaw : null),
          };
        }
      } catch {
        // 集合不存在 / 读取异常：视为尚未迁移，lastMigration 保持 null。
      }

      return res.json({
        success: true,
        masterOrigin: master.origin,
        aesKey: master.value,
        aesKeyConfigured: master.origin === "AES_KEY",
        masterFingerprint: masterIkm().toString("hex").slice(0, 16),
        masterSources,
        lastMigration,
        derived,
      });
    } catch (e) {
      logger.error("查看密钥失败:", e);
      res.status(500).json({ success: false, error: "查看密钥失败" });
    }
  },

  // 立即结束全站所有安全会话（需 superadmin + 当前有效安全会话）。撑销后包括调用者自己需重新验证。
  async endAllSecuritySessions(req: Request, res: Response) {
    try {
      if (!req.user || !isSuperAdmin(req)) return res.status(403).json({ success: false, error: "需要超级管理员权限" });
      const userId = req.user.id;
      if (!hasValidSecuritySession(req)) {
        return res.status(403).json({ success: false, error: "安全会话无效或已过期，请先建立安全会话" });
      }
      const cleared = clearAllProfileVerificationSessions();
      logger.warn("[EnvManager] 超管立即结束所有安全会话", { userId, cleared });
      return res.json({ success: true, cleared });
    } catch (e) {
      logger.error("结束安全会话失败:", e);
      res.status(500).json({ success: false, error: "结束安全会话失败" });
    }
  },

  // 轮换主密钥 AES_KEY（需 superadmin + 有效安全会话）。
  // 新主密钥随机生成；将当前 AES_KEY 存为 AES_KEY_PREV（让旧主密钥加密的存量密文仍可解），
  // 写入运行时配置并立即生效；轮换后结束全部安全会话（旧 JWT 一并失效 = 全体登出）。
  async rotateAesKey(req: Request, res: Response) {
    try {
      if (!req.user || !isSuperAdmin(req)) return res.status(403).json({ success: false, error: "需要超级管理员权限" });
      const userId = req.user.id;
      if (!hasValidSecuritySession(req)) {
        return res.status(403).json({ success: false, error: "安全会话无效或已过期，请先建立安全会话" });
      }

      const currentAes = (process.env.AES_KEY || "").trim();
      const newAes = crypto.randomBytes(48).toString("hex"); // 96 hex 字符，远过 32 下限
      const now = new Date().toISOString();
      const envs = readEnvFile();
      const upsert = (key: string, value: string): void => {
        const idx = envs.findIndex((e: any) => e.key === key);
        if (idx >= 0) envs[idx] = { ...envs[idx], value, updatedAt: now };
        else envs.push({ key, value, updatedAt: now });
      };
      // 旧主密钥转存 AES_KEY_PREV（仅当当前确实配了 AES_KEY 才有意义；否则不写，避免把 JWT_SECRET 误当前代）。
      if (currentAes) upsert("AES_KEY_PREV", currentAes);
      upsert("AES_KEY", newAes);
      await writeEnvFile(envs);
      if (currentAes) process.env.AES_KEY_PREV = currentAes;
      process.env.AES_KEY = newAes;

      const cleared = clearAllProfileVerificationSessions();
      const newFingerprint = crypto.createHash("sha256").update(newAes).digest("hex").slice(0, 16);
      logger.warn("[EnvManager] 超管轮换主密钥 AES_KEY", {
        userId,
        hadPreviousAesKey: currentAes.length > 0,
        newFingerprint,
        clearedSessions: cleared,
      });

      // 敏感操作通知：轮换主密钥后即时邮件告知管理员本人（失败不阻断）。
      void (async () => {
        try {
          const actor = await UserStorage.getUserById(userId);
          if (!actor?.email) return;
          const { generateSecurityNoticeHtml } = require("../../templates/emailTemplates");
          const { getClientIP } = require("../../utils/ipUtils");
          const time = new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" });
          await sendEmail({
            to: actor.email,
            subject: "Synapse 安全事件：主密钥 AES_KEY 已轮换",
            html: generateSecurityNoticeHtml(
              actor.username,
              "主密钥 AES_KEY 已轮换",
              `服务器主密钥已重新生成（新指纹 <strong>${newFingerprint}</strong>），所有已签发的会话与令牌已失效，需重新登录。旧密文在迁移完成前仍可用 AES_KEY_PREV 解密。`,
              time,
              getClientIP(req),
              (req.headers["user-agent"] as string) || "未知设备",
              "如果这不是您本人操作，请立即排查管理员账号是否失控。",
            ),
            logTag: "主密钥轮换通知",
            checkQuota: false,
          });
        } catch (notifyErr) {
          logger.warn("[EnvManager] 主密钥轮换通知邮件发送失败", {
            error: notifyErr instanceof Error ? notifyErr.message : String(notifyErr),
          });
        }
      })();

      return res.json({
        success: true,
        newFingerprint,
        clearedSessions: cleared,
        previousKeyRetained: currentAes.length > 0,
        note: "新密文已用新 AES_KEY；旧密文经 AES_KEY_PREV 仍可解。建议随后跑密钥统一迁移将存量数据重加密到新密钥后再清理 AES_KEY_PREV。",
      });
    } catch (e) {
      logger.error("轮换主密钥失败:", e);
      res.status(500).json({ success: false, error: "轮换主密钥失败" });
    }
  },

  // 脱敏敏感信息
  maskSensitiveValue(value: string | undefined): string {
    if (!value || value.length < 4) {
      return "***";
    }
    // 确保 visibleChars * 2 不超过字符串长度，避免 repeat 负数异常
    const visibleChars = Math.max(1, Math.min(4, Math.floor(value.length * 0.2)));
    const maskedChars = Math.max(0, value.length - visibleChars * 2);
    return value.substring(0, visibleChars) + "*".repeat(maskedChars) + value.substring(value.length - visibleChars);
  },

  // 新增/更新环境变量（仅管理员）
  // G4-06: 受保护键白名单（排除密钥/密码/连接串/安全开关），写盘异步 + 临时文件 rename。
  async setEnv(req: Request, res: Response) {
    try {
      if (!req.user || !isSuperAdmin(req)) return res.status(403).json({ error: "需要超级管理员权限" });
      const { key, value, desc } = req.body;
      if (typeof key !== "string" || !key.trim() || key.length > 64 || /[<>\s]/.test(key))
        return res.status(400).json({ error: "key不能为空，不能包含空格/<>，且不超过64字" });
      if (typeof value !== "string" || !value.trim() || value.length > 1024)
        return res.status(400).json({ error: "value不能为空且不超过1024字" });
      const normalizedKey = key.trim();
      if (isProtectedEnvKey(normalizedKey)) {
        return res.status(400).json({ error: `key=${normalizedKey} 受保护，不能通过此接口修改` });
      }
      // F-01: 数据静态加密根密钥（解密已落库密文）。首次配置放行，但覆盖已有非空值会
      // 让存量密文永久解不开（无重加密流程）——要求显式 confirmRotate，避免误操作/CSRF 静默损坏数据。
      if (isDataAtRestEncryptionKey(normalizedKey) && req.body.confirmRotate !== true) {
        const existing = process.env[normalizedKey];
        if (typeof existing === "string" && existing.length > 0 && existing !== value) {
          return res.status(409).json({
            error: `key=${normalizedKey} 是数据静态加密根密钥，覆盖会导致已加密的存量数据永久无法解密。`,
            code: "ENCRYPTION_KEY_ROTATION_REQUIRES_CONFIRM",
            hint: "确需轮换请在请求体带 confirmRotate:true，并自行完成存量数据的重加密。",
          });
        }
      }
      if (isUserStorageModeKey(normalizedKey) && value.trim().toLowerCase() !== USER_STORAGE_MODE) {
        return res.status(400).json({ error: "USER_STORAGE_MODE 只允许设置为 mongo" });
      }
      const envs = readEnvFile();
      const idx = envs.findIndex((e: any) => e.key === normalizedKey);
      const now = new Date().toISOString();
      const nextValue = isUserStorageModeKey(normalizedKey) ? USER_STORAGE_MODE : value;
      if (idx >= 0) {
        envs[idx] = { ...envs[idx], value: nextValue, desc, updatedAt: now };
      } else {
        envs.push({ key: normalizedKey, value: nextValue, desc, updatedAt: now });
      }
      await writeEnvFile(envs);
      process.env[normalizedKey] = nextValue;
      logger.info(`[环境变量] 管理员${req.user.username} 设置/更新 key=${normalizedKey}`);
      res.json({ success: true, envs });
    } catch (_e) {
      res.status(500).json({ success: false, error: "保存环境变量失败" });
    }
  },

  // 删除环境变量（仅管理员）
  // G4-06: 受保护键不可删除。
  async deleteEnv(req: Request, res: Response) {
    try {
      if (!req.user || !isSuperAdmin(req)) return res.status(403).json({ error: "需要超级管理员权限" });
      const { key } = req.body;
      if (typeof key !== "string" || !key.trim()) return res.status(400).json({ error: "key不能为空" });
      const normalizedKey = key.trim();
      if (isProtectedEnvKey(normalizedKey)) {
        return res.status(400).json({ error: `key=${normalizedKey} 受保护，不能通过此接口删除` });
      }
      const envs = readEnvFile();
      const idx = envs.findIndex((e: any) => e.key === normalizedKey);
      if (idx === -1) return res.status(404).json({ error: "key不存在" });
      envs.splice(idx, 1);
      await writeEnvFile(envs);
      delete process.env[normalizedKey];
      logger.info(`[环境变量] 管理员${req.user.username} 删除 key=${normalizedKey}`);
      res.json({ success: true, envs });
    } catch (_e) {
      res.status(500).json({ success: false, error: "删除环境变量失败" });
    }
  },
};

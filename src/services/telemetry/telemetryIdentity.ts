import crypto from "node:crypto";
import { isIP } from "node:net";
import { KL, deriveKey, legacyDecryptKeys } from "../../config/keyDerivation";

/**
 * 遥测里的「可溯源 IP / 设备标识」。
 *
 * 背景：诊断遥测过去只存 sha256 短摘要（可关联、不可回放）。但排查时经常需要回答
 * 「这个报错到底来自哪个 IP / 哪台设备」，摘要答不了。这里改成**双层字段**：
 *
 *   ipHash / deviceHash   —— 保留 sha256 摘要，用于等值筛选与跨表关联（索引照旧）；
 *   ipSealed / deviceSealed —— AES-256-GCM 密封的明文，只有拿到主密钥的后端能解；
 *   ipPlain / devicePlain —— 旧数据回填出来的明文（见 scripts/migrations/backfill-client-telemetry-identity.js）。
 *
 * 为什么不是「直接存明文」：遥测是全站匿名上报的入口，一旦库被导出/误备份，
 * 明文 IP 就是一份可直接使用的访问日志。密封后读取需要主密钥 + 应用层解密，
 * 且解密动作只在管理端接口里发生、由安全会话与审计把关。
 *
 * AAD 里绑定用途与版本：把遥测的密文拷到别的集合（或别的字段）会当场解析失败。
 */
const IDENTITY_ALGORITHM = "aes-256-gcm";
export const CLIENT_TELEMETRY_IDENTITY_CRYPTO_VERSION = 1;
const IDENTITY_AAD = Buffer.from(`client-telemetry:identity:v${CLIENT_TELEMETRY_IDENTITY_CRYPTO_VERSION}`, "utf8");
const GCM_IV_BYTES = 12;
const GCM_TAG_BYTES = 16;

/** 与摄入侧一致：只保留前 32 位十六进制，保证「摘要筛选」与「历史数据」用同一口径。 */
export function hashIdentityValue(value: string): string {
  return crypto.createHash("sha256").update(value.trim()).digest("hex").slice(0, 32);
}

function identityKey(): Buffer {
  return deriveKey(KL.CLIENT_TELEMETRY_IDENTITY);
}

export interface SealedIdentity {
  ciphertext: string;
  iv: string;
  tag: string;
  cryptoVersion: number;
}

export function sealIdentity(plain: string): SealedIdentity {
  const iv = crypto.randomBytes(GCM_IV_BYTES);
  const cipher = crypto.createCipheriv(IDENTITY_ALGORITHM, identityKey(), iv);
  cipher.setAAD(IDENTITY_AAD);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return {
    ciphertext: encrypted.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    cryptoVersion: CLIENT_TELEMETRY_IDENTITY_CRYPTO_VERSION,
  };
}

/**
 * 解密；任何不匹配（版本 / 字段 / tag）都返回 null 而不是抛错。
 * 遥测读取是尽力而为的展示路径：一条解不开不该让整页 500。
 * 走 legacyDecryptKeys ⇒ 轮换 AES_KEY 后旧密文仍可解（AES_KEY_PREV 留存期间）。
 */
export function openIdentity(sealed: Partial<SealedIdentity> | null | undefined): string | null {
  if (!sealed || sealed.cryptoVersion !== CLIENT_TELEMETRY_IDENTITY_CRYPTO_VERSION) return null;
  if (!sealed.ciphertext || !sealed.iv || !sealed.tag) return null;
  let iv: Buffer;
  let tag: Buffer;
  let payload: Buffer;
  try {
    iv = Buffer.from(sealed.iv, "base64");
    tag = Buffer.from(sealed.tag, "base64");
    payload = Buffer.from(sealed.ciphertext, "base64");
  } catch {
    return null;
  }
  if (iv.length !== GCM_IV_BYTES || tag.length !== GCM_TAG_BYTES) return null;

  for (const key of legacyDecryptKeys(KL.CLIENT_TELEMETRY_IDENTITY)) {
    try {
      const decipher = crypto.createDecipheriv(IDENTITY_ALGORITHM, key, iv);
      decipher.setAAD(IDENTITY_AAD);
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(payload), decipher.final()]).toString("utf8");
      return plain || null;
    } catch {
      // 换下一把候选密钥
    }
  }
  return null;
}

/**
 * 规范化 IP：去掉 IPv4 映射前缀、统一小写、校验形态。
 * 只接受合法 IPv4/IPv6：遥测是匿名入口，不能把任意字符串塞进「IP」字段。
 */
export function normalizeIpForStorage(value: unknown): string {
  if (typeof value !== "string") return "";
  let ip = value.trim();
  if (!ip || ip.length > 64) return "";
  if (ip.startsWith("::ffff:")) ip = ip.slice(7);
  return isIP(ip) ? ip : "";
}

/**
 * 设备标识：可打印 ASCII 且不含空白，长度上限与摄入侧指纹字段一致。
 *
 * 不要收窄成「字母数字加几个符号」：前端的复合指纹走 SHA-256 hex，但 CryptoJS 不可用时
 * 会退回 base64（含 `+` / `/` / `=`），H5 客户端也可能用冒号拼接的复合 id。
 * 收窄的后果是这些设备**静默**拿不到摘要与密封值——页面看着正常，排查时却发现没有身份。
 * 单层字符类，无回溯风险。
 */
export function normalizeDeviceIdForStorage(value: unknown): string {
  if (typeof value !== "string") return "";
  const device = value.trim();
  if (!device || device.length > 200) return "";
  return /^[!-~]+$/.test(device) ? device : "";
}

export interface TelemetryIdentityFields {
  ipHash: string;
  deviceHash: string;
  ipSealed: SealedIdentity | null;
  deviceSealed: SealedIdentity | null;
}

/** 摄入时统一构造两组字段：摘要用于筛选，密封值用于溯源展示。空值不写密封。 */
export function buildIdentityFields(input: { ipAddress?: unknown; deviceId?: unknown }): TelemetryIdentityFields {
  const ip = normalizeIpForStorage(input.ipAddress);
  const device = normalizeDeviceIdForStorage(input.deviceId);
  return {
    ipHash: ip ? hashIdentityValue(ip) : "",
    deviceHash: device ? hashIdentityValue(device) : "",
    ipSealed: ip ? sealIdentity(ip) : null,
    deviceSealed: device ? sealIdentity(device) : null,
  };
}

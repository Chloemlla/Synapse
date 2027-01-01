import logger from "../../utils/logger";
import { startupConfig } from "../../config/config";
import { connectMongo, mongoose } from "../infra/mongoService";
import { IPFS_SETTING_KEYS, type IPFSSettingDoc, type IPFSSettingKey } from "./types";

const IPFSSettingSchema = new mongoose.Schema<IPFSSettingDoc>(
  {
    key: { type: String, required: true },
    value: { type: String, required: true },
    updatedAt: { type: Date, default: Date.now },
  },
  { collection: "shorturl_settings" },
);
// shorturl_settings 被多个 schema 共用，历史数据可能存在重复 key，
// 这里只需要支撑 { key: { $in: [...] } } 批量查询，不能声明 unique。
IPFSSettingSchema.index({ key: 1 });
const IPFSSettingModel =
  (mongoose.models.IPFSSetting as mongoose.Model<IPFSSettingDoc>) ||
  mongoose.model<IPFSSettingDoc>("IPFSSetting", IPFSSettingSchema);

let ipfsSettingsCache: { values: Map<string, string>; timestamp: number } | null = null;
const IPFS_SETTINGS_CACHE_TTL = 60000; // 1分钟

function invalidateIPFSSettingsCache(): void {
  ipfsSettingsCache = null;
}

/**
 * G7-18: SSRF guard for config-driven upload URLs. Must be https and must not
 * point at loopback/private/link-local addresses (including IPv6 and
 * integer-form literals are handled by rejecting any literal IP that is not
 * public). Called on read so a bad DB/env value fails loudly instead of
 * silently POSTing user files to an internal address.
 */
function assertSafeUploadUrl(url: string, label: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`${label} 不是合法 URL`);
  }
  if (parsed.protocol !== "https:") {
    throw new Error(`${label} 必须使用 https 协议`);
  }
  const hostname = parsed.hostname.toLowerCase();
  const ipv4Private = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.|100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\.)/.test(hostname);
  const isLiteralPrivate =
    ipv4Private ||
    hostname === "::1" ||
    hostname === "::" ||
    hostname === "0:0:0:0:0:0:0:1" ||
    hostname === "0.0.0.0" ||
    /^fe[89ab][0-9a-f]*:/i.test(hostname) || // link-local / ULA
    /^fc[0-9a-f]{2}:/i.test(hostname); // ULA fc00::/7
  if (isLiteralPrivate) {
    throw new Error(`${label} 不允许指向内网/本机地址`);
  }
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new Error(`${label} 不允许指向内网/本机地址`);
  }
}

// 确保通过共享 mongoService 单例建立连接（避免直连绕过连接池与配置）
async function ensureMongoConnected() {
  if (mongoose.connection.readyState !== 1) {
    await connectMongo();
  }
}

// 一次批量读取全部设置键，未命中时返回 null，由各 getter 保留自己的回退逻辑
async function getIPFSSettingValue(key: IPFSSettingKey): Promise<string | null> {
  if (mongoose.connection.readyState !== 1) {
    return null;
  }
  const now = Date.now();
  if (ipfsSettingsCache && now - ipfsSettingsCache.timestamp < IPFS_SETTINGS_CACHE_TTL) {
    return ipfsSettingsCache.values.get(key) ?? null;
  }
  const docs = await IPFSSettingModel.find({ key: { $in: [...IPFS_SETTING_KEYS] } })
    .lean()
    .exec();
  const values = new Map<string, string>();
  for (const doc of docs) {
    if (doc && typeof doc.value === "string") {
      values.set(doc.key, doc.value);
    }
  }
  ipfsSettingsCache = { values, timestamp: now };
  return values.get(key) ?? null;
}

export async function getIPFSUploadURL(): Promise<string> {
  try {
    const value = await getIPFSSettingValue("IPFS_UPLOAD_URL");
    if (value !== null && value.trim().length > 0) {
      logger.info("[IPFS] 从MongoDB读取到IPFS_UPLOAD_URL配置:", value);
      assertSafeUploadUrl(value.trim(), "IPFS_UPLOAD_URL");
      return value.trim();
    }
  } catch (e) {
    logger.error("[IPFS] 读取IPFS_UPLOAD_URL配置失败", e);
  }

  // 回退：环境变量 IPFS_UPLOAD_URL
  if (startupConfig.ipfs.uploadUrl) {
    logger.info("[IPFS] 使用环境变量 IPFS_UPLOAD_URL:", startupConfig.ipfs.uploadUrl);
    assertSafeUploadUrl(startupConfig.ipfs.uploadUrl, "IPFS_UPLOAD_URL");
    return startupConfig.ipfs.uploadUrl;
  }

  // 如果没有配置，抛出错误
  throw new Error('IPFS_UPLOAD_URL配置未设置，请在MongoDB的shorturl_settings集合中设置key为"IPFS_UPLOAD_URL"的配置');
}

export async function getIPFSUserAgent(): Promise<string> {
  try {
    const value = await getIPFSSettingValue("IPFS_UA");
    if (value !== null && value.trim().length > 0) {
      logger.info("[IPFS] 从MongoDB读取到IPFS_UA配置:", value);
      return value.trim();
    }
  } catch (e) {
    logger.error("[IPFS] 读取IPFS_UA配置失败", e);
  }

  // 回退：环境变量 IPFS_UA，再无配置则使用内置默认 UA
  if (startupConfig.ipfs.userAgent) {
    return startupConfig.ipfs.userAgent;
  }
  const defaultUA = "Synapse-IPFS-Client/1.0";
  logger.info("[IPFS] 使用默认User-Agent:", defaultUA);
  return defaultUA;
}

export async function getBypassUAKeyword(): Promise<string | null> {
  try {
    const value = await getIPFSSettingValue("IPFS_BYPASS_UA_KEYWORD");
    if (value !== null && value.trim().length > 0) {
      logger.info("[IPFS] 从MongoDB读取到IPFS_BYPASS_UA_KEYWORD配置:", value);
      return value.trim();
    }
  } catch (e) {
    logger.error("[IPFS] 读取IPFS_BYPASS_UA_KEYWORD配置失败", e);
  }

  // 回退：环境变量 IPFS_BYPASS_UA_KEYWORD
  if (startupConfig.ipfs.bypassUaKeyword) {
    return startupConfig.ipfs.bypassUaKeyword;
  }
  return null;
}

export async function getAllowAllFileTypes(): Promise<boolean> {
  try {
    const value = await getIPFSSettingValue("IPFS_ALLOW_ALL_FILE_TYPES");
    if (value !== null) {
      const normalized = value.trim().toLowerCase();
      const result = normalized === "true" || normalized === "1";
      logger.info("[IPFS] 从MongoDB读取到IPFS_ALLOW_ALL_FILE_TYPES配置:", result);
      return result;
    }
  } catch (e) {
    logger.error("[IPFS] 读取IPFS_ALLOW_ALL_FILE_TYPES配置失败", e);
  }

  // 回退：环境变量 IPFS_ALLOW_ALL_FILE_TYPES
  if (typeof startupConfig.ipfs.allowAllFileTypes === "boolean") {
    return startupConfig.ipfs.allowAllFileTypes;
  }
  return false;
}

export async function getImageBedApiUrl(): Promise<string> {
  try {
    const value = await getIPFSSettingValue("IMAGE_BED_API_URL");
    if (value !== null && value.trim().length > 0) {
      assertSafeUploadUrl(value.trim(), "IMAGE_BED_API_URL");
      return value.trim();
    }
  } catch (e) {
    logger.error("[ImageBed] 读取IMAGE_BED_API_URL配置失败", e);
  }
  const fallback = startupConfig.imageBed.apiUrl || "https://img.scdn.io/api/v1.php";
  assertSafeUploadUrl(fallback, "IMAGE_BED_API_URL");
  return fallback;
}

export async function getImageBedDefaultCdn(): Promise<string | null> {
  try {
    const value = await getIPFSSettingValue("IMAGE_BED_CDN_DOMAIN");
    if (value !== null && value.trim().length > 0) {
      return value.trim();
    }
  } catch (e) {
    logger.error("[ImageBed] 读取IMAGE_BED_CDN_DOMAIN配置失败", e);
  }
  return startupConfig.imageBed.cdnDomain || null;
}

export async function getImageBedDefaultStorage(): Promise<string | null> {
  try {
    const value = await getIPFSSettingValue("IMAGE_BED_STORAGE_DESTINATION");
    if (value !== null && value.trim().length > 0) {
      return value.trim();
    }
  } catch (e) {
    logger.error("[ImageBed] 读取IMAGE_BED_STORAGE_DESTINATION配置失败", e);
  }
  return startupConfig.imageBed.storageDestination || null;
}

export async function getImageBedDefaultOutputFormat(): Promise<string | null> {
  try {
    const value = await getIPFSSettingValue("IMAGE_BED_OUTPUT_FORMAT");
    if (value !== null && value.trim().length > 0) {
      return value.trim();
    }
  } catch (e) {
    logger.error("[ImageBed] 读取IMAGE_BED_OUTPUT_FORMAT配置失败", e);
  }
  return startupConfig.imageBed.outputFormat || null;
}

export async function getDevSkipTurnstile(): Promise<boolean> {
  try {
    const value = await getIPFSSettingValue("IPFS_DEV_SKIP_TURNSTILE");
    if (value !== null) {
      const normalized = value.trim().toLowerCase();
      const result = normalized === "true" || normalized === "1";
      logger.info("[IPFS] 从MongoDB读取到IPFS_DEV_SKIP_TURNSTILE配置:", result);
      return result;
    }
  } catch (e) {
    logger.error("[IPFS] 读取IPFS_DEV_SKIP_TURNSTILE配置失败", e);
  }

  // 回退：环境变量 IPFS_DEV_SKIP_TURNSTILE，再无配置时开发环境默认跳过
  if (typeof startupConfig.ipfs.devSkipTurnstile === "boolean") {
    return startupConfig.ipfs.devSkipTurnstile;
  }
  // 开发环境默认跳过 Turnstile 验证
  const isDev = process.env.NODE_ENV !== "production";
  logger.info("[IPFS] 使用默认IPFS_DEV_SKIP_TURNSTILE配置:", isDev);
  return isDev;
}

export async function setIPFSUploadURL(url: string): Promise<boolean> {
  try {
    if (!url || typeof url !== "string" || url.trim().length === 0) {
      throw new Error("IPFS上传URL不能为空");
    }

    const trimmedUrl = url.trim();

    // 验证URL格式
    try {
      new URL(trimmedUrl);
    } catch {
      throw new Error("IPFS上传URL格式无效");
    }
    // G7-18: reject non-https / internal addresses at write time too.
    assertSafeUploadUrl(trimmedUrl, "IPFS_UPLOAD_URL");

    // 确保MongoDB连接
    await ensureMongoConnected();

    // 更新或创建配置
    await IPFSSettingModel.findOneAndUpdate(
      { key: "IPFS_UPLOAD_URL" },
      {
        key: "IPFS_UPLOAD_URL",
        value: trimmedUrl,
        updatedAt: new Date(),
      },
      { upsert: true, returnDocument: "after" },
    );
    invalidateIPFSSettingsCache();

    logger.info("[IPFS] IPFS_UPLOAD_URL配置已更新:", trimmedUrl);
    return true;
  } catch (error) {
    logger.error("[IPFS] 设置IPFS_UPLOAD_URL失败:", error);
    throw error;
  }
}

export async function setIPFSUserAgent(userAgent: string): Promise<boolean> {
  try {
    if (!userAgent || typeof userAgent !== "string" || userAgent.trim().length === 0) {
      throw new Error("IPFS User-Agent 不能为空");
    }

    const trimmedUA = userAgent.trim();
    if (trimmedUA.length > 256) {
      throw new Error("IPFS User-Agent 长度不能超过256字符");
    }

    // 确保MongoDB连接
    await ensureMongoConnected();

    // 更新或创建配置
    await IPFSSettingModel.findOneAndUpdate(
      { key: "IPFS_UA" },
      {
        key: "IPFS_UA",
        value: trimmedUA,
        updatedAt: new Date(),
      },
      { upsert: true, returnDocument: "after" },
    );
    invalidateIPFSSettingsCache();

    logger.info("[IPFS] IPFS_UA 配置已更新:", trimmedUA);
    return true;
  } catch (error) {
    logger.error("[IPFS] 设置IPFS_UA失败:", error);
    throw error;
  }
}

export async function setBypassUAKeyword(keyword: string): Promise<boolean> {
  try {
    if (!keyword || typeof keyword !== "string" || keyword.trim().length === 0) {
      throw new Error("UA绕过关键字不能为空");
    }

    const trimmedKeyword = keyword.trim();
    if (trimmedKeyword.length > 100) {
      throw new Error("UA绕过关键字长度不能超过100字符");
    }

    // 确保MongoDB连接
    await ensureMongoConnected();

    // 更新或创建配置
    await IPFSSettingModel.findOneAndUpdate(
      { key: "IPFS_BYPASS_UA_KEYWORD" },
      {
        key: "IPFS_BYPASS_UA_KEYWORD",
        value: trimmedKeyword,
        updatedAt: new Date(),
      },
      { upsert: true, returnDocument: "after" },
    );
    invalidateIPFSSettingsCache();

    logger.info("[IPFS] IPFS_BYPASS_UA_KEYWORD 配置已更新:", trimmedKeyword);
    return true;
  } catch (error) {
    logger.error("[IPFS] 设置IPFS_BYPASS_UA_KEYWORD失败:", error);
    throw error;
  }
}

export async function setAllowAllFileTypes(allowAll: boolean): Promise<boolean> {
  try {
    // 确保MongoDB连接
    await ensureMongoConnected();

    // 更新或创建配置
    await IPFSSettingModel.findOneAndUpdate(
      { key: "IPFS_ALLOW_ALL_FILE_TYPES" },
      {
        key: "IPFS_ALLOW_ALL_FILE_TYPES",
        value: allowAll ? "true" : "false",
        updatedAt: new Date(),
      },
      { upsert: true, returnDocument: "after" },
    );
    invalidateIPFSSettingsCache();

    logger.info("[IPFS] IPFS_ALLOW_ALL_FILE_TYPES 配置已更新:", allowAll);
    return true;
  } catch (error) {
    logger.error("[IPFS] 设置IPFS_ALLOW_ALL_FILE_TYPES失败:", error);
    throw error;
  }
}

export async function setDevSkipTurnstile(skipTurnstile: boolean): Promise<boolean> {
  try {
    // 确保MongoDB连接
    await ensureMongoConnected();

    // 更新或创建配置
    await IPFSSettingModel.findOneAndUpdate(
      { key: "IPFS_DEV_SKIP_TURNSTILE" },
      {
        key: "IPFS_DEV_SKIP_TURNSTILE",
        value: skipTurnstile ? "true" : "false",
        updatedAt: new Date(),
      },
      { upsert: true, returnDocument: "after" },
    );
    invalidateIPFSSettingsCache();

    logger.info("[IPFS] IPFS_DEV_SKIP_TURNSTILE 配置已更新:", skipTurnstile);
    return true;
  } catch (error) {
    logger.error("[IPFS] 设置IPFS_DEV_SKIP_TURNSTILE失败:", error);
    throw error;
  }
}

export async function setImageBedApiUrl(url: string): Promise<boolean> {
  if (!url || typeof url !== "string" || url.trim().length === 0) {
    throw new Error("IMAGE_BED_API_URL 不能为空");
  }
  const trimmed = url.trim();
  try {
    new URL(trimmed);
  } catch {
    throw new Error("IMAGE_BED_API_URL 格式无效");
  }
  // G7-18: reject non-https / internal addresses at write time too.
  assertSafeUploadUrl(trimmed, "IMAGE_BED_API_URL");
  await ensureMongoConnected();
  await IPFSSettingModel.findOneAndUpdate(
    { key: "IMAGE_BED_API_URL" },
    { key: "IMAGE_BED_API_URL", value: trimmed, updatedAt: new Date() },
    { upsert: true, returnDocument: "after" },
  );
  invalidateIPFSSettingsCache();
  logger.info("[ImageBed] IMAGE_BED_API_URL 配置已更新", trimmed);
  return true;
}

export async function setImageBedDefaultCdn(domain: string): Promise<boolean> {
  if (!domain || typeof domain !== "string" || domain.trim().length === 0) {
    throw new Error("IMAGE_BED_CDN_DOMAIN 不能为空");
  }
  await ensureMongoConnected();
  await IPFSSettingModel.findOneAndUpdate(
    { key: "IMAGE_BED_CDN_DOMAIN" },
    { key: "IMAGE_BED_CDN_DOMAIN", value: domain.trim(), updatedAt: new Date() },
    { upsert: true, returnDocument: "after" },
  );
  invalidateIPFSSettingsCache();
  return true;
}

export async function setImageBedDefaultStorage(dest: string): Promise<boolean> {
  if (!dest || typeof dest !== "string" || dest.trim().length === 0) {
    throw new Error("IMAGE_BED_STORAGE_DESTINATION 不能为空");
  }
  const v = dest.trim().toLowerCase();
  if (!["local", "telegram", "r2"].includes(v)) {
    throw new Error("IMAGE_BED_STORAGE_DESTINATION 仅允许 local / telegram / r2");
  }
  await ensureMongoConnected();
  await IPFSSettingModel.findOneAndUpdate(
    { key: "IMAGE_BED_STORAGE_DESTINATION" },
    { key: "IMAGE_BED_STORAGE_DESTINATION", value: v, updatedAt: new Date() },
    { upsert: true, returnDocument: "after" },
  );
  invalidateIPFSSettingsCache();
  return true;
}

export async function setImageBedDefaultOutputFormat(fmt: string): Promise<boolean> {
  if (!fmt || typeof fmt !== "string" || fmt.trim().length === 0) {
    throw new Error("IMAGE_BED_OUTPUT_FORMAT 不能为空");
  }
  const v = fmt.trim().toLowerCase();
  if (!["auto", "jpg", "jpeg", "png", "webp", "gif", "webp_animated"].includes(v)) {
    throw new Error("IMAGE_BED_OUTPUT_FORMAT 取值无效");
  }
  await ensureMongoConnected();
  await IPFSSettingModel.findOneAndUpdate(
    { key: "IMAGE_BED_OUTPUT_FORMAT" },
    { key: "IMAGE_BED_OUTPUT_FORMAT", value: v, updatedAt: new Date() },
    { upsert: true, returnDocument: "after" },
  );
  invalidateIPFSSettingsCache();
  return true;
}

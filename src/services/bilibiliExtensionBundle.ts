import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

/**
 * Chrome 扩展（Manifest V3）的打包与下发。
 *
 * 为什么在服务端实时打包、而不是提交一个二进制 zip：
 *   · 扩展必须钉死 `manifest.key`，否则扩展 ID 每次都变，Synapse OAuth 的回调白名单
 *     （`https://<EXTENSION_ID>.chromiumapp.org/`）就会失效；
 *   · OAuth 的 client_id 与站点地址只有部署方知道，写死在仓库里既没法维护也不是秘密的正确位置。
 *
 * 下载路由把 MongoDB 中的公开配置交给打包器；本地打包脚本则传入自己的配置。
 */

export function resolveExtensionSourceDir(): string {
  const configuredDir = process.env.BILIBILI_EXTENSION_DIR;
  return configuredDir ? path.resolve(configuredDir) : path.resolve(process.cwd(), "extension", "bilibili-sync");
}

export const EXTENSION_FILES = ["manifest.json", "popup.html", "popup.js", "background.js"] as const;

export class BilibiliExtensionBundleError extends Error {
  // 显式声明字段而不是参数属性：scripts/build-bilibili-extension.mjs 直接用 Node 的类型擦除
  // 导入本模块（参数属性属于需要转换的 TS 语法，擦除模式下会直接报错）。
  readonly code: string;
  readonly statusCode: number;

  constructor(message: string, code: string, statusCode = 503) {
    super(message);
    this.name = "BilibiliExtensionBundleError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

type ZipEntry = { name: string; data: Buffer };

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * 最小 ZIP 写入（deflate）。不引第三方依赖：仓库的脚本与后端都只允许 Node 内置模块，
 * 而我们要写的固定就是五个小文件、无目录、无 zip64 —— 这也是不引入 archiver 的原因。
 */
export function buildZip(entries: ZipEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const compressed = zlib.deflateRawSync(entry.data);
    const checksum = crc32(entry.data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 文件名
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(0, 10); // time
    local.writeUInt16LE(0x21, 12); // date（1996-01-01，固定值让 zip 字节可复现）
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30); // extra
    central.writeUInt16LE(0, 32); // comment
    central.writeUInt16LE(0, 34); // disk
    central.writeUInt16LE(0, 36); // internal attrs
    central.writeUInt32LE(0, 38); // external attrs
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);

    offset += local.length + name.length + compressed.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, end]);
}

/** 解析并校验扩展源码目录：只允许读取固定文件，任何一次读取都锚定在源目录之内。 */
export function readExtensionSourceFiles(): Map<string, string> {
  const sourceDir = resolveExtensionSourceDir();
  const files = new Map<string, string>();
  for (const name of EXTENSION_FILES) {
    // 文件名来自固定白名单，不存在路径穿越；这里仍做一次前缀校验，防止将来改成可配置列表。
    const resolved = path.resolve(sourceDir, name);
    if (resolved !== path.join(sourceDir, name) || !resolved.startsWith(`${sourceDir}${path.sep}`)) {
      throw new BilibiliExtensionBundleError("扩展源文件路径不合法", "BILIBILI_EXTENSION_PATH_INVALID", 500);
    }
    if (!fs.existsSync(resolved)) {
      throw new BilibiliExtensionBundleError(
        "扩展源码缺失，请联系管理员检查部署",
        "BILIBILI_EXTENSION_SOURCE_MISSING",
        503,
      );
    }
    files.set(name, fs.readFileSync(resolved, "utf8"));
  }
  return files;
}

export type ExtensionBundleConfig = {
  publicKey: string;
  clientId: string;
  baseUrl: string;
};

export const LEGACY_BILIBILI_EXTENSION_ENV = {
  publicKey: "BILIBILI_EXTENSION_PUBLIC_KEY",
  clientId: "BILIBILI_EXTENSION_CLIENT_ID",
  baseUrl: "BILIBILI_EXTENSION_BASE_URL",
} as const;

const extensionFields = ["publicKey", "clientId", "baseUrl"] as const;
export const EMPTY_BILIBILI_EXTENSION_CONFIG: Readonly<ExtensionBundleConfig> = {
  publicKey: "",
  clientId: "",
  baseUrl: "",
};

function invalidExtensionConfig(message: string): BilibiliExtensionBundleError {
  return new BilibiliExtensionBundleError(message, "BILIBILI_EXTENSION_CONFIG_INVALID", 400);
}

function isDerPublicKey(value: string): boolean {
  if (!/^[A-Za-z0-9+/]{100,1024}={0,2}$/.test(value)) return false;
  const der = Buffer.from(value, "base64");
  if (der.toString("base64").replace(/=+$/, "") !== value.replace(/=+$/, "")) return false;
  try {
    crypto.createPublicKey({ key: der, type: "spki", format: "der" });
    return true;
  } catch {
    return false;
  }
}

function normalizeExtensionBaseUrl(value: string): string {
  const url = value.length <= 1024 ? URL.parse(value) : null;
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw invalidExtensionConfig("扩展站点地址必须是无凭据、查询参数和片段的 HTTP(S) 地址");
  }
  return url.href.replace(/\/+$/, "");
}

/** 只接受三个公开配置项。省略保留现值，空字符串明确清除。 */
export function parseExtensionConfigPatch(input: unknown): Partial<ExtensionBundleConfig> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw invalidExtensionConfig("扩展配置必须是对象");
  }
  const raw = input as Record<string, unknown>;
  const keys = Object.keys(raw);
  if (!keys.length || keys.some((key) => !extensionFields.some((field) => field === key))) {
    throw invalidExtensionConfig("只允许设置扩展公钥、OAuth 客户端 ID 或站点地址");
  }
  const patch: Partial<ExtensionBundleConfig> = {};
  for (const field of extensionFields) {
    if (!Object.prototype.hasOwnProperty.call(raw, field)) continue;
    const value = raw[field];
    if (typeof value !== "string") throw invalidExtensionConfig("扩展配置值必须是字符串");
    const trimmed = value.trim();
    if (field === "publicKey" && trimmed) {
      if (!isDerPublicKey(trimmed)) throw invalidExtensionConfig("扩展公钥必须是有效 DER 公钥的单行 base64");
      patch.publicKey = Buffer.from(trimmed, "base64").toString("base64");
      continue;
    }
    if (field === "clientId" && trimmed && !/^[A-Za-z0-9._-]{6,128}$/.test(trimmed)) {
      throw invalidExtensionConfig("扩展 OAuth 客户端 ID 格式不合法");
    }
    patch[field] = field === "baseUrl" && trimmed ? normalizeExtensionBaseUrl(trimmed) : trimmed;
  }
  return patch;
}

export function normalizeStoredExtensionConfig(input: unknown): ExtensionBundleConfig {
  try {
    return { ...EMPTY_BILIBILI_EXTENSION_CONFIG, ...parseExtensionConfigPatch(input) };
  } catch {
    // 持久配置损坏时不信任旧 Origin，也不把旧环境变量当运行时回退。
    return { ...EMPTY_BILIBILI_EXTENSION_CONFIG };
  }
}

/** 仅用于首次升级的迁移输入；不能作为读取 MongoDB 失败后的回退。 */
export function readLegacyExtensionConfig(env: NodeJS.ProcessEnv): ExtensionBundleConfig | null {
  const input = {
    publicKey: env[LEGACY_BILIBILI_EXTENSION_ENV.publicKey] || "",
    clientId: env[LEGACY_BILIBILI_EXTENSION_ENV.clientId] || "",
    baseUrl: env[LEGACY_BILIBILI_EXTENSION_ENV.baseUrl] || "",
  };
  if (!Object.values(input).some((value) => value.trim())) return null;
  return { ...EMPTY_BILIBILI_EXTENSION_CONFIG, ...parseExtensionConfigPatch(input) };
}

export function resolveExtensionConfig(config: ExtensionBundleConfig, fallbackBaseUrl: string): ExtensionBundleConfig {
  const { publicKey, clientId } = config;
  const baseUrl = config.baseUrl || fallbackBaseUrl.trim();
  if (!publicKey || !clientId || !baseUrl) {
    throw new BilibiliExtensionBundleError(
      "扩展安装包尚未配置：需要管理员设置扩展公钥与 OAuth 客户端",
      "BILIBILI_EXTENSION_NOT_CONFIGURED",
    );
  }
  try {
    return { ...config, ...parseExtensionConfigPatch({ publicKey, clientId, baseUrl }) };
  } catch (error) {
    if (!(error instanceof BilibiliExtensionBundleError)) throw error;
    throw new BilibiliExtensionBundleError(error.message, "BILIBILI_EXTENSION_NOT_CONFIGURED");
  }
}

function renderConfigScript(config: ExtensionBundleConfig): string {
  // 只拼 JSON.stringify 的结果，避免任何字符串注入；popup.js 与 background.js 都从这里取配置。
  return [
    "// 由 Synapse 在下载扩展时生成，请勿手改。",
    `globalThis.SYNAPSE_EXTENSION_CONFIG = ${JSON.stringify({
      baseUrl: config.baseUrl,
      clientId: config.clientId,
    })};`,
    "",
  ].join("\n");
}

/** 生成可安装的 zip（返回 Buffer，由路由流式下发）。 */
export function buildExtensionZip(config: ExtensionBundleConfig, sourceFiles = readExtensionSourceFiles()): Buffer {
  const manifestRaw = sourceFiles.get("manifest.json");
  if (!manifestRaw) {
    throw new BilibiliExtensionBundleError("扩展清单缺失", "BILIBILI_EXTENSION_SOURCE_MISSING", 503);
  }
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(manifestRaw) as Record<string, unknown>;
  } catch {
    throw new BilibiliExtensionBundleError("扩展清单格式不合法", "BILIBILI_EXTENSION_SOURCE_MISSING", 500);
  }
  // key 只在配置了公钥时写入：manifest 里 `key: ""` 会被 Chrome 判为非法（Value 'key' is missing or invalid），
  // 而省略 key 是完全合法的（扩展 ID 由目录路径派生），本地联调包因此也能装上看界面。
  if (config.publicKey) manifest.key = config.publicKey;
  else delete manifest.key;
  if (config.baseUrl) {
    const origin = new URL(config.baseUrl).origin;
    manifest.host_permissions = Array.from(
      new Set([...(Array.isArray(manifest.host_permissions) ? (manifest.host_permissions as string[]) : []), `${origin}/*`]),
    );
  }

  const entries: ZipEntry[] = [
    { name: "manifest.json", data: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8") },
    { name: "config.js", data: Buffer.from(renderConfigScript(config), "utf8") },
    { name: "popup.html", data: Buffer.from(sourceFiles.get("popup.html") ?? "", "utf8") },
    { name: "popup.js", data: Buffer.from(sourceFiles.get("popup.js") ?? "", "utf8") },
    { name: "background.js", data: Buffer.from(sourceFiles.get("background.js") ?? "", "utf8") },
  ];
  return buildZip(entries);
}

/**
 * 由扩展公钥推导 Chrome 扩展 ID，返回 `chrome-extension://<id>` 形式的 origin。
 *
 * 规则与 Chrome 一致：sha256(DER 公钥) 取前 16 字节，每个字节映射到 a–p。
 * 用途：CORS 白名单要放行扩展自己发出的请求（授权码换取 token、拉取登录态），
 * 而扩展 ID 由公钥决定、不存在别处可配置 —— 从同一个公钥推出来才不会两处漂移。
 * 公钥缺失或格式不对时返回 null（此时扩展本身也未配置，下载接口已是 503）。
 */
export function extensionOriginFromPublicKey(publicKey: string | undefined | null): string | null {
  const value = typeof publicKey === "string" ? publicKey.trim() : "";
  if (!value || !/^[A-Za-z0-9+/=]{100,}$/.test(value)) return null;
  let der: Buffer;
  try {
    der = Buffer.from(value, "base64");
  } catch {
    return null;
  }
  if (der.length === 0) return null;
  const hash = crypto.createHash("sha256").update(der).digest();
  let extensionId = "";
  for (const byte of hash.subarray(0, 16)) {
    // 每个字节取高/低 4 位各映射一次，恰好得到 Chrome 的 32 位字母 ID。
    extensionId += String.fromCharCode(97 + (byte >> 4));
    extensionId += String.fromCharCode(97 + (byte & 0x0f));
  }
  return `chrome-extension://${extensionId}`;
}

// CORS 只从同一份数据库配置推导 Origin；未配齐时不再放行扩展请求。
let cachedExtensionOrigin: { publicKey: string; origin: string | null } | null = null;

export function configuredExtensionOrigin(config: ExtensionBundleConfig): string | null {
  if (!config.publicKey || !config.clientId) return null;
  if (cachedExtensionOrigin?.publicKey === config.publicKey) return cachedExtensionOrigin.origin;
  const origin = extensionOriginFromPublicKey(config.publicKey);
  cachedExtensionOrigin = { publicKey: config.publicKey, origin };
  return origin;
}

export function extensionDownloadFilename(): string {
  return "synapse-bilibili-sync.zip";
}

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
 * 所以 zip 在下载时由 `extension/bilibili-sync/` 的源码 + 环境变量拼出：
 *   BILIBILI_EXTENSION_PUBLIC_KEY  extension key（OpenSSL 生成的 DER 公钥，base64）
 *   BILIBILI_EXTENSION_CLIENT_ID   Synapse OAuth 的 public client_id
 *   BASE_URL                       站点公网地址（config.baseUrl）
 * 缺任何一个都 fail-closed 返回 503 —— 发一个「装上也连不上」的包比不发更糟。
 */

export const EXTENSION_SOURCE_DIR = process.env.BILIBILI_EXTENSION_DIR
  ? path.resolve(process.env.BILIBILI_EXTENSION_DIR)
  : path.resolve(process.cwd(), "extension", "bilibili-sync");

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
  const files = new Map<string, string>();
  for (const name of EXTENSION_FILES) {
    // 文件名来自固定白名单，不存在路径穿越；这里仍做一次前缀校验，防止将来改成可配置列表。
    const resolved = path.resolve(EXTENSION_SOURCE_DIR, name);
    if (resolved !== path.join(EXTENSION_SOURCE_DIR, name) || !resolved.startsWith(`${EXTENSION_SOURCE_DIR}${path.sep}`)) {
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

export function resolveExtensionConfig(env: NodeJS.ProcessEnv = process.env, fallbackBaseUrl = ""): ExtensionBundleConfig {
  const publicKey = (env.BILIBILI_EXTENSION_PUBLIC_KEY || "").trim();
  const clientId = (env.BILIBILI_EXTENSION_CLIENT_ID || "").trim();
  const baseUrl = (env.BILIBILI_EXTENSION_BASE_URL || fallbackBaseUrl || "").trim().replace(/\/+$/, "");
  if (!publicKey || !clientId || !baseUrl) {
    throw new BilibiliExtensionBundleError(
      "扩展安装包尚未配置：需要管理员设置扩展公钥与 OAuth 客户端",
      "BILIBILI_EXTENSION_NOT_CONFIGURED",
      503,
    );
  }
  try {
    // 只接受已解析的绝对地址：装进包里的 host_permissions 必须是确定的站点。
    const parsed = new URL(baseUrl);
    if (!/^https?:$/.test(parsed.protocol)) throw new Error("protocol");
  } catch {
    throw new BilibiliExtensionBundleError("扩展站点地址不合法", "BILIBILI_EXTENSION_NOT_CONFIGURED", 503);
  }
  // manifest.key 是 base64 的 DER 公钥；这里只做粗校验，真正的格式由 Chrome 判定。
  if (!/^[A-Za-z0-9+/=]{100,}$/.test(publicKey)) {
    throw new BilibiliExtensionBundleError("扩展公钥格式不合法", "BILIBILI_EXTENSION_NOT_CONFIGURED", 503);
  }
  if (!/^[A-Za-z0-9._-]{6,128}$/.test(clientId)) {
    throw new BilibiliExtensionBundleError("扩展 OAuth 客户端标识不合法", "BILIBILI_EXTENSION_NOT_CONFIGURED", 503);
  }
  return { publicKey, clientId, baseUrl };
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

// CORS 每条带 Origin 的请求都会问一次「是不是本站扩展」，按公钥值缓存推导结果：
// 哈希本身很便宜，但没必要每个请求算一遍；公钥在 env-manager 里改了会自然换 key。
let cachedExtensionOrigin: { source: string; origin: string | null } | null = null;

/** 当前部署配置下的扩展 origin（运行时读取 env，管理员在 env-manager 改完立即生效）。 */
export function configuredExtensionOrigin(env: NodeJS.ProcessEnv = process.env): string | null {
  const source = (env.BILIBILI_EXTENSION_PUBLIC_KEY || "").trim();
  if (cachedExtensionOrigin && cachedExtensionOrigin.source === source) return cachedExtensionOrigin.origin;
  const origin = extensionOriginFromPublicKey(source);
  cachedExtensionOrigin = { source, origin };
  return origin;
}

export function extensionDownloadFilename(): string {
  return "synapse-bilibili-sync.zip";
}

#!/usr/bin/env node
/**
 * 本地打包 Chrome 扩展（不依赖任何第三方包）。
 *
 * 生产环境不用它：`GET /api/bilibili-cookie-sync/extension/download` 在服务端用同一套逻辑
 * 实时打包（见 src/services/bilibiliExtensionBundle.ts），配置来自部署环境变量。
 * 这个脚本只给两种情况用：
 *   1. 本地联调：先 `openssl` 生成扩展 key，把三个环境变量设好，打成 zip 装进 Chrome；
 *   2. 想自己签名分发：拿到「已注入 key 与 client_id」的包再去商店/企业策略里发布。
 *
 * 用法：
 *   node scripts/build-bilibili-extension.mjs
 *   BILIBILI_EXTENSION_PUBLIC_KEY="$(cat key.b64)" \
 *   BILIBILI_EXTENSION_CLIENT_ID="synapse-bilibili-sync" \
 *   BILIBILI_EXTENSION_BASE_URL="https://chloemlla.com" \
 *   node scripts/build-bilibili-extension.mjs --out dist/synapse-bilibili-sync.zip
 *
 * 只传 `--out`（不传 key/client）也能出包，但 config.js 会是空配置、popup 提示「未配置」：
 * 直接拖进安装的只能是「能加载、连不上」的状态，用来确认 Chrome 不拒包。
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildExtensionZip, extensionDownloadFilename, resolveExtensionSourceDir } from "../src/services/bilibili/bilibiliExtensionBundle.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..");

const outIndex = process.argv.indexOf("--out");
const outPath = path.resolve(REPO_ROOT, outIndex >= 0 ? process.argv[outIndex + 1] || extensionDownloadFilename() : extensionDownloadFilename());

const config = {
  publicKey: (process.env.BILIBILI_EXTENSION_PUBLIC_KEY || "").trim(),
  clientId: (process.env.BILIBILI_EXTENSION_CLIENT_ID || "").trim(),
  baseUrl: (process.env.BILIBILI_EXTENSION_BASE_URL || "").trim().replace(/\/+$/, ""),
};

for (const [key, label] of [
  ["publicKey", "BILIBILI_EXTENSION_PUBLIC_KEY"],
  ["clientId", "BILIBILI_EXTENSION_CLIENT_ID"],
  ["baseUrl", "BILIBILI_EXTENSION_BASE_URL"],
]) {
  if (!config[key]) console.warn(`[extension] 未提供 ${label}：打出的包为未配置状态。`);
}
if (config.publicKey && !/^[A-Za-z0-9+/=]{100,}$/.test(config.publicKey)) {
  console.error("[extension] BILIBILI_EXTENSION_PUBLIC_KEY 看起来不是 DER 公钥的 base64（见 README 的 openssl 命令）。");
  process.exit(2);
}

const extensionSourceDir = resolveExtensionSourceDir();
if (!fs.existsSync(extensionSourceDir)) {
  console.error(`[extension] 找不到扩展源码目录：${extensionSourceDir}`);
  process.exit(2);
}

const zip = buildExtensionZip(config);
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, zip);
console.log(`[extension] 已生成 ${path.relative(REPO_ROOT, outPath)}（${zip.length} 字节）`);
if (!config.publicKey) {
  console.log("[extension] 提示：包内没有扩展 key，Chrome 会按目录路径生成扩展 ID；OAuth 回调白名单对不上时授权会失败。");
}

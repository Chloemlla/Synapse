import { generateKeyPairSync } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import {
  BilibiliExtensionBundleError,
  EMPTY_BILIBILI_EXTENSION_CONFIG,
  buildExtensionZip,
  extensionDownloadFilename,
  resolveExtensionConfig,
} from "../services/bilibili/bilibiliExtensionBundle";

/**
 * 扩展打包的契约。
 *
 * 为什么值得一条用例：这个 zip 是**唯一**能被 Chrome 安装的形态，而它有两个容易静默坏掉的地方：
 *   · manifest 里写 `"key": ""` 会被 Chrome 直接拒绝（Value 'key' is missing or invalid，
 *     2026-12-08 实际踩到）——没配置公钥时必须整键省略；
 *   · host_permissions 缺站点域时扩展能装、但所有请求都被拦，用户只会看到「连不上」。
 *
 * 用例自己解 zip（只读本地文件头，deflate 解压），不引第三方依赖。
 */

const SOURCE_FILES = {
  "manifest.json": JSON.stringify({
    manifest_version: 3,
    name: "Synapse B 站登录态同步",
    version: "1.0.0",
    permissions: ["cookies"],
    host_permissions: ["*://*.bilibili.com/*"],
    background: { service_worker: "background.js" },
    action: { default_popup: "popup.html" },
  }),
  "popup.html": "<!doctype html><html><body>popup</body></html>",
  "popup.js": "chrome.runtime.sendMessage({ type: 'status' });",
  "background.js": "importScripts('config.js');",
};

/** 极简 unzip：只处理本仓库生成器写出的「无目录、无 zip64、deflate」形态。 */
function unzip(buffer: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  let offset = 0;
  while (offset + 30 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const method = buffer.readUInt16LE(offset + 8);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const name = buffer.subarray(offset + 30, offset + 30 + nameLength).toString("utf8");
    const dataStart = offset + 30 + nameLength + extraLength;
    const raw = buffer.subarray(dataStart, dataStart + compressedSize);
    files.set(name, method === 8 ? zlib.inflateRawSync(raw) : Buffer.from(raw));
    offset = dataStart + compressedSize;
  }
  return files;
}

const { publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "der" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});
const CONFIG = { publicKey: publicKey.toString("base64"), clientId: "synapse-bilibili-sync", baseUrl: "https://chloemlla.com" };

describe("Chrome 扩展打包", () => {
  it("注入固定 key、站点域与 config.js，且 zip 可解出全部文件", () => {
    const files = unzip(buildExtensionZip(CONFIG, new Map(Object.entries(SOURCE_FILES))));
    expect([...files.keys()].sort()).toEqual(["background.js", "config.js", "manifest.json", "popup.html", "popup.js"]);

    const manifest = JSON.parse(files.get("manifest.json")!.toString("utf8"));
    expect(manifest.key).toBe(CONFIG.publicKey);
    expect(manifest.host_permissions).toEqual(["*://*.bilibili.com/*", "https://chloemlla.com/*"]);

    const config = files.get("config.js")!.toString("utf8");
    expect(config).toContain('"baseUrl":"https://chloemlla.com"');
    expect(config).toContain('"clientId":"synapse-bilibili-sync"');
  });

  it("没有公钥时省略 key（空字符串会被 Chrome 判为非法）", () => {
    const files = unzip(buildExtensionZip({ ...CONFIG, publicKey: "", baseUrl: "" }, new Map(Object.entries(SOURCE_FILES))));
    const manifest = JSON.parse(files.get("manifest.json")!.toString("utf8"));
    expect("key" in manifest).toBe(false);
    expect(manifest.host_permissions).toEqual(["*://*.bilibili.com/*"]);
  });

  it("生产配置缺项或格式不对时 fail-closed，不发出装上也连不上的包", () => {
    expect(() => resolveExtensionConfig(EMPTY_BILIBILI_EXTENSION_CONFIG, "")).toThrow(BilibiliExtensionBundleError);
    expect(() => resolveExtensionConfig({ ...CONFIG, publicKey: "short" }, "")).toThrow(/公钥/);
    expect(() => resolveExtensionConfig({ ...CONFIG, baseUrl: "ftp://a.com" }, "")).toThrow(/站点地址/);
    expect(resolveExtensionConfig({ ...CONFIG, baseUrl: "https://chloemlla.com/" }, "").baseUrl).toBe("https://chloemlla.com");
    expect(resolveExtensionConfig({ ...CONFIG, baseUrl: "" }, "https://fallback.example.com/").baseUrl)
      .toBe("https://fallback.example.com");
  });

  it("下载文件名固定，便于前端直接命名", () => {
    expect(extensionDownloadFilename()).toBe("synapse-bilibili-sync.zip");
  });

  it("仓库里的扩展示例清单本身能被 Chrome 接受（不含空 key）", () => {
    const manifestPath = path.resolve(__dirname, "../../extension/bilibili-sync/manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    expect("key" in manifest).toBe(false);
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.permissions).toEqual(expect.arrayContaining(["cookies", "storage", "identity", "tabs", "alarms"]));
  });
});

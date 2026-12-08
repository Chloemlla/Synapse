const { createPublicKey } = require("node:crypto");

const MAX_CONFIG_BYTES = 4096;

function parseBilibiliExtensionDeployEnv(contents) {
  if (Buffer.byteLength(contents) > MAX_CONFIG_BYTES) {
    throw new Error("扩展部署配置文件过大");
  }
  let config;
  try {
    config = JSON.parse(contents);
  } catch {
    throw new Error("扩展部署配置必须是合法 JSON");
  }
  if (!config || typeof config !== "object" || Array.isArray(config) ||
      Object.keys(config).some((key) => !["publicKey", "clientId", "baseUrl"].includes(key))) {
    throw new Error("扩展部署配置只接受 publicKey、clientId 和 baseUrl");
  }
  const { publicKey, clientId, baseUrl = "" } = config;
  if (typeof publicKey !== "string" || !/^[A-Za-z0-9+/]{100,}={0,2}$/.test(publicKey)) {
    throw new Error("扩展部署配置的 publicKey 必须是 DER 公钥的单行 base64");
  }
  const der = Buffer.from(publicKey, "base64");
  if (der.toString("base64") !== publicKey) {
    throw new Error("扩展部署配置的 publicKey 不是规范 base64");
  }
  try {
    createPublicKey({ key: der, format: "der", type: "spki" });
  } catch {
    throw new Error("扩展部署配置的 publicKey 不是有效的 SPKI 公钥");
  }
  if (typeof clientId !== "string" || !/^[A-Za-z0-9._-]{6,128}$/.test(clientId)) {
    throw new Error("扩展部署配置的 clientId 格式不合法");
  }
  if (baseUrl !== "") {
    const url = typeof baseUrl === "string" ? URL.parse(baseUrl) : null;
    if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new Error("扩展部署配置的 baseUrl 必须是无凭据、查询参数和片段的 HTTP(S) 地址");
    }
  }
  return new Map([
    ["BILIBILI_EXTENSION_PUBLIC_KEY", publicKey],
    ["BILIBILI_EXTENSION_CLIENT_ID", clientId],
    ["BILIBILI_EXTENSION_BASE_URL", baseUrl],
  ]);
}

async function readBilibiliExtensionDeployEnv(exec, containerName) {
  // 文件路径拼进远端 shell，只接受 Docker 容器名，不允许路径或 shell 元字符。
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(containerName)) {
    throw new Error("容器名不合法");
  }
  const file = `/srv/${containerName}/bilibili-extension.json`;
  const { code, signal, stdout } = await exec(
    `if [ ! -e ${file} ] && [ ! -L ${file} ]; then exit 3; fi; ` +
    `test ! -L ${file} && test -f ${file} && head -c ${MAX_CONFIG_BYTES + 1} -- ${file}`,
  );
  if (!signal && code === 3) return new Map();
  if (signal || code !== 0) throw new Error("无法读取宿主机的扩展部署配置");
  return parseBilibiliExtensionDeployEnv(stdout);
}

module.exports = { readBilibiliExtensionDeployEnv };

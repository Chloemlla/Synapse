#!/usr/bin/env node

/**
 * Node.js 完整重写版部署脚本
 * 完全兼容 Python 版本的所有功能和方法
 * 支持多服务器、多容器、备份、日志上传等
 * 依赖：ssh2、dotenv、axios、fs、path、form-data
 * 安全：默认严格 known_hosts 校验，敏感信息仅内存处理
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { readBilibiliExtensionDeployEnv } = require("./deploy-bilibili-extension-env");

const DEPLOY_LOCK_FILE = path.join(__dirname, ".deploy_image.lock");
const DEPLOY_LOCK_WAIT_MS = 5000;
const DEPLOY_LOCK_TIMEOUT_MS = 5 * 60 * 1000;
let deployLockHeld = false;

// 各部署步骤历史上只把错误写进日志就继续跑，最后一律打印「所有服务器部署完成」
// 并 exit 0，于是 job 永远绿——2026-09-19 起 SSH 认证连续失败数天都没被发现。
// 下面这个标记收集「这次部署没做成」的信号，由 main 末尾转成非零退出码。
let deployFailed = false;
function markDeployFailure() {
  deployFailed = true;
}

// 重型依赖延迟加载，inspect --file 本地模式无需加载
let _ssh2, _dotenv, _axios, _FormData;
function getSSH2() {
  if (!_ssh2) _ssh2 = require("ssh2");
  return _ssh2;
}
function getDotenv() {
  if (!_dotenv) _dotenv = require("dotenv");
  return _dotenv;
}
function getAxios() {
  if (!_axios) _axios = require("axios");
  return _axios;
}
function getFormData() {
  if (!_FormData) _FormData = require("form-data");
  return _FormData;
}

/**
 * 初始化部署环境（加载 dotenv 等），仅在需要远程操作时调用
 */
function initDeployDeps() {
  getDotenv().config();
}

/**
 * 内存日志处理器类 - 对应 Python 的 InMemoryLogHandler
 */
class InMemoryLogHandler {
  constructor() {
    this.logs = [];
  }

  emit(level, message, options = {}) {
    const timestamp = new Date().toISOString().replace("T", " ").slice(0, 19);
    // Always treat runtime values as potentially secret-bearing (env/keys/passwords).
    // Keep only a non-sensitive summary for console/file logging.
    const safeMessage = options.sensitive
      ? "[sensitive output redacted]"
      : sanitizeDeployLogMessage(String(message ?? ""));
    const logEntry = `${timestamp} - ${level} - ${safeMessage}`;
    this.logs.push(logEntry);

    // 如果标记为敏感信息，不输出到控制台
    if (!options.sensitive) {
      console.log(logEntry);
    }
  }

  getLogs() {
    return this.logs.join("\n");
  }
}

// 全局日志处理器实例
const inMemoryHandler = new InMemoryLogHandler();

function sanitizeDeployLogMessage(message) {
  let sanitized = message;
  for (const address of (process.env.SERVER_ADDRESS || "").split(",").map((value) => value.trim()).filter(Boolean)) {
    sanitized = sanitized.split(address).join("[server redacted]");
  }
  // Redact common secret material that may appear in command output or env-derived values.
  sanitized = sanitized.replace(/(PRIVATE_KEY|ADMIN_PASSWORD|PASSWORD|TOKEN|SECRET|API[_-]?KEY)\s*[:=]\s*\S+/gi, "$1=[REDACTED]");
  sanitized = sanitized.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[REDACTED PRIVATE KEY]");
  // Avoid logging raw process environment snapshots.
  if (/\bprocess\.env\b/i.test(sanitized) || /Environment:\s*\{/i.test(sanitized)) {
    return "[environment details redacted]";
  }
  return sanitized;
}

// 日志函数
function log(message, level = "INFO", options = {}) {
  inMemoryHandler.emit(level, message, options);
}

function logInfo(message, options = {}) {
  log(message, "INFO", options);
}

function logError(message, options = {}) {
  log(message, "ERROR", options);
}

function logWarning(message, options = {}) {
  log(message, "WARNING", options);
}

// 敏感信息日志函数 - 不保留原始内容，只记录摘要
function logSensitive(message, level = "INFO") {
  const byteLength = Buffer.byteLength(String(message ?? ""), "utf8");
  log(`[sensitive output redacted, ${byteLength} bytes]`, level, { sensitive: true });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getDeployLockContent() {
  const startedAt = new Date().toISOString();
  return [
    `pid=${process.pid}`,
    `startedAt=${startedAt}`,
    `script=${__filename}`,
    `cwd=${process.cwd()}`,
    "",
  ].join("\n");
}

async function acquireDeployLock() {
  const startedAt = Date.now();
  while (true) {
    try {
      const fd = fs.openSync(DEPLOY_LOCK_FILE, "wx");
      try {
        fs.writeFileSync(fd, getDeployLockContent(), "utf8");
      } finally {
        fs.closeSync(fd);
      }
      deployLockHeld = true;
      logInfo(`已创建部署锁文件: ${DEPLOY_LOCK_FILE}`);
      return;
    } catch (err) {
      if (err.code !== "EEXIST") {
        throw err;
      }
      if (Date.now() - startedAt >= DEPLOY_LOCK_TIMEOUT_MS) {
        throw new Error("等待部署锁超过 5 分钟，请确认现有部署结束后检查锁文件。");
      }

      logWarning(
        `检测到已有部署正在进行，等待锁文件删除: ${DEPLOY_LOCK_FILE}`,
      );
      await sleep(DEPLOY_LOCK_WAIT_MS);
    }
  }
}

function releaseDeployLock() {
  if (!deployLockHeld) {
    return;
  }

  try {
    fs.unlinkSync(DEPLOY_LOCK_FILE);
    logInfo(`已删除部署锁文件: ${DEPLOY_LOCK_FILE}`);
  } catch (err) {
    if (err.code !== "ENOENT") {
      logWarning(`删除部署锁文件失败: ${err.message}`);
    }
  } finally {
    deployLockHeld = false;
  }
}

function releaseDeployLockAndExit(signal) {
  releaseDeployLock();
  process.exit(signal === "SIGINT" ? 130 : 143);
}

process.once("exit", releaseDeployLock);
process.once("SIGINT", () => releaseDeployLockAndExit("SIGINT"));
process.once("SIGTERM", () => releaseDeployLockAndExit("SIGTERM"));

/**
 * SSH 远程登录函数 - 对应 Python 的 remote_login
 * @param {string} serverAddress
 * @param {string} username
 * @param {number} port
 * @param {string} privateKey
 * @returns {Promise<Client>}
 */
function remoteLogin(serverAddress, username, port, privateKey) {
  return new Promise((resolve, reject) => {
    const { Client } = getSSH2();
    const conn = new Client();

    const config = {
      host: serverAddress,
      username: username,
      port: port,
      privateKey: privateKey,
      readyTimeout: 30000,
      keepaliveInterval: 10000,
    };

    // 默认严格校验 SSH 主机密钥（与文件头“安全：默认严格 known_hosts 校验”一致）。
    // 期望指纹由 SERVER_HOST_KEY_SHA256 提供（逗号分隔，与多服务器列表对齐），格式为
    // `ssh-keyscan <host> | ssh-keygen -lf -` 输出的 SHA256 值（可带也可不带 "SHA256:" 前缀）。
    // 只有显式设置 ALLOW_UNVERIFIED_SSH_HOST=true 时才放宽校验（应急 opt-out）。
    const expectedFingerprints = (process.env.SERVER_HOST_KEY_SHA256 || "")
      .split(",")
      .map((fp) => fp.trim().replace(/^SHA256:/i, ""))
      .filter(Boolean);
    const allowUnverified = process.env.ALLOW_UNVERIFIED_SSH_HOST === "true";

    config.hostVerifier = (keyHash, verify) => {
      if (allowUnverified) {
        logWarning("ALLOW_UNVERIFIED_SSH_HOST=true：跳过 SSH 主机密钥校验（不推荐，仅限应急）");
        verify(true);
        return;
      }
      // ssh2 未设 hostHash 时传入的是原始主机密钥字节；按 OpenSSH 惯例计算
      // base64(sha256(key))，与 known_hosts 的 SHA256: 指纹一致。
      const rawKey = Buffer.isBuffer(keyHash) ? keyHash : Buffer.from(String(keyHash), "utf8");
      const actual = crypto.createHash("sha256").update(rawKey).digest("base64");
      if (expectedFingerprints.includes(actual)) {
        verify(true);
        return;
      }
      logError(
        `SSH 主机密钥校验失败：期望 ${
          expectedFingerprints.length > 0
            ? expectedFingerprints.map((fp) => `SHA256:${fp}`).join(", ")
            : "（未配置 SERVER_HOST_KEY_SHA256）"
        }，实际 SHA256:${actual}。` +
          "请配置 SERVER_HOST_KEY_SHA256 secret（`ssh-keyscan <host> | ssh-keygen -lf -` 输出的 SHA256 值，多服务器用逗号分隔），" +
          "或显式设置 ALLOW_UNVERIFIED_SSH_HOST=true 跳过（不推荐）。",
      );
      verify(false);
    };

    conn.on("ready", () => {
      // Never log env-derived SSH usernames; they are treated as sensitive credentials.
      logInfo(`SSH连接成功: [redacted]@${serverAddress}:${port}`);
      resolve(conn);
    });

    conn.on("error", (err) => {
      logError(`SSH连接失败: ${err.message}`);
      reject(err);
    });

    conn.connect(config);
  });
}

/**
 * 执行SSH命令的辅助函数
 * @param {Client} ssh
 * @param {string} command
 * @returns {Promise<{stdout: string, stderr: string}>}
 */
function execSSHCommand(ssh, command) {
  return new Promise((resolve, reject) => {
    ssh.exec(command, (err, stream) => {
      if (err) {
        reject(err);
        return;
      }

      let stdout = "";
      let stderr = "";

      stream.on("close", (code, signal) => {
        resolve({ stdout, stderr, code, signal });
      });

      stream.on("data", (data) => {
        stdout += data.toString();
      });

      stream.stderr.on("data", (data) => {
        stderr += data.toString();
      });
    });
  });
}

/**
 * 拉取 Docker 镜像 - 对应 Python 的 pull_docker_image
 * @param {Client} ssh
 * @param {string} imageUrl
 */
async function pullDockerImage(ssh, imageUrl) {
  if (!imageUrl || !imageUrl.includes(":")) {
    logError("错误：无效的 Docker 镜像 URL 格式");
    return;
  }

  logInfo(`正在拉取镜像: ${imageUrl}`);
  try {
    const result = await execSSHCommand(ssh, `docker pull ${shellQuote(imageUrl)}`);
    if (result.stdout) logSensitive(result.stdout);
    if (result.stderr) logSensitive(result.stderr, "ERROR");
  } catch (err) {
    logError(`拉取镜像失败: ${err.message}`);
    markDeployFailure();
  }
}

/**
 * 备份容器设置 - 对应 Python 的 backup_container_settings
 * @param {Client} ssh
 * @param {string} containerName
 * @returns {Promise<string|null>}
 */
async function backupContainerSettings(ssh, containerName) {
  try {
    const result = await execSSHCommand(ssh, `docker inspect ${shellQuote(containerName)}`);
    const containerInfo = result.stdout;

    if (!containerInfo || containerInfo.trim() === "") {
      logError(`错误：未找到容器 ${containerName} 的信息`);
      return null;
    }

    const backupFile = `/root/${containerName}_backup.json`;

    // 使用 SFTP 写入备份文件
    return new Promise((resolve, reject) => {
      ssh.sftp((err, sftp) => {
        if (err) {
          logError(`SFTP连接失败: ${err.message}`);
          reject(err);
          return;
        }

        const writeStream = sftp.createWriteStream(backupFile);
        writeStream.write(containerInfo);
        writeStream.end();

        writeStream.on("close", () => {
          logInfo(`容器设置已备份到：${backupFile}`);
          resolve(backupFile);
        });

        writeStream.on("error", (writeErr) => {
          logError(`备份写入失败: ${writeErr.message}`);
          reject(writeErr);
        });
      });
    });
  } catch (err) {
    logError(`备份容器设置失败: ${err.message}`);
    return null;
  }
}

/**
 * 检测 Docker 版本和平台信息
 * @param {Client} ssh
 * @returns {Promise<{version: string, platform: string, apiVersion: string}>}
 */
async function detectDockerInfo(ssh) {
  try {
    const versionResult = await execSSHCommand(
      ssh,
      'docker version --format "{{.Server.Version}}|{{.Server.Os}}|{{.Server.APIVersion}}"',
    );
    const [version, platform, apiVersion] = versionResult.stdout
      .trim()
      .split("|");

    logInfo(
      `检测到 Docker 版本: ${version}, 平台: ${platform}, API版本: ${apiVersion}`,
    );

    return {
      version: version || "unknown",
      platform: platform || "linux",
      apiVersion: apiVersion || "1.40",
    };
  } catch (err) {
    logWarning(`Docker 版本检测失败，使用默认配置: ${err.message}`);
    return {
      version: "unknown",
      platform: "linux",
      apiVersion: "1.40",
    };
  }
}

/**
 * 检查 Docker 参数兼容性
 * @param {string} dockerVersion
 * @param {string} platform
 * @param {string} apiVersion
 * @returns {Object} 兼容性配置
 */
function getDockerCompatibility(dockerVersion, platform, apiVersion) {
  const versionNum = parseFloat(dockerVersion.split(".").slice(0, 2).join("."));
  const apiVersionNum = parseFloat(apiVersion);

  return {
    supportsMount: versionNum >= 17.06,
    supportsPlatform: versionNum >= 17.09,
    supportsGPU: versionNum >= 19.03,
    isWindows: platform.toLowerCase().includes("windows"),
    supportsAdvanced: apiVersionNum >= 1.4,
    supportsCgroupV2: versionNum >= 20.1,
  };
}

function shellQuote(value) {
  const str = String(value ?? "");
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(str)) {
    return str;
  }
  return `'${str.replace(/'/g, `'\\''`)}'`;
}

// 生成 `--flag <value>` 片段，value 一律经 shellQuote 处理，避免把 docker inspect
// 输出或容器环境变量裸拼进远程 shell（$() / 反引号 / ${} 会被展开执行）。
function dockerRunFlag(flag, value) {
  return `${flag} ${shellQuote(value)}`;
}

// docker inspect 的 Config.Env 是「镜像自带 ENV + docker run -e」的合并结果，不能全量继承：
// 旧镜像的默认值（APP_GIT_SHA / TZ / NODE_OPTIONS / FRONTEND_DIST_DIR …）一旦变成新容器的
// 显式 -e，就会盖掉新镜像里的同名 ENV —— 短 SHA 曾因此永远停在首次部署那一版，同样地
// 以后改 Dockerfile 里的 ENV 也不会生效。
// 判据：拿「本容器创建时所用镜像的默认 Env」作差集，只继承真正的运行时覆盖。两份来源：
//   1. 上一轮写在容器上的记账 label（首选：部署末尾 docker image prune -a -f 会把旧镜像
//      删掉，只靠 image ID 下一轮就查不到）；
//   2. 历史容器没有 label 时，回退去 inspect inspect 结果里的 Image（不可变 image ID）。
const NON_INHERITED_ENV_KEYS = new Set([
  "APP_GIT_SHA",
  "VITE_GIT_SHA",
  "GIT_SHA",
  "GITHUB_SHA",
  "SOURCE_VERSION",
]);

// 记账 label：本容器所用镜像的默认 Env（JSON 数组，元素形如 "K=V"）
const IMAGE_ENV_LABEL_KEY = "io.synapse.image-env";

// "K=V" → "K"（无 = 号的异常条目按整串处理）
function envKeyOf(env) {
  const str = String(env ?? "");
  const separator = str.indexOf("=");
  return separator === -1 ? str : str.slice(0, separator);
}

function envListToMap(list) {
  return new Map(list.map((env) => [envKeyOf(env), String(env)]));
}

/**
 * @param {string} env 形如 "K=V" 的条目
 * @param {Map<string,string>|null} imageEnvMap 本容器所用镜像的默认 Env（key → 原始 "K=V"）；
 *        null 表示取不到，保守回退为「全部视为用户覆盖」（与修正前行为一致，
 *        避免默默丢掉 ADMIN_PASSWORD 这类真正的运行时覆盖）
 */
function shouldInheritEnv(env, imageEnvMap = null) {
  const key = envKeyOf(env);
  // PATH/HOSTNAME 由容器运行时自己给出，继承没有意义
  if (key === "PATH" || key === "HOSTNAME") {
    return false;
  }
  // 构建元数据无论如何都不继承，防止 -e 盖掉新镜像 ENV
  if (NON_INHERITED_ENV_KEYS.has(key)) {
    return false;
  }
  if (!imageEnvMap) {
    return true;
  }
  // 与镜像默认值完全相同 → 镜像带进来的，交给新镜像重新决定
  return imageEnvMap.get(key) !== env;
}

/**
 * 从容器 label 里读回记账的镜像默认 Env。没有/解析失败返回 null。
 * @param {Object.<string,string>|undefined} labels docker inspect 的 Config.Labels
 */
function readImageEnvFromLabels(labels) {
  const raw = labels ? labels[IMAGE_ENV_LABEL_KEY] : undefined;
  if (typeof raw !== "string" || raw.length === 0) {
    return null;
  }
  try {
    const list = JSON.parse(raw);
    return Array.isArray(list) ? envListToMap(list) : null;
  } catch {
    return null;
  }
}

/**
 * 取镜像自带的默认环境变量（key → 原始 "K=V"）。失败返回 null，由调用方回退。
 * @param {Client} ssh
 * @param {string} imageRef 镜像 tag 或 image ID
 */
async function fetchImageEnvMap(ssh, imageRef) {
  if (!imageRef) {
    return null;
  }
  try {
    const result = await execSSHCommand(
      ssh,
      `docker image inspect ${shellQuote(imageRef)} --format '{{json .Config.Env}}'`,
    );
    if (result.code !== 0) {
      return null;
    }
    const list = JSON.parse((result.stdout || "").trim() || "null");
    return Array.isArray(list) ? envListToMap(list) : null;
  } catch {
    return null;
  }
}

function normalizeDockerCommand(command) {
  if (command === null || command === undefined) {
    return [];
  }

  if (Array.isArray(command)) {
    return command.map((part) => String(part));
  }

  return [String(command)];
}

function getDockerStartupCommandParts(config = {}) {
  const entrypoint = normalizeDockerCommand(config.Entrypoint);
  const cmd = normalizeDockerCommand(config.Cmd);

  return {
    entrypointExecutable: entrypoint.length > 0 ? entrypoint[0] : null,
    commandArgs: [...entrypoint.slice(1), ...cmd],
  };
}

function buildDockerEntrypointOption(config = {}) {
  const { entrypointExecutable } = getDockerStartupCommandParts(config);
  if (entrypointExecutable === null) {
    return "";
  }

  return `--entrypoint ${shellQuote(entrypointExecutable)}`;
}

function buildDockerImageAndCommand(image, config = {}) {
  const { commandArgs } = getDockerStartupCommandParts(config);
  return [shellQuote(image), ...commandArgs.map(shellQuote)].join(" ");
}

function isSpecialNetworkMode(networkMode) {
  return (
    networkMode === "host" ||
    networkMode === "none" ||
    networkMode.startsWith("container:") ||
    networkMode.startsWith("service:")
  );
}

function getNetworkEntries(networkSettings) {
  const networks = (networkSettings && networkSettings.Networks) || {};
  return Object.entries(networks)
    .filter(([networkName]) => networkName)
    .map(([networkName, endpoint]) => ({
      name: networkName,
      endpoint: endpoint || {},
    }));
}

function getDockerNetworkPlan(hostConfig = {}, networkSettings = {}) {
  const networkMode = String(hostConfig.NetworkMode || "").trim();
  const networks = getNetworkEntries(networkSettings);
  const byName = new Map(networks.map((network) => [network.name, network]));

  if (networkMode && networkMode !== "default") {
    if (networkMode === "bridge") {
      return {
        runNetwork: null,
        primaryNetwork: byName.get("bridge") || null,
        connectNetworks: networks.filter(
          (network) => network.name !== "bridge",
        ),
      };
    }

    if (isSpecialNetworkMode(networkMode)) {
      return {
        runNetwork: networkMode,
        primaryNetwork: null,
        connectNetworks: [],
      };
    }

    const primaryNetwork = byName.get(networkMode) || {
      name: networkMode,
      endpoint: {},
    };

    return {
      runNetwork: networkMode,
      primaryNetwork,
      connectNetworks: networks.filter(
        (network) => network.name !== primaryNetwork.name,
      ),
    };
  }

  const bridgeNetwork = byName.get("bridge");
  if (bridgeNetwork) {
    return {
      runNetwork: null,
      primaryNetwork: bridgeNetwork,
      connectNetworks: networks.filter((network) => network.name !== "bridge"),
    };
  }

  const [primaryNetwork, ...connectNetworks] = networks;
  return {
    runNetwork: primaryNetwork ? primaryNetwork.name : null,
    primaryNetwork: primaryNetwork || null,
    connectNetworks,
  };
}

function getUserNetworkAliases(endpoint) {
  const aliases = Array.isArray(endpoint.Aliases) ? endpoint.Aliases : [];
  const generatedAliasPattern = /^[0-9a-f]{12,64}$/i;

  return [...new Set(aliases)].filter(
    (alias) => alias && !generatedAliasPattern.test(alias),
  );
}

function getEndpointIPv4(endpoint) {
  return (endpoint.IPAMConfig && endpoint.IPAMConfig.IPv4Address) || "";
}

function getEndpointIPv6(endpoint) {
  return (endpoint.IPAMConfig && endpoint.IPAMConfig.IPv6Address) || "";
}

function getEndpointLinkLocalIPs(endpoint) {
  if (endpoint.IPAMConfig && Array.isArray(endpoint.IPAMConfig.LinkLocalIPs)) {
    return endpoint.IPAMConfig.LinkLocalIPs;
  }
  return [];
}

function buildDockerRunNetworkArgs(networkPlan) {
  if (!networkPlan.runNetwork) {
    return [];
  }

  const args = [`--network ${shellQuote(networkPlan.runNetwork)}`];
  const endpoint = networkPlan.primaryNetwork
    ? networkPlan.primaryNetwork.endpoint
    : null;
  if (
    !endpoint ||
    isSpecialNetworkMode(networkPlan.runNetwork) ||
    networkPlan.runNetwork === "bridge"
  ) {
    return args;
  }

  for (const alias of getUserNetworkAliases(endpoint)) {
    args.push(`--network-alias ${shellQuote(alias)}`);
  }

  const ipv4 = getEndpointIPv4(endpoint);
  if (ipv4) {
    args.push(`--ip ${shellQuote(ipv4)}`);
  }

  const ipv6 = getEndpointIPv6(endpoint);
  if (ipv6) {
    args.push(`--ip6 ${shellQuote(ipv6)}`);
  }

  for (const linkLocalIP of getEndpointLinkLocalIPs(endpoint)) {
    args.push(`--link-local-ip ${shellQuote(linkLocalIP)}`);
  }

  return args;
}

function buildDockerNetworkConnectCommand(network, containerName) {
  const options = [];
  const endpoint = network.endpoint || {};

  for (const alias of getUserNetworkAliases(endpoint)) {
    options.push(`--alias ${shellQuote(alias)}`);
  }

  const ipv4 = getEndpointIPv4(endpoint);
  if (ipv4 && network.name !== "bridge") {
    options.push(`--ip ${shellQuote(ipv4)}`);
  }

  const ipv6 = getEndpointIPv6(endpoint);
  if (ipv6 && network.name !== "bridge") {
    options.push(`--ip6 ${shellQuote(ipv6)}`);
  }

  for (const linkLocalIP of getEndpointLinkLocalIPs(endpoint)) {
    options.push(`--link-local-ip ${shellQuote(linkLocalIP)}`);
  }

  if (endpoint.DriverOpts) {
    for (const [key, value] of Object.entries(endpoint.DriverOpts)) {
      options.push(`--driver-opt ${shellQuote(`${key}=${value}`)}`);
    }
  }

  const optionPart = options.length > 0 ? `${options.join(" ")} ` : "";
  return `docker network connect ${optionPart}${shellQuote(network.name)} ${shellQuote(containerName)}`;
}

function buildDockerNetworkConnectCommands(networkPlan, containerName) {
  return networkPlan.connectNetworks.map((network) =>
    buildDockerNetworkConnectCommand(network, containerName),
  );
}

/**
 * 重新创建容器 - 对应 Python 的 recreate_container
 * 完全分析 docker inspect 输出并继承所有可能的配置
 * 增加了 Docker 版本兼容性检测和自动适配
 * @param {Client} ssh
 * @param {string} oldContainerName
 * @param {string} newImageUrl
 */
async function recreateContainer(ssh, oldContainerName, newImageUrl) {
  try {
    // 无 /app/data 挂载时，env-manager 的文件会随容器消失。宿主机固定配置在切换前校验。
    const extensionEnv = await readBilibiliExtensionDeployEnv(
      (command) => execSSHCommand(ssh, command),
      oldContainerName,
    );
    // 检测 Docker 版本和平台信息
    const dockerInfo = await detectDockerInfo(ssh);
    const compatibility = getDockerCompatibility(
      dockerInfo.version,
      dockerInfo.platform,
      dockerInfo.apiVersion,
    );

    let newContainerName = `${oldContainerName}_old`;

    // 获取现有容器列表
    const listResult = await execSSHCommand(
      ssh,
      "docker ps -a --format '{{.Names}}'",
    );
    const existingContainers = listResult.stdout
      .split("\n")
      .filter((name) => name.trim());

    // 确保新容器名唯一
    while (existingContainers.includes(newContainerName)) {
      newContainerName += "_old";
    }

    // 重命名旧容器
    await execSSHCommand(
      ssh,
      `docker rename ${shellQuote(oldContainerName)} ${shellQuote(newContainerName)}`,
    );

    // 获取容器配置
    const inspectResult = await execSSHCommand(
      ssh,
      `docker inspect ${shellQuote(newContainerName)}`,
    );
    let containerInfo;
    try {
      containerInfo = JSON.parse(inspectResult.stdout);
    } catch (parseErr) {
      logError(`解析容器信息失败: ${parseErr.message}`);
      markDeployFailure();
      return;
    }

    // 删除旧容器
    await execSSHCommand(ssh, `docker rm ${shellQuote(newContainerName)}`);

    if (!containerInfo || containerInfo.length === 0) {
      logError(`错误：未找到容器 ${oldContainerName} 的信息`);
      markDeployFailure();
      return;
    }

    const config = containerInfo[0].Config;
    const hostConfig = containerInfo[0].HostConfig || {};
    const networkSettings = containerInfo[0].NetworkSettings || {};

    // 区分「用户 -e 覆盖」与「镜像自带默认值」：优先用上一轮写的记账 label（旧镜像已被
    // docker image prune -a -f 删掉时唯一可靠来源），没有才回退 inspect 旧 image ID。
    const oldImageEnvMap =
      readImageEnvFromLabels(config.Labels) ??
      (await fetchImageEnvMap(ssh, containerInfo[0].Image));
    // 本轮新镜像的默认 Env，写回 label 供下一轮差集使用
    const newImageEnvMap = await fetchImageEnvMap(ssh, newImageUrl);

    let createCommand = `docker run -d --name ${shellQuote(oldContainerName)} `;

    // === Config 部分继承 ===

    // 继承主机名
    if (config.Hostname) {
      createCommand += `${dockerRunFlag("--hostname", config.Hostname)} `;
    }

    // 继承域名
    if (config.Domainname) {
      createCommand += `${dockerRunFlag("--domainname", config.Domainname)} `;
    }

    // 继承用户设置
    if (config.User) {
      createCommand += `${dockerRunFlag("--user", config.User)} `;
    }

    // 继承是否分配TTY
    if (config.Tty) {
      createCommand += `--tty `;
    }

    // 继承是否保持STDIN开放
    if (config.OpenStdin) {
      createCommand += `--interactive `;
    }

    // 继承是否分离模式（已在docker run -d中设置）

    // 继承环境变量：只继承真正的运行时覆盖，镜像默认值交给新镜像
    const envVars = config.Env || [];
    if (!oldImageEnvMap) {
      logWarning(
        "未能确定本容器所用镜像的默认环境变量（无记账 label 且旧镜像已清理），本轮仅按静态清单过滤构建元数据",
      );
    }
    const droppedImageDefaults = [];
    for (const env of envVars) {
      if (extensionEnv.has(envKeyOf(env))) continue;
      if (shouldInheritEnv(env, oldImageEnvMap)) {
        createCommand += `${dockerRunFlag("-e", env)} `;
      } else if (!env.startsWith("PATH=") && !env.startsWith("HOSTNAME=")) {
        droppedImageDefaults.push(envKeyOf(env));
      }
    }
    for (const [key, value] of extensionEnv) {
      createCommand += `${dockerRunFlag("-e", `${key}=${value}`)} `;
    }
    if (droppedImageDefaults.length > 0) {
      // 只记 key，不记值（运行时覆盖里可能含密钥）
      logInfo(
        `不继承镜像默认环境变量 ${droppedImageDefaults.length} 项，改用新镜像值：${droppedImageDefaults.join(", ")}`,
      );
    }

    // 继承入口点；CMD 会在镜像名后追加，避免篡改原容器启动命令
    const entrypointOption = buildDockerEntrypointOption(config);
    if (entrypointOption) {
      createCommand += `${entrypointOption} `;
    }

    // 继承工作目录
    if (config.WorkingDir) {
      createCommand += `${dockerRunFlag("--workdir", config.WorkingDir)} `;
    }

    // 继承暴露端口（通过PortBindings处理）

    // 继承标签（记账 label 不沿用旧值，由本轮重新写）
    if (config.Labels) {
      for (const [key, value] of Object.entries(config.Labels)) {
        // 跳过系统标签
        if (
          key !== IMAGE_ENV_LABEL_KEY &&
          !key.startsWith("org.opencontainers") &&
          !key.startsWith("maintainer")
        ) {
          createCommand += `${dockerRunFlag("--label", `${key}=${value}`)} `;
        }
      }
    }
    if (newImageEnvMap) {
      createCommand += `${dockerRunFlag(
        "--label",
        `${IMAGE_ENV_LABEL_KEY}=${JSON.stringify([...newImageEnvMap.values()])}`,
      )} `;
    }

    // 继承停止信号
    if (config.StopSignal && config.StopSignal !== "SIGTERM") {
      createCommand += `${dockerRunFlag("--stop-signal", config.StopSignal)} `;
    }

    // 继承停止超时（兼容性检查）
    if (
      config.StopTimeout &&
      config.StopTimeout !== 10 &&
      compatibility.supportsAdvanced
    ) {
      createCommand += `${dockerRunFlag("--stop-timeout", config.StopTimeout)} `;
    }

    // === HostConfig 部分继承 ===

    // 继承端口映射
    const portBindings = hostConfig.PortBindings || {};
    for (const [port, bindings] of Object.entries(portBindings)) {
      for (const binding of bindings) {
        const hostIp = binding.HostIp || "0.0.0.0";
        const hostPort = binding.HostPort;
        const containerPort = port.split("/")[0];
        createCommand += `${dockerRunFlag("-p", `${hostIp}:${hostPort}:${containerPort}`)} `;
      }
    }

    // 继承挂载卷和权限（兼容性处理）
    const mounts = hostConfig.Mounts || [];
    const mountPoints = containerInfo[0].MountPoints || {};
    const volumes = containerInfo[0].Volumes || {};
    const allMountTargets = new Set();

    // 处理 Mounts 中的挂载
    for (const mount of mounts) {
      if (mount.Target) {
        allMountTargets.add(mount.Target);
        if (mount.Source) {
          if (compatibility.supportsMount && mount.Type) {
            // 使用新的 --mount 语法（Docker 17.06+）
            let mountCmd = `--mount type=${mount.Type},source=${mount.Source},target=${mount.Target}`;
            if (mount.ReadOnly) {
              mountCmd += ",readonly";
            }
            if (mount.BindOptions && mount.BindOptions.Propagation) {
              mountCmd += `,bind-propagation=${mount.BindOptions.Propagation}`;
            }
            createCommand += `${shellQuote(mountCmd)} `;
          } else {
            // 使用传统的 -v 语法
            let mountCmd = `-v ${mount.Source}:${mount.Target}`;
            if (mount.Mode && mount.Mode !== "rw") {
              mountCmd += `:${mount.Mode}`;
            }
            createCommand += `${shellQuote(mountCmd)} `;
          }
        }
      }
    }

    // 检查MountPoints
    for (const [target, mp] of Object.entries(mountPoints)) {
      if (!allMountTargets.has(target)) {
        const source = mp.Source;
        if (source) {
          logInfo(`自动补全挂载: ${source} -> ${target}`);
          let mountCmd = `-v ${source}:${target}`;
          if (mp.Mode && mp.Mode !== "rw") {
            mountCmd += `:${mp.Mode}`;
          }
          createCommand += `${shellQuote(mountCmd)} `;
          allMountTargets.add(target);
        }
      }
    }

    // 检查Volumes
    for (const [target, source] of Object.entries(volumes)) {
      if (!allMountTargets.has(target)) {
        logInfo(`自动补全挂载: ${source} -> ${target}`);
        createCommand += `${shellQuote(`-v ${source}:${target}`)} `;
        allMountTargets.add(target);
      }
    }

    // 继承网络模式：docker run 只能指定一个主网络，附加网络需要创建后 connect
    const networkPlan = getDockerNetworkPlan(hostConfig, networkSettings);
    const runNetworkArgs = buildDockerRunNetworkArgs(networkPlan);
    if (runNetworkArgs.length > 0) {
      createCommand += `${runNetworkArgs.join(" ")} `;
    }
    const connectNetworkCommands = buildDockerNetworkConnectCommands(
      networkPlan,
      oldContainerName,
    );

    // 继承重启策略
    const restartPolicy = hostConfig.RestartPolicy || {};
    if (restartPolicy.Name) {
      createCommand += `${dockerRunFlag("--restart", restartPolicy.Name)} `;
      if (
        restartPolicy.MaximumRetryCount &&
        restartPolicy.MaximumRetryCount > 0
      ) {
        createCommand += `${dockerRunFlag("--restart-max-retries", restartPolicy.MaximumRetryCount)} `;
      }
    }

    // 继承资源限制
    if (hostConfig.Memory && hostConfig.Memory > 0) {
      createCommand += `${dockerRunFlag("--memory", hostConfig.Memory)} `;
    }
    if (hostConfig.CpuPeriod && hostConfig.CpuPeriod > 0) {
      createCommand += `${dockerRunFlag("--cpu-period", hostConfig.CpuPeriod)} `;
    }
    if (hostConfig.CpuQuota && hostConfig.CpuQuota > 0) {
      createCommand += `${dockerRunFlag("--cpu-quota", hostConfig.CpuQuota)} `;
    }
    if (hostConfig.CpusetCpus) {
      createCommand += `${dockerRunFlag("--cpuset-cpus", hostConfig.CpusetCpus)} `;
    }
    if (hostConfig.CpusetMems) {
      createCommand += `${dockerRunFlag("--cpuset-mems", hostConfig.CpusetMems)} `;
    }

    // 继承IO限制
    if (hostConfig.BlkioWeight && hostConfig.BlkioWeight > 0) {
      createCommand += `${dockerRunFlag("--blkio-weight", hostConfig.BlkioWeight)} `;
    }

    // 继承设备映射
    const devices = hostConfig.Devices || [];
    for (const device of devices) {
      const pathOnHost = device.PathOnHost || "";
      const pathInContainer = device.PathInContainer || "";
      const cgroupPermissions = device.CgroupPermissions || "";
      if (pathOnHost && pathInContainer) {
        let deviceCmd = `--device ${pathOnHost}:${pathInContainer}`;
        if (cgroupPermissions) {
          deviceCmd += `:${cgroupPermissions}`;
        }
        createCommand += `${shellQuote(deviceCmd)} `;
      }
    }

    // 继承特权模式
    if (hostConfig.Privileged) {
      createCommand += `--privileged `;
    }

    // 继承安全选项
    if (hostConfig.SecurityOpt && hostConfig.SecurityOpt.length > 0) {
      for (const secOpt of hostConfig.SecurityOpt) {
        createCommand += `${dockerRunFlag("--security-opt", secOpt)} `;
      }
    }

    // 继承能力添加/删除
    if (hostConfig.CapAdd && hostConfig.CapAdd.length > 0) {
      for (const cap of hostConfig.CapAdd) {
        createCommand += `${dockerRunFlag("--cap-add", cap)} `;
      }
    }
    if (hostConfig.CapDrop && hostConfig.CapDrop.length > 0) {
      for (const cap of hostConfig.CapDrop) {
        createCommand += `${dockerRunFlag("--cap-drop", cap)} `;
      }
    }

    // 继承DNS设置
    if (hostConfig.Dns && hostConfig.Dns.length > 0) {
      for (const dns of hostConfig.Dns) {
        createCommand += `${dockerRunFlag("--dns", dns)} `;
      }
    }
    if (hostConfig.DnsSearch && hostConfig.DnsSearch.length > 0) {
      for (const dnsSearch of hostConfig.DnsSearch) {
        createCommand += `${dockerRunFlag("--dns-search", dnsSearch)} `;
      }
    }
    if (hostConfig.DnsOptions && hostConfig.DnsOptions.length > 0) {
      for (const dnsOpt of hostConfig.DnsOptions) {
        createCommand += `${dockerRunFlag("--dns-option", dnsOpt)} `;
      }
    }

    // 继承额外主机映射
    if (hostConfig.ExtraHosts && hostConfig.ExtraHosts.length > 0) {
      for (const host of hostConfig.ExtraHosts) {
        createCommand += `${dockerRunFlag("--add-host", host)} `;
      }
    }

    // 继承PID模式
    if (hostConfig.PidMode && hostConfig.PidMode !== "") {
      createCommand += `${dockerRunFlag("--pid", hostConfig.PidMode)} `;
    }

    // 继承IPC模式
    if (hostConfig.IpcMode && hostConfig.IpcMode !== "private") {
      createCommand += `${dockerRunFlag("--ipc", hostConfig.IpcMode)} `;
    }

    // 继承UTS模式
    if (hostConfig.UTSMode && hostConfig.UTSMode !== "") {
      createCommand += `${dockerRunFlag("--uts", hostConfig.UTSMode)} `;
    }

    // 继承用户命名空间模式
    if (hostConfig.UsernsMode && hostConfig.UsernsMode !== "") {
      createCommand += `${dockerRunFlag("--userns", hostConfig.UsernsMode)} `;
    }

    // 继承只读根文件系统
    if (hostConfig.ReadonlyRootfs) {
      createCommand += `--read-only `;
    }

    // 继承临时文件系统
    if (hostConfig.Tmpfs) {
      for (const [tmpfsPath, options] of Object.entries(hostConfig.Tmpfs)) {
        const tmpfsSpec = options ? `${tmpfsPath}:${options}` : tmpfsPath;
        createCommand += `${dockerRunFlag("--tmpfs", tmpfsSpec)} `;
      }
    }

    // 继承系统调用过滤
    if (hostConfig.Sysctls) {
      for (const [key, value] of Object.entries(hostConfig.Sysctls)) {
        createCommand += `${dockerRunFlag("--sysctl", `${key}=${value}`)} `;
      }
    }

    // 继承运行时
    if (hostConfig.Runtime && hostConfig.Runtime !== "runc") {
      createCommand += `${dockerRunFlag("--runtime", hostConfig.Runtime)} `;
    }

    // 继承日志驱动与日志选项（与 generateDockerRunCommand 保持一致，避免重建后静默丢回无上限的 json-file）
    if (
      hostConfig.LogConfig &&
      hostConfig.LogConfig.Type &&
      hostConfig.LogConfig.Type !== "json-file"
    ) {
      createCommand += `${dockerRunFlag("--log-driver", hostConfig.LogConfig.Type)} `;
      if (hostConfig.LogConfig.Config) {
        for (const [logKey, logValue] of Object.entries(hostConfig.LogConfig.Config)) {
          createCommand += `${dockerRunFlag("--log-opt", `${logKey}=${logValue}`)} `;
        }
      }
    }

    // 跳过控制台大小设置 - 该参数在大多数 Docker 版本中不被支持
    // if (hostConfig.ConsoleSize && hostConfig.ConsoleSize.length === 2) {
    //     createCommand += `--console-size ${hostConfig.ConsoleSize[0]},${hostConfig.ConsoleSize[1]} `;
    // }

    // 继承隔离技术（Windows平台）
    if (
      hostConfig.Isolation &&
      hostConfig.Isolation !== "default" &&
      compatibility.isWindows
    ) {
      createCommand += `${dockerRunFlag("--isolation", hostConfig.Isolation)} `;
    }

    // 等待5秒
    await new Promise((resolve) => setTimeout(resolve, 5000));
    createCommand += buildDockerImageAndCommand(newImageUrl, config);

    // 检查并删除可能存在的旧容器
    const finalListResult = await execSSHCommand(
      ssh,
      "docker ps -a --format '{{.Names}}'",
    );
    const finalExistingContainers = finalListResult.stdout
      .split("\n")
      .filter((name) => name.trim());

    if (finalExistingContainers.includes(newContainerName)) {
      logInfo(`旧容器 ${newContainerName} 存在，正在删除...`);
      await execSSHCommand(ssh, `docker rm -f ${shellQuote(newContainerName)}`);
    }

    // 再等待5秒
    await new Promise((resolve) => setTimeout(resolve, 5000));
    logInfo("已休眠5s，正在创建新容器");

    // 输出创建命令用于调试（敏感信息只记录到日志文件）
    logSensitive(`创建命令: ${createCommand}`);

    // 创建新容器
    const createResult = await execSSHCommand(ssh, createCommand);
    if (createResult.stdout) logSensitive(createResult.stdout);
    if (createResult.stderr) logSensitive(createResult.stderr, "ERROR");
    // docker run 非零退出 = 新容器根本没起来，此时旧容器已被删除，服务是停的。
    // 之前这里只把 stderr 记成 ERROR 就走下去了，退出码仍是 0。
    if (typeof createResult.code === "number" && createResult.code !== 0) {
      logError(`创建容器失败：docker run 退出码 ${createResult.code}`);
      markDeployFailure();
    }

    for (const connectCommand of connectNetworkCommands) {
      logSensitive(`继承附加网络命令: ${connectCommand}`);
      const connectResult = await execSSHCommand(ssh, connectCommand);
      if (connectResult.stdout) logSensitive(connectResult.stdout);
      if (connectResult.stderr) logSensitive(connectResult.stderr, "ERROR");
    }

    logInfo(`容器重新创建完成: ${oldContainerName}`);
  } catch (err) {
    logError(`重新创建容器失败: ${err.message}`);
    markDeployFailure();
  }
}

/**
 * 清理未使用的镜像 - 对应 Python 的 cleanup_unused_images
 * @param {Client} ssh
 */
async function cleanupUnusedImages(ssh) {
  logInfo("正在清理未使用的 Docker 镜像...");
  try {
    const result = await execSSHCommand(ssh, "docker image prune -a -f");
    if (result.stdout) logSensitive(result.stdout);
    if (result.stderr) logSensitive(result.stderr, "ERROR");
  } catch (err) {
    logError(`清理镜像失败: ${err.message}`);
  }
}

/**
 * 上传日志文件 - 对应 Python 的 upload_log_file
 * @param {string} logPath
 * @param {string} adminPassword
 * @returns {Promise<string|null>}
 */
async function uploadLogFile(logPath, adminPassword) {
  try {
    if (!fs.existsSync(logPath)) {
      logWarning(`日志文件 ${logPath} 不存在，跳过上传。`);
      return null;
    }

    const stats = fs.statSync(logPath);
    if (stats.size >= 25600) {
      logWarning(`日志文件大于25KB（${stats.size}字节），不上传。`);
      return null;
    }

    const url = "https://chloemlla.com/api/sharelog";
    const FormData = getFormData();
    const axios = getAxios();
    const formData = new FormData();
    formData.append(
      "file",
      fs.createReadStream(logPath),
      path.basename(logPath),
    );
    formData.append("adminPassword", adminPassword);

    const response = await axios.post(url, formData, {
      headers: {
        ...formData.getHeaders(),
      },
      timeout: 15000,
    });

    if (response.status === 200) {
      const data = response.data;
      let link = data.link;
      if (!link && data.id) {
        // 兼容只返回id的情况
        link = `https://chloemlla.com/logshare?id=${data.id}`;
      }
      if (link) {
        logInfo(`日志已上传: ${link} (可直接预览/下载)`);
        return link;
      } else {
        logWarning(`API响应异常: ${JSON.stringify(response.data)}`);
      }
    } else {
      logWarning(`API响应异常: ${response.data}`);
    }
  } catch (err) {
    logWarning(`API上传日志失败: ${err.message}`);
  }
  return null;
}

/**
 * 查询日志文件 - 对应 Python 的 query_log_file
 * @param {string} logId
 * @param {string} adminPassword
 * @returns {Promise<string|null>}
 */
async function queryLogFile(logId, adminPassword) {
  try {
    const axios = getAxios();
    const url = `https://chloemlla.com/api/sharelog/${logId}`;
    const data = { adminPassword };

    const response = await axios.post(url, data, {
      timeout: 10000,
    });

    if (response.status === 200 && response.data.content) {
      return response.data.content;
    } else {
      logWarning(`日志查询失败: ${JSON.stringify(response.data)}`);
    }
  } catch (err) {
    logWarning(`日志查询异常: ${err.message}`);
  }
  return null;
}

/**
 * 写入部署日志 - 对应 Python 的 write_deploy_log
 * @param {string} serverAddress
 * @param {string[]} containerNames
 * @param {string} imageUrl
 * @returns {string}
 */
function writeDeployLog(serverAddress, containerNames, imageUrl) {
  const logPath = "deploy.log";
  const timestamp = new Date().toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

  const logContent = [
    `部署时间: ${timestamp}`,
    `服务器: [redacted]`,
    // Keep env-derived usernames out of on-disk deploy logs.
    `用户名: [redacted]`,
    `容器: ${containerNames.join(", ")}`,
    `镜像: ${imageUrl}`,
    "",
    "--- 运行日志 ---",
    inMemoryHandler.getLogs(),
  ].join("\n");

  fs.writeFileSync(logPath, logContent, "utf8");
  return logPath;
}

/**
 * 主函数 - 对应 Python 的 main
 */
async function main() {
  await acquireDeployLock();
  try {
    const imageUrl = (process.env.IMAGE_URL || "").trim();
    const serverAddresses = (process.env.SERVER_ADDRESS || "").split(",");
    const usernames = (process.env.USERNAME || "").split(",");
    const ports = (process.env.PORT || "22").split(",");
    const privateKeys = (process.env.PRIVATE_KEY || "").split(",");
    const containerNamesList = (process.env.CONTAINER_NAMES || "").split(",");

    const numServers = serverAddresses.length;

    // 验证环境变量数量一致性
    if (
      !(
        serverAddresses.length === usernames.length &&
        usernames.length === ports.length &&
        ports.length === privateKeys.length &&
        privateKeys.length === containerNamesList.length
      )
    ) {
      logError("请确保所有服务器相关环境变量数量一致，并用英文逗号分隔。");
      process.exitCode = 1;
      return;
    }

    // 处理每个服务器
    for (let i = 0; i < numServers; i++) {
      const serverAddress = serverAddresses[i].trim();
      const username = usernames[i].trim();
      const port = ports[i].trim() ? parseInt(ports[i].trim()) : 22;
      const privateKey = privateKeys[i].trim();
      const containerNames = containerNamesList[i]
        .split("&")
        .map((name) => name.trim())
        .filter((name) => name);

      // 验证必要参数
      if (
        !(
          serverAddress &&
          username &&
          privateKey &&
          imageUrl &&
          containerNames.length > 0
        )
      ) {
        logError(`第${i + 1}组服务器配置有缺失，请检查环境变量。`);
        markDeployFailure();
        continue;
      }

      logInfo(`\n===== 正在处理服务器: ${serverAddress} =====`);

      let ssh;
      try {
        // 建立SSH连接
        ssh = await remoteLogin(serverAddress, username, port, privateKey);

        // 处理每个容器
        for (const containerName of containerNames) {
          logInfo(`正在处理容器：${containerName}`);

          // 备份容器设置
          const backupFile = await backupContainerSettings(ssh, containerName);
          if (!backupFile) {
            markDeployFailure();
            continue;
          }

          // 拉取新镜像
          await pullDockerImage(ssh, imageUrl);

          // 重新创建容器
          await recreateContainer(ssh, containerName, imageUrl);
        }

        // 清理未使用的镜像
        await cleanupUnusedImages(ssh);
      } catch (err) {
        logError(`处理服务器 ${serverAddress} 时发生错误: ${err.message}`);
        markDeployFailure();
      } finally {
        if (ssh) {
          ssh.end();
          logInfo(`SSH连接已关闭: ${serverAddress}`);
        }
      }

      // 部署日志由 CI artifact 保留；不再把生产管理员口令交给分享接口。
      writeDeployLog(serverAddress, containerNames, imageUrl);
    }

    if (deployFailed) {
      logError("\n===== 部署未全部成功：存在失败的服务器或容器，见上方 ERROR 行 =====");
      process.exitCode = 1;
      return;
    }

    logInfo("\n===== 所有服务器部署完成 =====");
  } catch (err) {
    logError(`主函数执行失败: ${err.message}`);
    process.exitCode = 1;
  } finally {
    releaseDeployLock();
  }
}

/**
 * 从 docker inspect JSON 生成 docker run 命令
 * @param {Object} inspectData - docker inspect 输出的 JSON 对象（单个容器）
 * @param {string} [overrideImage] - 可选，覆盖镜像名
 * @returns {string} docker run 命令字符串
 */
function generateDockerRunCommand(inspectData, overrideImage) {
  const config = inspectData.Config || {};
  const hostConfig = inspectData.HostConfig || {};
  const networkSettings = inspectData.NetworkSettings || {};
  const containerName = inspectData.Name
    ? inspectData.Name.replace(/^\//, "")
    : "unnamed";
  const image = overrideImage || config.Image || "unknown";

  let cmd = `docker run -d --name ${shellQuote(containerName)}`;

  // 主机名
  if (config.Hostname && config.Hostname !== containerName.slice(0, 12)) {
    cmd += ` --hostname ${shellQuote(config.Hostname)}`;
  }

  // 域名
  if (config.Domainname) {
    cmd += ` --domainname ${shellQuote(config.Domainname)}`;
  }

  // 用户
  if (config.User) {
    cmd += ` --user ${shellQuote(config.User)}`;
  }

  // TTY / stdin
  if (config.Tty) cmd += " --tty";
  if (config.OpenStdin) cmd += " --interactive";

  // 环境变量：离线 inspect 工具，拿不到镜像默认 Env 就只能从记账 label 读；
  // label 也没有时按静态清单过滤（部署路径上的精确差集见 recreateContainer）。
  const envVars = config.Env || [];
  const imageEnvMap = readImageEnvFromLabels(config.Labels);
  for (const env of envVars) {
    if (shouldInheritEnv(env, imageEnvMap)) {
      cmd += ` \\\n  -e ${shellQuote(env)}`;
    }
  }

  // 入口点
  const entrypointOption = buildDockerEntrypointOption(config);
  if (entrypointOption) {
    cmd += ` \\\n  ${entrypointOption}`;
  }

  // 工作目录
  if (config.WorkingDir) {
    cmd += ` \\\n  --workdir ${shellQuote(config.WorkingDir)}`;
  }

  // 标签（记账 label 由部署流程写入，这里不重复处理）
  if (config.Labels) {
    for (const [key, value] of Object.entries(config.Labels)) {
      if (
        key !== IMAGE_ENV_LABEL_KEY &&
        !key.startsWith("org.opencontainers") &&
        !key.startsWith("maintainer")
      ) {
        cmd += ` \\\n  --label ${shellQuote(`${key}=${value}`)}`;
      }
    }
  }

  // 停止信号
  if (config.StopSignal && config.StopSignal !== "SIGTERM") {
    cmd += ` --stop-signal ${shellQuote(config.StopSignal)}`;
  }

  // 端口映射
  const portBindings = hostConfig.PortBindings || {};
  for (const [port, bindings] of Object.entries(portBindings)) {
    if (!bindings) continue;
    for (const binding of bindings) {
      const hostIp =
        binding.HostIp && binding.HostIp !== "0.0.0.0"
          ? binding.HostIp + ":"
          : "";
      const hostPort = binding.HostPort;
      const containerPort = port; // 保留协议如 80/tcp
      cmd += ` \\\n  -p ${shellQuote(`${hostIp}${hostPort}:${containerPort}`)}`;
    }
  }

  // 挂载卷 - 优先使用 Mounts，再补充 Binds
  const mountTargets = new Set();
  const mounts = hostConfig.Mounts || [];
  for (const mount of mounts) {
    if (mount.Source && mount.Target) {
      mountTargets.add(mount.Target);
      let vol = `-v ${mount.Source}:${mount.Target}`;
      if (mount.Mode && mount.Mode !== "rw") vol += `:${mount.Mode}`;
      cmd += ` \\\n  ${shellQuote(vol)}`;
    }
  }
  const binds = hostConfig.Binds || [];
  for (const bind of binds) {
    // bind 格式: source:target[:mode]
    const parts = bind.split(":");
    const target = parts.length >= 2 ? parts[1] : null;
    if (target && !mountTargets.has(target)) {
      mountTargets.add(target);
      cmd += ` \\\n  -v ${shellQuote(bind)}`;
    }
  }

  // 网络模式：docker run 只保留主网络，附加网络在容器创建后 connect
  const networkPlan = getDockerNetworkPlan(hostConfig, networkSettings);
  for (const networkArg of buildDockerRunNetworkArgs(networkPlan)) {
    cmd += ` \\\n  ${networkArg}`;
  }

  // 重启策略
  const restartPolicy = hostConfig.RestartPolicy || {};
  if (restartPolicy.Name && restartPolicy.Name !== "no") {
    let rp = restartPolicy.Name;
    if (
      restartPolicy.Name === "on-failure" &&
      restartPolicy.MaximumRetryCount > 0
    ) {
      rp += `:${restartPolicy.MaximumRetryCount}`;
    }
    cmd += ` \\\n  --restart ${shellQuote(rp)}`;
  }

  // 资源限制
  if (hostConfig.Memory && hostConfig.Memory > 0) {
    cmd += ` --memory ${shellQuote(hostConfig.Memory)}`;
  }
  if (hostConfig.NanoCpus && hostConfig.NanoCpus > 0) {
    cmd += ` --cpus ${shellQuote((hostConfig.NanoCpus / 1e9).toFixed(2))}`;
  }
  if (hostConfig.CpusetCpus) cmd += ` --cpuset-cpus ${shellQuote(hostConfig.CpusetCpus)}`;
  if (hostConfig.CpusetMems) cmd += ` --cpuset-mems ${shellQuote(hostConfig.CpusetMems)}`;
  if (hostConfig.ShmSize && hostConfig.ShmSize > 67108864) {
    cmd += ` --shm-size ${shellQuote(hostConfig.ShmSize)}`;
  }

  // 设备映射
  const devices = hostConfig.Devices || [];
  for (const device of devices) {
    if (device.PathOnHost && device.PathInContainer) {
      let d = `--device ${device.PathOnHost}:${device.PathInContainer}`;
      if (device.CgroupPermissions) d += `:${device.CgroupPermissions}`;
      cmd += ` \\\n  ${shellQuote(d)}`;
    }
  }

  // 特权模式
  if (hostConfig.Privileged) cmd += " --privileged";

  // 安全选项
  if (hostConfig.SecurityOpt && hostConfig.SecurityOpt.length > 0) {
    for (const opt of hostConfig.SecurityOpt) {
      cmd += ` --security-opt ${shellQuote(opt)}`;
    }
  }

  // 能力
  if (hostConfig.CapAdd && hostConfig.CapAdd.length > 0) {
    for (const cap of hostConfig.CapAdd) cmd += ` --cap-add ${shellQuote(cap)}`;
  }
  if (hostConfig.CapDrop && hostConfig.CapDrop.length > 0) {
    for (const cap of hostConfig.CapDrop) cmd += ` --cap-drop ${shellQuote(cap)}`;
  }

  // DNS
  if (hostConfig.Dns && hostConfig.Dns.length > 0) {
    for (const dns of hostConfig.Dns) cmd += ` --dns ${shellQuote(dns)}`;
  }
  if (hostConfig.DnsSearch && hostConfig.DnsSearch.length > 0) {
    for (const ds of hostConfig.DnsSearch) cmd += ` --dns-search ${shellQuote(ds)}`;
  }

  // 额外主机
  if (hostConfig.ExtraHosts && hostConfig.ExtraHosts.length > 0) {
    for (const h of hostConfig.ExtraHosts) cmd += ` \\\n  --add-host ${shellQuote(h)}`;
  }

  // PID / IPC 模式
  if (hostConfig.PidMode) cmd += ` --pid ${shellQuote(hostConfig.PidMode)}`;
  if (
    hostConfig.IpcMode &&
    hostConfig.IpcMode !== "private" &&
    hostConfig.IpcMode !== "shareable"
  ) {
    cmd += ` --ipc ${shellQuote(hostConfig.IpcMode)}`;
  }

  // 只读根文件系统
  if (hostConfig.ReadonlyRootfs) cmd += " --read-only";

  // tmpfs
  if (hostConfig.Tmpfs) {
    for (const [p, opts] of Object.entries(hostConfig.Tmpfs)) {
      cmd += ` --tmpfs ${shellQuote(opts ? `${p}:${opts}` : p)}`;
    }
  }

  // sysctl
  if (hostConfig.Sysctls) {
    for (const [k, v] of Object.entries(hostConfig.Sysctls)) {
      cmd += ` --sysctl ${shellQuote(`${k}=${v}`)}`;
    }
  }

  // 运行时
  if (hostConfig.Runtime && hostConfig.Runtime !== "runc") {
    cmd += ` --runtime ${shellQuote(hostConfig.Runtime)}`;
  }

  // 日志驱动
  if (
    hostConfig.LogConfig &&
    hostConfig.LogConfig.Type &&
    hostConfig.LogConfig.Type !== "json-file"
  ) {
    cmd += ` --log-driver ${shellQuote(hostConfig.LogConfig.Type)}`;
    if (hostConfig.LogConfig.Config) {
      for (const [k, v] of Object.entries(hostConfig.LogConfig.Config)) {
        cmd += ` --log-opt ${shellQuote(`${k}=${v}`)}`;
      }
    }
  }

  // 镜像和 CMD（容器启动命令）
  cmd += ` \\\n  ${buildDockerImageAndCommand(image, config)}`;

  const connectNetworkCommands = buildDockerNetworkConnectCommands(
    networkPlan,
    containerName,
  );
  if (connectNetworkCommands.length > 0) {
    cmd += `\n\n${connectNetworkCommands.join("\n")}`;
  }

  return cmd;
}

/**
 * 从 inspect JSON 数据生成输出文件（inspect JSON + docker run 脚本）
 * @param {Array|Object} inspectData - docker inspect 输出的 JSON
 * @param {string} containerName - 容器名称
 * @param {string} outputDir - 输出目录
 * @param {string} [source] - 来源描述（用于注释）
 */
function writeInspectOutput(inspectData, containerName, outputDir, source) {
  // 确保输出目录存在
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);

  // 保存 inspect JSON 到本地文件
  const inspectFile = path.join(
    outputDir,
    `${containerName}_inspect_${timestamp}.json`,
  );
  fs.writeFileSync(inspectFile, JSON.stringify(inspectData, null, 2), "utf8");
  logInfo(`inspect 信息已保存到: ${inspectFile}`);

  // 生成 docker run 命令
  const container = Array.isArray(inspectData) ? inspectData[0] : inspectData;
  const dockerRunCmd = generateDockerRunCommand(container);

  // 保存 docker run 命令到文件
  const cmdFile = path.join(
    outputDir,
    `${containerName}_docker_run_${timestamp}.sh`,
  );
  const cmdContent = [
    "#!/bin/bash",
    `# Docker 容器重建命令 - 从 ${containerName} 的 inspect 信息生成`,
    `# 生成时间: ${new Date().toLocaleString("zh-CN")}`,
    source ? `# 来源: ${source}` : "",
    "",
    `# 停止并删除旧容器（如需要）`,
    `# docker stop ${containerName} && docker rm ${containerName}`,
    "",
    dockerRunCmd,
    "",
  ]
    .filter(Boolean)
    .join("\n");
  fs.writeFileSync(cmdFile, cmdContent, "utf8");
  logInfo(`docker run 命令已保存到: ${cmdFile}`);

  // 同时输出到控制台
  console.log("\n========== Docker Run 命令 ==========");
  console.log(dockerRunCmd);
  console.log("======================================\n");
}

/**
 * 打印 inspect 子命令帮助
 */
function printInspectUsage() {
  console.log("用法:");
  console.log(
    "  远程模式: node scripts/deploy_image.js inspect <containerName> [--output <dir>]",
  );
  console.log(
    "  本地文件: node scripts/deploy_image.js inspect --file <inspect.json> [--output <dir>] [--name <containerName>]",
  );
  console.log("");
  console.log("参数说明:");
  console.log("  <containerName>    远程模式下要 inspect 的容器名称");
  console.log(
    "  --file <path>      从本地 docker inspect JSON 文件读取，跳过 SSH 连接",
  );
  console.log("  --output <dir>     指定输出目录，默认当前目录");
  console.log(
    "  --name <name>      本地文件模式下手动指定容器名，默认从 JSON 的 Name 字段读取",
  );
  console.log("  --help             显示本帮助");
  console.log("");
  console.log("远程模式需要的环境变量:");
  console.log("  SERVER_ADDRESS, USERNAME, PORT, PRIVATE_KEY");
  console.log("  这些变量支持多值，但 inspect 只读取第 1 组");
  console.log("");
  console.log("生成文件:");
  console.log("  <containerName>_inspect_<timestamp>.json");
  console.log("  <containerName>_docker_run_<timestamp>.sh");
  console.log("");
  console.log("示例:");
  console.log("  node scripts/deploy_image.js inspect synapse-api");
  console.log(
    "  node scripts/deploy_image.js inspect synapse-api --output ./inspect-output",
  );
  console.log(
    "  node scripts/deploy_image.js inspect --file ./nginx_inspect.json",
  );
  console.log(
    "  node scripts/deploy_image.js inspect --file ./nginx_inspect.json --name nginx --output ./inspect-output",
  );
}

/**
 * inspect 子命令：支持从远程服务器获取或从本地文件读取 docker inspect 信息，生成 docker run 命令
 * 用法:
 *   远程模式: node scripts/deploy_image.js inspect <containerName> [--output <dir>]
 *   本地文件: node scripts/deploy_image.js inspect --file <path> [--output <dir>] [--name <containerName>]
 * 生成物:
 *   1. inspect JSON 备份
 *   2. 可直接修改后复用的 docker run shell 脚本
 */
async function inspectCommand() {
  const args = process.argv.slice(3);
  if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
    printInspectUsage();
    process.exit(1);
  }

  let outputDir = ".";
  const outputIdx = args.indexOf("--output");
  if (outputIdx !== -1 && args[outputIdx + 1]) {
    outputDir = args[outputIdx + 1];
  }

  const fileIdx = args.indexOf("--file");

  // ===== 本地文件模式 =====
  if (fileIdx !== -1) {
    const filePath = args[fileIdx + 1];
    if (!filePath) {
      logError("--file 参数需要指定文件路径");
      process.exit(1);
    }

    if (!fs.existsSync(filePath)) {
      logError(`文件不存在: ${filePath}`);
      process.exit(1);
    }

    logInfo(`正在读取本地 inspect 文件: ${filePath}`);
    let inspectData;
    try {
      const raw = fs.readFileSync(filePath, "utf8");
      inspectData = JSON.parse(raw);
    } catch (e) {
      logError(`解析 JSON 文件失败: ${e.message}`);
      process.exit(1);
    }

    // 确定容器名称：优先 --name 参数，其次从 JSON 中提取
    const nameIdx = args.indexOf("--name");
    let containerName = "";
    if (nameIdx !== -1 && args[nameIdx + 1]) {
      containerName = args[nameIdx + 1];
    } else {
      const first = Array.isArray(inspectData) ? inspectData[0] : inspectData;
      containerName =
        first && first.Name
          ? first.Name.replace(/^\//, "")
          : path.basename(filePath, ".json");
    }

    writeInspectOutput(
      inspectData,
      containerName,
      outputDir,
      `本地文件 ${filePath}`,
    );
    return;
  }

  // ===== 远程 SSH 模式 =====
  initDeployDeps();
  const containerName = args[0];
  if (!containerName || containerName.startsWith("--")) {
    logError("请指定容器名称，或使用 --file 从本地文件读取");
    process.exit(1);
  }

  const serverAddress = (process.env.SERVER_ADDRESS || "").split(",")[0].trim();
  const username = (process.env.USERNAME || "").split(",")[0].trim();
  const port = parseInt((process.env.PORT || "22").split(",")[0].trim()) || 22;
  const privateKey = (process.env.PRIVATE_KEY || "").split(",")[0].trim();

  if (!serverAddress || !username || !privateKey) {
    logError("缺少 SERVER_ADDRESS / USERNAME / PRIVATE_KEY 环境变量");
    process.exit(1);
  }

  let ssh;
  try {
    logInfo(`正在连接 ${serverAddress}...`);
    ssh = await remoteLogin(serverAddress, username, port, privateKey);

    logInfo(`正在获取容器 ${containerName} 的 inspect 信息...`);
    const result = await execSSHCommand(ssh, `docker inspect ${shellQuote(containerName)}`);

    if (result.code !== 0 || !result.stdout.trim()) {
      logError(`docker inspect 失败: ${result.stderr || "容器不存在"}`);
      process.exit(1);
    }

    let inspectData;
    try {
      inspectData = JSON.parse(result.stdout.trim());
    } catch (e) {
      logError(`解析 inspect JSON 失败: ${e.message}`);
      process.exit(1);
    }

    writeInspectOutput(
      inspectData,
      containerName,
      outputDir,
      `远程服务器 ${serverAddress}`,
    );
  } catch (err) {
    logError(`inspect 命令执行失败: ${err.message}`);
    process.exit(1);
  } finally {
    if (ssh) {
      ssh.end();
      logInfo("SSH 连接已关闭");
    }
  }
}

// 导出函数供其他模块使用
module.exports = {
  InMemoryLogHandler,
  remoteLogin,
  execSSHCommand,
  pullDockerImage,
  backupContainerSettings,
  recreateContainer,
  cleanupUnusedImages,
  uploadLogFile,
  queryLogFile,
  writeDeployLog,
  generateDockerRunCommand,
  inspectCommand,
  main,
};

// 如果直接运行此脚本
if (require.main === module) {
  const subCommand = process.argv[2];

  if (subCommand === "inspect") {
    // 子命令: inspect - 获取容器信息并生成 docker run 命令
    // 本地文件模式无需加载远程依赖，inspectCommand 内部按需加载
    inspectCommand().catch((err) => {
      logError(`inspect 命令失败: ${err.message}`);
      process.exit(1);
    });
  } else {
    // 默认: 执行部署流程，加载全部依赖
    initDeployDeps();
    main().catch((err) => {
      logError(`脚本执行失败: ${err.message}`);
      process.exit(1);
    });
  }
}

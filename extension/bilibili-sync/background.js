/* global chrome */

/**
 * Synapse B 站登录态同步 —— 后台 Service Worker（Manifest V3）。
 *
 * 职责边界：
 *   · OAuth：chrome.identity.launchWebAuthFlow 走授权码 + PKCE（public client，无 secret）；
 *   · 注入：拉取密文解出来的 Cookie 列表 → 清空本机旧 B 站 Cookie → 逐条写入 → 刷新标签页；
 *   · 提取：读取本机 *.bilibili.com 全量 Cookie（含 HttpOnly）→ 上传给 Synapse 加密托管；
 *   · 看门狗：5 分钟心跳，401 / 设备已吊销立即清空本地 B 站 Cookie 与 Token。
 *
 * 配置（站点地址与 OAuth client_id）由 Synapse 在下载安装包时写进同目录的 config.js，
 * 不在这里硬编码 —— 换域名/换客户端只需重新下载安装包，不用改代码。
 */

importScripts("config.js");

const CONFIG = globalThis.SYNAPSE_EXTENSION_CONFIG || {};
const BASE_URL = String(CONFIG.baseUrl || "").replace(/\/+$/, "");
const CLIENT_ID = String(CONFIG.clientId || "");
const SCOPE = "openid profile bilibili-cookie-sync";
const API_PREFIX = "/api/bilibili-cookie-sync";
const HEARTBEAT_ALARM = "synapse-bilibili-heartbeat";
const STORAGE_KEYS = {
  token: "synapseToken",
  tokenExpiresAt: "synapseTokenExpiresAt",
  refreshToken: "synapseRefreshToken",
  deviceId: "synapseDeviceId",
  pkce: "synapsePendingPkce",
  profile: "synapseProfile",
};

const isConfigured = () => Boolean(BASE_URL && CLIENT_ID);

function requireConfigured() {
  if (!isConfigured()) {
    throw new Error("扩展未配置：请从 Synapse 重新下载安装包");
  }
}

async function readStorage(keys) {
  return chrome.storage.local.get(keys);
}

async function writeStorage(values) {
  await chrome.storage.local.set(values);
}

async function getDeviceId() {
  const stored = await readStorage([STORAGE_KEYS.deviceId]);
  if (stored[STORAGE_KEYS.deviceId]) return stored[STORAGE_KEYS.deviceId];
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const deviceId = `ext-${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
  await writeStorage({ [STORAGE_KEYS.deviceId]: deviceId });
  return deviceId;
}

function deviceLabel() {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : "浏览器";
  const platform = /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "Unknown OS";
  return `${platform} · ${browser}`.slice(0, 64);
}

function base64UrlEncode(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function createPkcePair() {
  const verifierBytes = crypto.getRandomValues(new Uint8Array(48));
  const verifier = base64UrlEncode(verifierBytes);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = base64UrlEncode(new Uint8Array(digest));
  return { verifier, challenge };
}

async function exchangeToken(body) {
  const response = await fetch(`${BASE_URL}/api/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, ...body }).toString(),
  });
  const json = await response.json().catch(() => null);
  if (!response.ok || !json || typeof json.access_token !== "string") {
    const message = json && (json.error_description || json.error) ? String(json.error_description || json.error) : `授权失败（${response.status}）`;
    throw new Error(message);
  }
  return json;
}

async function storeTokens(tokenResponse) {
  const expiresIn = Number(tokenResponse.expires_in) || 0;
  const values = {
    [STORAGE_KEYS.token]: tokenResponse.access_token,
    [STORAGE_KEYS.tokenExpiresAt]: expiresIn > 0 ? Date.now() + expiresIn * 1000 : 0,
    [STORAGE_KEYS.refreshToken]: typeof tokenResponse.refresh_token === "string" ? tokenResponse.refresh_token : "",
  };
  await writeStorage(values);
}

/** 取一个仍有效的 access token：过期前 60 秒用 refresh_token 续期。 */
async function ensureAccessToken() {
  requireConfigured();
  const stored = await readStorage([STORAGE_KEYS.token, STORAGE_KEYS.tokenExpiresAt, STORAGE_KEYS.refreshToken]);
  const token = stored[STORAGE_KEYS.token];
  const expiresAt = Number(stored[STORAGE_KEYS.tokenExpiresAt]) || 0;
  if (token && (!expiresAt || expiresAt - Date.now() > 60_000)) return token;
  const refreshToken = stored[STORAGE_KEYS.refreshToken];
  if (!refreshToken) return token || null;
  try {
    const refreshed = await exchangeToken({ grant_type: "refresh_token", refresh_token: refreshToken });
    await storeTokens(refreshed);
    return refreshed.access_token;
  } catch {
    await clearLocalAuth();
    return null;
  }
}

async function apiFetch(path, init = {}) {
  const token = await ensureAccessToken();
  if (!token) throw new Error("尚未通过 Synapse 账号授权");
  const deviceId = await getDeviceId();
  const response = await fetch(`${BASE_URL}${API_PREFIX}${path}`, {
    ...init,
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
      "x-device-id": deviceId,
      "x-device-label": deviceLabel(),
      ...(init.headers || {}),
    },
  });
  const json = await response.json().catch(() => null);
  if (response.status === 401) {
    // 设备被吊销 / Token 被撤销：按「阅后即焚」处理，本地不保留任何凭据与 Cookie。
    await wipeAll();
    throw new Error((json && json.error) || "设备已被移出同步，本机登录态已清除");
  }
  if (!response.ok || !json || json.success !== true) {
    throw new Error((json && json.error) || `请求失败（${response.status}）`);
  }
  return json.data;
}

/* ---------------- OAuth ---------------- */

async function startAuthorization() {
  requireConfigured();
  const redirectUri = chrome.identity.getRedirectURL();
  const { verifier, challenge } = await createPkcePair();
  const state = base64UrlEncode(crypto.getRandomValues(new Uint8Array(16)));
  await writeStorage({ [STORAGE_KEYS.pkce]: { verifier, state, redirectUri } });

  // 交互授权页是前端 SPA 路由 /oauth/authorize；/api/oauth/authorize 只有 POST（批准）与
  // GET /preview，浏览器直接 GET 会 404，chrome.identity 表现为「Authorization page could not be loaded」。
  const authorizeUrl = new URL(`${BASE_URL}/oauth/authorize`);
  authorizeUrl.searchParams.set("response_type", "code");
  authorizeUrl.searchParams.set("client_id", CLIENT_ID);
  authorizeUrl.searchParams.set("redirect_uri", redirectUri);
  authorizeUrl.searchParams.set("scope", SCOPE);
  authorizeUrl.searchParams.set("state", state);
  authorizeUrl.searchParams.set("code_challenge", challenge);
  authorizeUrl.searchParams.set("code_challenge_method", "S256");

  const callbackUrl = await chrome.identity.launchWebAuthFlow({
    url: authorizeUrl.toString(),
    interactive: true,
  });
  if (!callbackUrl) throw new Error("授权已取消");
  const params = new URL(callbackUrl).searchParams;
  const error = params.get("error");
  if (error) throw new Error(params.get("error_description") || error);
  const code = params.get("code");
  if (!code) throw new Error("授权回调缺少 code");
  if (params.get("state") !== state) throw new Error("授权状态校验失败，请重试");

  const tokenResponse = await exchangeToken({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
  });
  await storeTokens(tokenResponse);
  await chrome.storage.local.remove(STORAGE_KEYS.pkce);
  const token = tokenResponse.access_token;

  // 拿 userinfo 显示「已绑定哪个 Synapse 账号」；失败不影响授权本身。
  try {
    const info = await fetch(`${BASE_URL}/api/oauth/userinfo`, { headers: { Authorization: `Bearer ${token}` } });
    if (info.ok) {
      const profile = await info.json();
      await writeStorage({ [STORAGE_KEYS.profile]: { username: String(profile.preferred_username || profile.username || "已授权") } });
    }
  } catch {
    /* 展示层信息，可缺省 */
  }

  await chrome.alarms.create(HEARTBEAT_ALARM, { periodInMinutes: 5 });
  return getStatus();
}

/* ---------------- Cookie 读写 ---------------- */

function cookieSetUrl(cookie) {
  const host = String(cookie.domain || "bilibili.com").replace(/^\./, "");
  return `https://${host}${cookie.path || "/"}`;
}

/** 后端下发的字段 → chrome.cookies.set 参数：只保留浏览器认识的键。 */
function toChromeCookie(cookie) {
  const sameSite = cookie.sameSite === "no_restriction" ? "no_restriction" : cookie.sameSite === "strict" ? "strict" : "lax";
  const details = {
    url: cookieSetUrl(cookie),
    name: cookie.name,
    value: cookie.value,
    path: cookie.path || "/",
    secure: cookie.secure === true || sameSite === "no_restriction",
    httpOnly: cookie.httpOnly === true,
    sameSite,
  };
  if (typeof cookie.expirationDate === "number" && cookie.expirationDate > 0) {
    details.expirationDate = cookie.expirationDate;
  }
  return details;
}

async function removeAllBilibiliCookies() {
  const cookies = await chrome.cookies.getAll({ domain: "bilibili.com" });
  await Promise.all(
    cookies.map((cookie) =>
      chrome.cookies.remove({ url: cookieSetUrl(cookie), name: cookie.name }).catch(() => undefined),
    ),
  );
  return cookies.length;
}

async function reloadBilibiliTabs() {
  const tabs = await chrome.tabs.query({ url: ["*://*.bilibili.com/*"] });
  await Promise.all(tabs.map((tab) => (tab.id ? chrome.tabs.reload(tab.id).catch(() => undefined) : undefined)));
  return tabs.length;
}

/** 主设备：把本机 Cookie 全量交给 Synapse 托管。 */
async function pushLocalLoginState() {
  const cookies = await chrome.cookies.getAll({ domain: "bilibili.com" });
  const payload = cookies
    .filter((cookie) => !cookie.session || typeof cookie.expirationDate === "number")
    .map((cookie) => ({
      name: cookie.name,
      value: cookie.value,
      domain: cookie.domain,
      path: cookie.path,
      secure: cookie.secure,
      httpOnly: cookie.httpOnly,
      sameSite: cookie.sameSite,
      expirationDate: cookie.expirationDate,
      hostOnly: cookie.hostOnly,
    }));
  if (!payload.some((cookie) => cookie.name === "SESSDATA")) {
    throw new Error("本机没有 B 站登录态，请先登录 bilibili.com");
  }
  return apiFetch("/upload", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cookies: payload }),
  });
}

/** 异地设备：拉取云端登录态并覆盖本机 Cookie。 */
async function injectCloudLoginState() {
  const data = await apiFetch("/fetch");
  if (!data || !Array.isArray(data.cookies) || data.cookies.length === 0) {
    throw new Error("云端还没有可同步的登录态");
  }
  await removeAllBilibiliCookies();
  let written = 0;
  for (const cookie of data.cookies) {
    try {
      await chrome.cookies.set(toChromeCookie(cookie));
      written += 1;
    } catch {
      // 个别 Cookie 浏览器可能拒绝（例如同名不同 path 冲突）；继续写其余条，最后按条数汇报。
    }
  }
  const reloaded = await reloadBilibiliTabs();
  return { written, total: data.cookies.length, reloaded, fetchedAt: data.fetchedAt };
}

/* ---------------- 清理与看门狗 ---------------- */

async function clearLocalAuth() {
  await chrome.storage.local.remove([
    STORAGE_KEYS.token,
    STORAGE_KEYS.tokenExpiresAt,
    STORAGE_KEYS.refreshToken,
    STORAGE_KEYS.pkce,
    STORAGE_KEYS.profile,
  ]);
}

/** 「退出并清理本地痕迹」：Token、缓存与浏览器内 B 站 Cookie 一起清掉。 */
async function wipeAll() {
  await clearLocalAuth();
  await chrome.alarms.clear(HEARTBEAT_ALARM);
  await removeAllBilibiliCookies();
}

async function heartbeat() {
  const stored = await readStorage([STORAGE_KEYS.token, STORAGE_KEYS.refreshToken]);
  if (!stored[STORAGE_KEYS.token] && !stored[STORAGE_KEYS.refreshToken]) return;
  try {
    await apiFetch("/heartbeat", { method: "POST" });
  } catch {
    // apiFetch 在 401 时已经执行 wipeAll；网络故障保持现状，下一轮再试。
  }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === HEARTBEAT_ALARM) void heartbeat();
});

chrome.runtime.onInstalled.addListener(() => {
  void chrome.alarms.create(HEARTBEAT_ALARM, { periodInMinutes: 5 });
  void heartbeat();
});

chrome.runtime.onStartup.addListener(() => {
  void chrome.alarms.create(HEARTBEAT_ALARM, { periodInMinutes: 5 });
  void heartbeat();
});

/* ---------------- 与 popup 通信 ---------------- */

async function getStatus() {
  const stored = await readStorage([
    STORAGE_KEYS.token,
    STORAGE_KEYS.refreshToken,
    STORAGE_KEYS.profile,
    STORAGE_KEYS.deviceId,
  ]);
  const authorized = Boolean(stored[STORAGE_KEYS.token] || stored[STORAGE_KEYS.refreshToken]);
  return {
    configured: isConfigured(),
    authorized,
    username: authorized ? String((stored[STORAGE_KEYS.profile] || {}).username || "已授权") : "",
    deviceId: stored[STORAGE_KEYS.deviceId] || "",
    deviceLabel: deviceLabel(),
    baseUrl: BASE_URL,
  };
}

const HANDLERS = {
  status: getStatus,
  auth: startAuthorization,
  push: pushLocalLoginState,
  inject: injectCloudLoginState,
  logout: async () => {
    await wipeAll();
    return getStatus();
  },
};

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const handler = HANDLERS[message && message.type];
  if (!handler) {
    sendResponse({ ok: false, error: "未知操作" });
    return false;
  }
  Promise.resolve()
    .then(handler)
    .then((data) => sendResponse({ ok: true, data }))
    .catch((error) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }));
  return true; // 异步响应
});

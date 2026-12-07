/* global chrome */

/**
 * Popup 只是调度层：所有 OAuth、Cookie 读写与清理都在 background Service Worker 里完成。
 * 这样关掉 popup 也不影响「注入后刷新页面」「心跳看门狗」这些后台动作。
 */

const els = {
  deviceLabel: document.getElementById("device-label"),
  account: document.getElementById("account"),
  unauthorized: document.getElementById("unauthorized"),
  authorized: document.getElementById("authorized"),
  auth: document.getElementById("auth-button"),
  inject: document.getElementById("inject-button"),
  push: document.getElementById("push-button"),
  logout: document.getElementById("logout-button"),
  status: document.getElementById("status"),
  configWarning: document.getElementById("config-warning"),
};

function setStatus(text, tone = "info") {
  els.status.textContent = text;
  els.status.dataset.tone = tone;
}

function send(type) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type }, (response) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
        return;
      }
      resolve(response || { ok: false, error: "后台无响应" });
    });
  });
}

function render(state) {
  els.deviceLabel.textContent = state.deviceLabel || "当前设备";
  els.account.textContent = state.authorized ? state.username || "已授权" : "未授权";
  els.unauthorized.classList.toggle("hidden", state.authorized);
  els.authorized.classList.toggle("hidden", !state.authorized);
  if (!state.configured) {
    els.configWarning.classList.remove("hidden");
    els.configWarning.textContent = "扩展未配置：请从 Synapse 重新下载安装包。";
    els.auth.disabled = true;
  }
}

async function refresh() {
  const response = await send("status");
  if (!response.ok) {
    setStatus(response.error, "error");
    return;
  }
  render(response.data);
}

async function run(button, type, pendingText, successText) {
  const original = button.textContent;
  button.disabled = true;
  button.textContent = pendingText;
  setStatus(pendingText);
  try {
    const response = await send(type);
    if (!response.ok) {
      setStatus(response.error, "error");
      return;
    }
    if (type === "push") {
      const summary = response.data || {};
      setStatus(successText || `已同步 ${summary.cookieCount || ""} 条 Cookie（${summary.biliUidMasked || "已脱敏"}）。`, "success");
    } else if (type === "inject") {
      const result = response.data || {};
      setStatus(`已写入 ${result.written}/${result.total} 条 Cookie，刷新 ${result.reloaded} 个 B 站页面。`, "success");
    } else if (type === "logout") {
      setStatus("已退出，并已清除本机 B 站 Cookie。", "success");
      render(response.data);
      return;
    } else {
      setStatus("授权完成。", "success");
      render(response.data);
      return;
    }
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
}

els.auth?.addEventListener("click", () => void run(els.auth, "auth", "正在打开授权页…"));
els.inject?.addEventListener("click", () => void run(els.inject, "inject", "正在注入…"));
els.push?.addEventListener("click", () => void run(els.push, "push", "正在上传…"));
els.logout?.addEventListener("click", () => void run(els.logout, "logout", "正在清理…"));

void refresh();

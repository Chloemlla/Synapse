import "../lang/index.js"; // 自动生成的语言配置，需置于入口第一行
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { VercelAnalytics } from "./components/shared/VercelAnalytics";
import "./index.css";
// 副作用导入：构造 integrityChecker 单例（DOM/网络完整性监控），
// 其 fetch 补丁已收敛为仅在严格模式下 clone（G9-07）。
import "./utils/integrityCheck";
import "./utils/ipVerification";
// 客户端遥测：在任何渲染/请求之前挂上控制台与全局错误钩子，
// 首访验证页报错时才有东西可复盘。采集边界见 utils/clientTelemetry.ts。
import { installClientTelemetry } from "./utils/clientTelemetry";

export { runDangerousExtensionCheck } from "./utils/dangerousExtensionCheck";

installClientTelemetry();

/**
 * 部署换版自愈（2026-10-02 生产实测）：新镜像里只有新哈希的资源，而浏览器里还开着旧标签页时，
 * 懒加载 chunk / 样式会请求到已不存在的旧哈希 → 404（`{"error":"Not Found"}`），
 * 表现为白屏或「Refused to apply style … MIME type ('application/json')」——因为 404 的响应体是 JSON。
 *
 * vite 在动态 import 失败时会派发 `vite:preloadError`，这里只做一件事：整页重载一次，
 * 让浏览器重新取 no-cache 的 index.html（引用的哈希必然存在）。
 * 用 sessionStorage 做 10 分钟窗口：服务端真挂了的时候不能让用户卡在刷新死循环里。
 */
const PRELOAD_RELOAD_KEY = "synapse:preload-reload-at";
const PRELOAD_RELOAD_WINDOW_MS = 10 * 60 * 1000;

window.addEventListener("vite:preloadError", (event) => {
  // 拦住 vite 默认的 unhandled rejection，自己接管恢复动作。
  event.preventDefault();

  let allowed = true;
  try {
    const last = Number(window.sessionStorage.getItem(PRELOAD_RELOAD_KEY) || 0);
    allowed = !Number.isFinite(last) || Date.now() - last > PRELOAD_RELOAD_WINDOW_MS;
    if (allowed) window.sessionStorage.setItem(PRELOAD_RELOAD_KEY, String(Date.now()));
  } catch {
    // 隐私模式下 sessionStorage 不可用：无法做窗口守卫，宁可一次性重载也不让用户停在旧页面。
  }

  if (allowed) {
    window.location.reload();
  }
});

// 挂在 <App/> 之外：App 内部有多个提前 return 的分支（加载态 / 分享页 / 404），
// 放这里才能保证每个页面都计数；inject() 自带重复脚本检测，StrictMode 双跑也不会注入两份。
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <VercelAnalytics />
    <App />
  </React.StrictMode>
);

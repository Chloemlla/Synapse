import type { TamperEvent } from "./types";

/**
 * RC-34：警告浮层里的**插值**一律转义。
 *
 * 为什么需要：这些 innerHTML 模板里掺了 `element.id` / `event.elementId` / `event.eventType`；
 * 它们理论上来自身份不明的 DOM（篡改检测本身就是在“页面已被改动”的假设下工作），
 * 直接拼进 innerHTML 等于把“检测到篡改”变成“用篡改内容执行一次 HTML 注入”。
 * 纯静态文案的模板不需要过它，但只要掺了变量就一律过。
 */
export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function appendWarningStyle(cssText: string): void {
  const style = document.createElement("style");
  style.textContent = cssText;
  document.head.appendChild(style);
}

/**
 * 网络 / 代理篡改的统一顶部警告条（原 showProxyTamperWarning 与 showNetworkTamperWarning 完全重复）。
 */
export function showNetworkTamperBanner(): void {
  const warning = document.createElement("div");
  warning.style.cssText = `
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    background: linear-gradient(45deg, #ff0000, #ff6600);
    color: white;
    padding: 15px;
    text-align: center;
    z-index: 10001;
    font-weight: bold;
    box-shadow: 0 2px 10px rgba(0,0,0,0.3);
    animation: networkWarning 2s infinite;
  `;
  warning.innerHTML = `
    <div style="font-size: 1.2em; margin-bottom: 5px;">网络篡改检测</div>
    <div style="font-size: 0.9em;">检测到通过代理服务器的内容篡改！系统已启动紧急恢复模式。</div>
  `;
  document.body.prepend(warning);

  appendWarningStyle(`
    @keyframes networkWarning {
      0%, 100% { background: linear-gradient(45deg, #ff0000, #ff6600); }
      50% { background: linear-gradient(45deg, #ff6600, #ff0000); }
    }
  `);

  setTimeout(() => {
    warning.remove();
  }, 5000);
}

export function showSeriousTamperWarningOverlay(): void {
  const warning = document.createElement("div");
  warning.style.cssText = `
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    background: #ff0000;
    color: white;
    padding: 20px;
    border-radius: 10px;
    text-align: center;
    z-index: 10000;
    box-shadow: 0 0 20px rgba(0,0,0,0.5);
    animation: pulse 2s infinite;
  `;
  warning.innerHTML = `
    <h2 style="margin:0 0 10px">严重警告</h2>
    <p style="margin:0">检测到持续篡改行为！<br>系统已启动防御机制。</p>
  `;
  document.body.appendChild(warning);

  appendWarningStyle(`
    @keyframes pulse {
      0% { transform: translate(-50%, -50%) scale(1); }
      50% { transform: translate(-50%, -50%) scale(1.1); }
      100% { transform: translate(-50%, -50%) scale(1); }
    }
  `);
}

export function showTamperWarningBanner(event: TamperEvent, maxAttempts: number): void {
  const warning = document.createElement("div");
  let countdown = 10;
  warning.style.cssText = `
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    background: #ff4444;
    color: white;
    padding: 10px;
    text-align: center;
    z-index: 9999;
    font-weight: bold;
    animation: slideDown 0.5s ease-out;
  `;
  warning.innerHTML = `
    <div>警告：检测到页面内容被篡改！</div>
    <div style="font-size: 0.8em; margin-top: 5px;">
      ${event.eventType ? `类型: ${escapeHtml(event.eventType)}` : ""} ${event.elementId ? `| 元素: ${escapeHtml(event.elementId)}` : ""} | 
      时间: ${new Date(event.timestamp).toLocaleTimeString()} | 
      尝试次数: ${event.attempts || 0}/${maxAttempts}
    </div>
    <div id="tamper-countdown" style="margin-top: 5px; font-size: 1em;">
      页面将在 <span id="tamper-seconds">${countdown}</span> 秒后自动关闭并显示水印
    </div>
  `;
  document.body.prepend(warning);

  const interval = setInterval(() => {
    countdown--;
    const secSpan = warning.querySelector("#tamper-seconds");
    if (secSpan) secSpan.textContent = countdown.toString();
    if (countdown <= 0) {
      clearInterval(interval);
      warning.remove();
      window.dispatchEvent(new Event("show-Synapse-watermark"));
      window.close();
    }
  }, 1000);
}

export function showCriticalBrandWarningOverlay(elementId: string): void {
  const warning = document.createElement("div");
  warning.style.cssText = `
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    background: rgba(255, 0, 0, 0.95);
    color: white;
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    z-index: 99999;
    font-family: Arial, sans-serif;
    text-align: center;
    animation: criticalPulse 1s infinite;
  `;

  warning.innerHTML = `
    <div style="font-size: 3em; margin-bottom: 20px;"></div>
    <h1 style="font-size: 2em; margin-bottom: 10px;">严重安全警告</h1>
    <p style="font-size: 1.2em; margin-bottom: 20px;">检测到品牌标识被恶意篡改！</p>
    <p style="font-size: 1em; opacity: 0.9;">元素ID: ${escapeHtml(elementId)}</p>
    <p style="font-size: 1em; opacity: 0.9;">系统已自动恢复并记录此事件</p>
    <div style="margin-top: 30px; font-size: 0.9em;">
      页面将在 <span id="brand-countdown">10</span> 秒后自动关闭
    </div>
  `;

  appendWarningStyle(`
    @keyframes criticalPulse {
      0%, 100% { background: rgba(255, 0, 0, 0.95); }
      50% { background: rgba(255, 100, 100, 0.95); }
    }
  `);

  document.body.appendChild(warning);

  let countdown = 10;
  const interval = setInterval(() => {
    countdown--;
    const countdownElement = warning.querySelector("#brand-countdown");
    if (countdownElement) {
      countdownElement.textContent = countdown.toString();
    }

    if (countdown <= 0) {
      clearInterval(interval);
      window.close();
    }
  }, 1000);
}

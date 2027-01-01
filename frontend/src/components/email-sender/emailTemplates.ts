export interface EmailForm {
  from: string;
  to: string[];
  subject: string;
  html: string;
  text: string;
}

export interface ServiceStatus {
  available: boolean;
  error?: string;
}

export interface OutemailSettingItem {
  domain: string;
  code: string;
  updatedAt?: string;
}

export type EmailMode = "html" | "simple" | "markdown";
export type AdminTab =
  | "overview"
  | "internal"
  | "governance"
  | "risk"
  | "templates";

export const DEFAULT_HTML = "<h1>Hello World</h1><p>这是一封测试邮件。</p>";

export const htmlTemplates = [
  {
    name: "验证邮件",
    category: "账号通知",
    code: `<div style="max-width:560px;margin:0 auto;padding:24px;background:#f8fafc;font-family:'Segoe UI',Tahoma,sans-serif;color:#1f2937;">
  <div style="background:linear-gradient(135deg,#0f766e,#14b8a6);padding:24px;border-radius:20px 20px 0 0;color:#fff;">
    <div style="font-size:24px;font-weight:700;">Synapse</div>
    <div style="font-size:13px;opacity:.9;margin-top:6px;">账户安全验证通知</div>
  </div>
  <div style="background:#fff;padding:28px;border:1px solid #dbeafe;border-top:none;border-radius:0 0 20px 20px;">
    <h2 style="margin:0 0 14px;font-size:22px;">您的验证码</h2>
    <div style="font-size:30px;font-weight:800;letter-spacing:8px;background:#ecfeff;color:#0f766e;padding:18px;border-radius:16px;text-align:center;">123456</div>
    <p style="margin:18px 0 0;line-height:1.7;color:#475569;">验证码有效期 10 分钟，请在同一设备与网络环境中完成操作。如果不是您本人请求，请忽略本邮件。</p>
  </div>
</div>`,
  },
  {
    name: "欢迎邮件",
    category: "运营触达",
    code: `<div style="max-width:620px;margin:0 auto;background:#fff5f5;border:1px solid #fecaca;border-radius:24px;overflow:hidden;font-family:'Segoe UI',Tahoma,sans-serif;">
  <div style="background:linear-gradient(135deg,#b91c1c,#ef4444);padding:28px;color:#fff;">
    <div style="font-size:26px;font-weight:800;">欢迎加入 Synapse</div>
    <div style="margin-top:8px;font-size:14px;opacity:.92;">文本转语音、管理面板与自动化能力一体化平台</div>
  </div>
  <div style="padding:28px;color:#334155;background:#fff;">
    <p style="line-height:1.8;margin-top:0;">很高兴你开始使用 Synapse。下面是建议的首日操作：</p>
    <ol style="padding-left:18px;line-height:1.8;">
      <li>完成邮箱验证与安全设置</li>
      <li>创建第一个项目并测试语音参数</li>
      <li>阅读 API 文档并生成首个集成 Token</li>
    </ol>
    <a href="https://chloemlla.com" style="display:inline-block;margin-top:16px;padding:12px 18px;background:#111827;color:#fff;border-radius:999px;text-decoration:none;font-weight:700;">进入控制台</a>
  </div>
</div>`,
  },
  {
    name: "安全告警",
    category: "账号通知",
    code: `<div style="max-width:580px;margin:0 auto;background:#fff;border:1px solid #fde68a;border-radius:18px;font-family:'Segoe UI',Tahoma,sans-serif;overflow:hidden;">
  <div style="background:#f59e0b;color:#fff;padding:20px 24px;font-size:20px;font-weight:800;">安全提醒</div>
  <div style="padding:24px;color:#374151;">
    <p style="margin-top:0;line-height:1.8;">检测到您的账户发生了新的敏感操作，请尽快核实：</p>
    <ul style="padding-left:18px;line-height:1.8;">
      <li>登录 IP 发生变化</li>
      <li>设备指纹不同于上次记录</li>
      <li>建议立即检查密码与 MFA 设置</li>
    </ul>
    <p style="margin-bottom:0;color:#6b7280;">如果不是您本人操作，请立刻重置密码并联系管理员。</p>
  </div>
</div>`,
  },
  {
    name: "运营公告",
    category: "营销通知",
    code: `<div style="max-width:680px;margin:0 auto;background:#f0f9ff;border:1px solid #bae6fd;border-radius:24px;font-family:'Segoe UI',Tahoma,sans-serif;overflow:hidden;">
  <div style="padding:24px;background:linear-gradient(135deg,#0369a1,#38bdf8);color:#fff;">
    <div style="font-size:24px;font-weight:800;">产品更新简报</div>
    <div style="margin-top:6px;opacity:.92;">本周版本更新、功能公告与重点修复</div>
  </div>
  <div style="padding:28px;background:#fff;color:#334155;">
    <h3 style="margin-top:0;">亮点更新</h3>
    <ul style="padding-left:18px;line-height:1.8;">
      <li>新增公开外发域名治理与验证码设置</li>
      <li>发信内核收敛为统一传输层</li>
      <li>管理员邮件台支持模板、预览与风控联查</li>
    </ul>
  </div>
</div>`,
  },
];

export function formatDateTime(value?: string) {
  if (!value) return "未提供";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN");
}

export function buildDefaultFrom(domain?: string) {
  return `noreply@${domain || "chloemlla.com"}`;
}

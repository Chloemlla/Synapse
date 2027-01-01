import { allowedOrigins, isOriginAllowed } from "../middleware/corsMiddleware";
import { extensionOriginFromPublicKey } from "../services/bilibili/bilibiliExtensionBundle";
import { RuntimeConfigService } from "../services/runtimeConfig/runtimeConfigService";

describe("corsMiddleware origin allowlist", () => {
  it("allows the apex and the frontends served from its subdomains", () => {
    expect(isOriginAllowed("https://chloemlla.com")).toBe(true);
    // Vercel 副本的前端构建把 API base 定到 apex，属跨源调用，必须显式放行。
    expect(isOriginAllowed("https://synapse.chloemlla.com")).toBe(true);
  });

  it("rejects the retired tts.chloemlla.com origin", () => {
    // 该域已 NXDOMAIN、不再是任何前端的来源，保留在白名单里只会留一个假的信任位。
    expect(isOriginAllowed("https://tts.chloemlla.com")).toBe(false);
  });

  it("allows requests without an Origin header (curl / server-to-server)", () => {
    expect(isOriginAllowed(undefined)).toBe(true);
    expect(isOriginAllowed("")).toBe(true);
  });

  it("rejects look-alike origins that only resemble an allowlisted host", () => {
    expect(isOriginAllowed("https://synapse.chloemlla.com.evil.example")).toBe(false);
    expect(isOriginAllowed("https://synapse-chloemlla.com")).toBe(false);
    expect(isOriginAllowed("http://synapse.chloemlla.com")).toBe(false);
    expect(isOriginAllowed("https://evil.example")).toBe(false);
  });

  it("keeps every allowlist entry wildcard-free", () => {
    expect(allowedOrigins.every((origin) => !origin.includes("*"))).toBe(true);
  });

  // 浏览器扩展的 Service Worker 带的是 chrome-extension://<id>：不放行时「授权码换 token」
  // 这类 POST 直接 Not allowed by CORS（2026-12-08 实测）。只放行由本站公钥推导出的那一个 ID。
  describe("B 站登录态同步扩展的 origin", () => {
    const publicKey = Buffer.from("der-placeholder-for-extension-id").toString("base64").padEnd(120, "A");
    function mockExtensionConfig(key: string, clientId = "syn_client_example") {
      jest.spyOn(RuntimeConfigService, "getCachedConfig").mockReturnValue({
        ...RuntimeConfigService.getCachedConfig(),
        bilibiliExtension: { publicKey: key, clientId, baseUrl: "" },
      });
    }

    it("放行由已配置公钥推导出的扩展 origin", () => {
      mockExtensionConfig(publicKey);
      const origin = extensionOriginFromPublicKey(publicKey);
      expect(origin).toMatch(/^chrome-extension:\/\/[a-p]{32}$/);
      expect(isOriginAllowed(origin!)).toBe(true);
    });

    it("不放行其它扩展 ID（别人的扩展不能借这条混进来）", () => {
      mockExtensionConfig(publicKey);
      const other = extensionOriginFromPublicKey(Buffer.from("another-der").toString("base64").padEnd(120, "A"));
      expect(other).not.toBe(extensionOriginFromPublicKey(publicKey));
      expect(isOriginAllowed(other!)).toBe(false);
    });

    it("未配置 OAuth 客户端时不放行", () => {
      mockExtensionConfig(publicKey, "");
      expect(isOriginAllowed(extensionOriginFromPublicKey(publicKey)!)).toBe(false);
    });

    it("未配置公钥时任何 chrome-extension origin 都不放行", () => {
      mockExtensionConfig("");
      expect(isOriginAllowed("chrome-extension://abcdefghijklmnopabcdefghijklmnop")).toBe(false);
    });
  });
});

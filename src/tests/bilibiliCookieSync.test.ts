import crypto from "node:crypto";
import {
  BilibiliCookieSyncError,
  decryptCookiePayload,
  encryptCookiePayload,
  estimateExpiry,
  maskBilibiliUid,
  maskIp,
  parseCookiePayload,
  signFetchPayload,
  type BilibiliCookieEntry,
} from "../services/bilibili/bilibiliCookieSyncService";

/**
 * 跨设备 B 站登录态同步的纯函数契约。
 *
 * 这里不碰数据库，钉的是三件最容易悄悄坏掉的事：
 *  1. 加密/解密往返（换密钥标签、改 AAD、字段名漂移都会让线上「云端登录态不可用」）；
 *  2. 输入解析只收 bilibili.com 域、必须有 SESSDATA（否则注入面会扩到任意站点）；
 *  3. 脱敏与签名：脱敏是为了展示，签名是为了客户端能判断这份 Cookie 是否服务端签发。
 */

const COOKIE_LIST = [
  { name: "SESSDATA", value: "sess-value", domain: ".bilibili.com", path: "/" },
  { name: "bili_jct", value: "csrf-value", domain: ".bilibili.com", path: "/" },
  { name: "DedeUserID", value: "12345678", domain: ".bilibili.com", path: "/" },
];

describe("Bilibili 登录态 Cookie 同步", () => {
  beforeEach(() => {
    // 测试环境固定主密钥，保证加解密与非确定性字段（IV）之外的行为可复现。
    process.env.AES_KEY = "test-master-key-for-bilibili-cookie-sync";
  });

  it("接受扩展上传的对象数组，并抽取出 DedeUserID", () => {
    const parsed = parseCookiePayload(COOKIE_LIST);
    expect(parsed.cookies).toHaveLength(3);
    expect(parsed.bilibiliUid).toBe("12345678");
    expect(parsed.cookies.every((cookie) => cookie.domain === "bilibili.com")).toBe(true);
  });

  it("接受 { name: value } 映射与 Cookie 请求头两种网页端粘贴格式", () => {
    const fromMap = parseCookiePayload({ SESSDATA: "a", bili_jct: "b", DedeUserID: "42" });
    expect(fromMap.cookies.map((cookie) => cookie.name).sort()).toEqual(["DedeUserID", "SESSDATA", "bili_jct"]);
    expect(fromMap.bilibiliUid).toBe("42");

    const fromHeader = parseCookiePayload("SESSDATA=a; bili_jct=b; DedeUserID=42");
    expect(fromHeader.cookies).toHaveLength(3);
    expect(fromHeader.cookies.find((cookie) => cookie.name === "SESSDATA")?.value).toBe("a");
  });

  it("缺少 SESSDATA 或域不是 bilibili.com 一律拒绝", () => {
    expect(() => parseCookiePayload([{ name: "other", value: "x" }])).toThrow(BilibiliCookieSyncError);
    expect(() => parseCookiePayload([{ name: "SESSDATA", value: "x", domain: ".evil.com" }])).toThrow(/bilibili\.com/);
  });

  it("同名同域去重，避免浏览器里两条同名 Cookie 互相覆盖", () => {
    const parsed = parseCookiePayload([
      { name: "SESSDATA", value: "first", domain: ".bilibili.com", path: "/" },
      { name: "SESSDATA", value: "second", domain: ".bilibili.com", path: "/" },
    ]);
    expect(parsed.cookies).toHaveLength(1);
    expect(parsed.cookies[0].value).toBe("second");
  });

  it("加密后无法从密文读出明文，且解密能完整还原（含 httpOnly / sameSite / 过期时间）", () => {
    const enriched: BilibiliCookieEntry[] = [
      { name: "SESSDATA", value: "secret", domain: ".bilibili.com", path: "/", secure: true, httpOnly: true, sameSite: "no_restriction", expirationDate: 1_800_000_000 },
    ];
    const fields = encryptCookiePayload(enriched);
    expect(fields.cookieCiphertext).not.toContain("secret");
    const decrypted = decryptCookiePayload(fields);
    expect(decrypted).toEqual(enriched);
  });

  it("密文被篡改时解密失败（AES-GCM 认证标签生效）", () => {
    const fields = encryptCookiePayload(parseCookiePayload(COOKIE_LIST).cookies);
    const tampered = { ...fields, cookieCiphertext: Buffer.from("tampered").toString("base64") };
    expect(() => decryptCookiePayload(tampered)).toThrow(BilibiliCookieSyncError);
  });

  it("有效期取持久 Cookie 中最晚的过期时间，会话级 Cookie 不参与", () => {
    const now = Math.floor(Date.now() / 1000);
    const cookies = parseCookiePayload([
      { name: "SESSDATA", value: "x", expirationDate: now + 100 },
      { name: "bili_jct", value: "y", expirationDate: now + 500 },
      { name: "session-only", value: "z", hostOnly: true },
    ]).cookies;
    expect(estimateExpiry(cookies)?.getTime()).toBe((now + 500) * 1000);
    // 全是会话级 Cookie（没有 expirationDate）时无法估算，返回 null 而不是「已过期」。
    expect(estimateExpiry(cookies.filter((cookie) => typeof cookie.expirationDate !== "number"))).toBeNull();
  });

  it("脱敏只保留可辨识的部分", () => {
    expect(maskBilibiliUid("12345678")).toBe("12***78");
    expect(maskBilibiliUid("")).toBe("未知账号");
    expect(maskIp("203.0.113.42")).toBe("203.0.x.x");
    expect(maskIp("2001:db8:85a3:1:2:3:4:5")).toBe("2001:db8:85a3:1::");
  });

  it("拉取签名对同一份 Cookie 稳定、对改动敏感", () => {
    const issuedAt = 1_700_000_000_000;
    const cookies = parseCookiePayload(COOKIE_LIST).cookies;
    const base = signFetchPayload({ userId: "u1", deviceId: "ext-abc", issuedAt, cookies });
    expect(base).toMatch(/^[a-f0-9]{64}$/);
    expect(signFetchPayload({ userId: "u1", deviceId: "ext-abc", issuedAt, cookies })).toBe(base);
    expect(signFetchPayload({ userId: "u2", deviceId: "ext-abc", issuedAt, cookies })).not.toBe(base);
    const changed = cookies.map((cookie) => (cookie.name === "SESSDATA" ? { ...cookie, value: "other" } : cookie));
    expect(signFetchPayload({ userId: "u1", deviceId: "ext-abc", issuedAt, cookies: changed })).not.toBe(base);
    expect(crypto.createHash("sha256").update(JSON.stringify(cookies)).digest("hex")).toHaveLength(64);
  });
});

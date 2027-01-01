import { describe, expect, it } from "@jest/globals";
import {
  buildAuditExclusionClauses,
  buildTelemetryExclusionClauses,
  parsePathExclusions,
  pathPrefixRegex,
} from "../utils/pathExclusions";
import { hashIdentityValue, normalizeDeviceIdForStorage, normalizeIpForStorage, openIdentity, sealIdentity } from "../services/telemetry/telemetryIdentity";

/**
 * 「不要看哪些请求」的解析，以及遥测身份字段的密封/还原。
 *
 * 这两组能力都服务于同一件事：把管理端列表从噪音里捞出来——
 * 否选让运维不必反复改「只看什么」，身份字段让报错能落到具体的 IP / 设备。
 */
describe("parsePathExclusions", () => {
  it("同时接受「方法 + 路径」与「只看路径」两种写法", () => {
    const parsed = parsePathExclusions(
      "GET /api/admin/user/fingerprint/status, POST /api/client-telemetry/report, /api/health",
    );
    expect(parsed).toEqual([
      { method: "GET", path: "/api/admin/user/fingerprint/status" },
      { method: "POST", path: "/api/client-telemetry/report" },
      { method: null, path: "/api/health" },
    ]);
  });

  it("去掉 query/hash、折叠重复斜杠、补前导斜杠", () => {
    const parsed = parsePathExclusions("//api//x?token=1#frag");
    expect(parsed).toEqual([{ method: null, path: "/api/x" }]);
  });

  it("丢弃非法条目而不是报错（排除条件写歪不该让整页 400）", () => {
    expect(parsePathExclusions("FOO bar, <script>, /ok")).toEqual([{ method: null, path: "/ok" }]);
    expect(parsePathExclusions("")).toEqual([]);
    expect(parsePathExclusions(undefined)).toEqual([]);
  });

  it("超长且无空格的输入不会触发回溯爆炸（先前是多量词正则）", () => {
    const started = Date.now();
    const parsed = parsePathExclusions("a".repeat(200_000));
    // 没有空格 ⇒ 整串被当作路径，按上限截断成一条；关键判决是「快且不抛」。
    expect(parsed).toHaveLength(1);
    expect(parsed[0].method).toBeNull();
    expect(parsed[0].path.length).toBeLessThanOrEqual(300);
    expect(Date.now() - started).toBeLessThan(500);
  });

  it("方法与前缀之间多余空白也能正确切分", () => {
    expect(parsePathExclusions("GET   /api/x")).toEqual([{ method: "GET", path: "/api/x" }]);
  });

  it("去重并封顶条目数", () => {
    const duplicated = Array.from({ length: 30 }, () => "/api/x").join(",");
    expect(parsePathExclusions(duplicated)).toHaveLength(1);
  });
});

describe("排除条件构造", () => {
  it("路径前缀匹配到段边界（/api/x 命中 /api/x/1，不命中 /api/xyz）", () => {
    const re = pathPrefixRegex("/api/x");
    expect(re.test("/api/x")).toBe(true);
    expect(re.test("/api/x/1")).toBe(true);
    expect(re.test("/api/xyz")).toBe(false);
  });

  it("审计日志：带方法时同时约束方法", () => {
    const clauses = buildAuditExclusionClauses([{ method: "GET", path: "/api/x" }]);
    expect(clauses[0]).toHaveProperty("method", "GET");
    expect(clauses[0]).toHaveProperty("path");
  });

  it("遥测：带方法看 context，不带方法两处路径都算", () => {
    const withMethod = buildTelemetryExclusionClauses([{ method: "POST", path: "/api/client-telemetry/report" }]);
    expect(withMethod[0]).toHaveProperty("$and");
    const withoutMethod = buildTelemetryExclusionClauses([{ method: null, path: "/api/x" }]);
    expect(withoutMethod[0]).toHaveProperty("$or");
  });
});

describe("遥测身份字段", () => {
  it("密封后可还原，AAD 绑定用途：改密文任一字节都会失败", () => {
    const sealed = sealIdentity("203.0.113.9");
    expect(openIdentity(sealed)).toBe("203.0.113.9");
    const tampered = { ...sealed, ciphertext: `${sealed.ciphertext.slice(0, -2)}AA` };
    expect(openIdentity(tampered)).toBeNull();
  });

  it("版本不符或字段缺失时返回 null 而不是抛错", () => {
    expect(openIdentity(null)).toBeNull();
    expect(openIdentity({ cryptoVersion: 999 } as never)).toBeNull();
    expect(openIdentity({ cryptoVersion: 1, ciphertext: "x", iv: "y", tag: "z" })).toBeNull();
  });

  it("IP 规范化：去掉 IPv4 映射前缀、拒绝非法值", () => {
    expect(normalizeIpForStorage("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(normalizeIpForStorage("2001:db8::1")).toBe("2001:db8::1");
    expect(normalizeIpForStorage("not-an-ip")).toBe("");
    expect(normalizeIpForStorage("")).toBe("");
  });

  it("设备标识收可打印 ASCII（含 base64 的 + / =），拒绝空白与非 ASCII，且有长度上限", () => {
    expect(normalizeDeviceIdForStorage("fp-abc_123:x")).toBe("fp-abc_123:x");
    // CryptoJS 不可用时前端退回 base64：收窄字符集会在这里静默丢掉设备身份。
    expect(normalizeDeviceIdForStorage("YWJj+/==")).toBe("YWJj+/==");
    expect(normalizeDeviceIdForStorage("设备 id")).toBe("");
    expect(normalizeDeviceIdForStorage("has space")).toBe("");
    expect(normalizeDeviceIdForStorage("x".repeat(201))).toBe("");
    expect(normalizeDeviceIdForStorage("x".repeat(200))).toHaveLength(200);
  });

  it("摘要口径与迁移脚本一致：sha256 前 32 位", () => {
    expect(hashIdentityValue(" 203.0.113.9 ")).toMatch(/^[0-9a-f]{32}$/);
    expect(hashIdentityValue("203.0.113.9")).toBe(hashIdentityValue("203.0.113.9 "));
  });
});

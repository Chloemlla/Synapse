import { describe, expect, it } from "@jest/globals";
import {
  CLIENT_TELEMETRY_KINDS,
  MAX_EVENTS_PER_REPORT,
  getClientTelemetryCapabilities,
  presentTelemetryItem,
  redactTelemetryText,
  sanitizeTelemetryPath,
} from "../services/telemetry/clientTelemetryService";

// 遥测服务对客户端数据一律不信任：这两条纯函数是「不把凭据与查询串带入库」的最后一道闸。
describe("redactTelemetryText", () => {
  it("抹掉 JWT / Bearer / 常见密钥形态", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefgHIJK";
    const text = [
      `Authorization: Bearer ${jwt}`,
      "api_key=sk-proj-1234567890abcdefghij",
      "token: 'plain-text-token-value'",
      "ghp_1234567890abcdefghijklmn",
    ].join("\n");
    const redacted = redactTelemetryText(text, 8_000);
    expect(redacted).not.toContain(jwt);
    expect(redacted).not.toContain("sk-proj-1234567890abcdefghij");
    expect(redacted).not.toContain("plain-text-token-value");
    expect(redacted).not.toContain("ghp_1234567890abcdefghijklmn");
    expect(redacted).toContain("[redacted]");
  });

  it("长度上限在脱敏之后仍然生效", () => {
    expect(redactTelemetryText("x".repeat(100), 10)).toHaveLength(10);
  });
});

describe("sanitizeTelemetryPath", () => {
  it("丢掉 query 与 hash（它们可能携带令牌）并折叠重复斜杠", () => {
    expect(sanitizeTelemetryPath("/geogebra?token=abc#x")).toBe("/geogebra");
    expect(sanitizeTelemetryPath("//geogebra//share/abc")).toBe("/geogebra/share/abc");
    expect(sanitizeTelemetryPath("geogebra")).toBe("/geogebra");
  });

  it("非字符串一律视为空路径", () => {
    expect(sanitizeTelemetryPath(null)).toBe("");
    expect(sanitizeTelemetryPath({ path: "/x" })).toBe("");
  });
});

describe("客户端遥测上限", () => {
  it("枚举收敛：新增类型必须同时出现在服务端白名单里", () => {
    // 前端 clientTelemetry.ts 的 kind 与这里保持同一集合；漏一个会被服务端归成 console。
    expect(CLIENT_TELEMETRY_KINDS).toEqual([
      "console",
      "window-error",
      "unhandled-rejection",
      "resource",
      "security-policy",
      "network",
      "verification",
      "performance",
      "navigation",
      "lifecycle",
      "manual",
    ]);
  });

  it("单批上限固定，避免一次上报变成写入放大", () => {
    expect(MAX_EVENTS_PER_REPORT).toBe(30);
  });
});

describe("筛选器能力清单（对齐 audit-log 的 /meta）", () => {
  it("kind / level 带中文名，方法白名单与审计一致", () => {
    const caps = getClientTelemetryCapabilities();
    expect(caps.kinds.map((item) => item.value)).toEqual([...CLIENT_TELEMETRY_KINDS]);
    expect(caps.kinds.every((item) => item.label.length > 0)).toBe(true);
    expect(caps.levels.map((item) => item.value)).toEqual(["error", "warn", "info", "debug"]);
    expect(caps.methods).toEqual(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
    expect(caps.retentionDays).toBe(30);
  });

  it("把「没有 userId / role 筛选」的差异写进契约，而不是让调用方猜", () => {
    expect(getClientTelemetryCapabilities().notes).toContain("不关联账号");
  });
});

describe("读取侧的展示形态", () => {
  it("剥掉密文与回填明文，只下发还原后的值", () => {
    const presented = presentTelemetryItem({
      _id: "1",
      ipHash: "abc",
      ipSealed: { ciphertext: "x", iv: "y", tag: "z", cryptoVersion: 1 },
      ipPlain: "203.0.113.9",
      devicePlain: "fp-1",
    });
    expect(presented.ip).toBe("203.0.113.9");
    expect(presented.deviceId).toBe("fp-1");
    expect(presented).not.toHaveProperty("ipSealed");
    expect(presented).not.toHaveProperty("deviceSealed");
    expect(presented).not.toHaveProperty("ipPlain");
    expect(presented).not.toHaveProperty("devicePlain");
    // 摘要保留：前端还要用它做「按此筛选」。
    expect(presented.ipHash).toBe("abc");
  });

  it("解不开时返回 null，而不是把密文当值下发", () => {
    const presented = presentTelemetryItem({
      _id: "2",
      ipHash: "abc",
      ipSealed: { ciphertext: "not-real", iv: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", cryptoVersion: 1 },
    });
    expect(presented.ip).toBeNull();
    expect(presented).not.toHaveProperty("ipSealed");
  });
});

import { describe, expect, it } from "@jest/globals";
import { LOG_RETENTION_DAYS, LOG_RETENTION_REGISTRY } from "../config/logRetentionPolicy";
import { AUDIT_LOG_RETENTION_DAYS } from "../models/auditLogModel";
import { REDACTED_LOG_VALUE, sanitizeAuditPayload } from "../utils/auditRedaction";

describe("unified log redaction and retention policy", () => {
  it("redacts nested sensitive fields and caps recursion depth in sanitizeAuditPayload", () => {
    const deep: Record<string, unknown> = { apiKey: "secret-deep" };
    let cursor: Record<string, unknown> = deep;
    for (let i = 0; i < 12; i += 1) {
      cursor = { child: cursor };
    }

    const sanitized = sanitizeAuditPayload(
      {
        password: "plain-password",
        setCookie: "sid=123",
        xApiKey: "ak_123",
        nested: { keyword: "keep-me", token: "drop-me" },
        list: [{ secret: "s1" }, "x".repeat(1200)],
        deep: cursor,
      },
      { maxStringLength: 1000, maxDepth: 6 },
    ) as Record<string, any>;

    expect(sanitized.password).toBe(REDACTED_LOG_VALUE);
    expect(sanitized.setCookie).toBe(REDACTED_LOG_VALUE);
    expect(sanitized.xApiKey).toBe(REDACTED_LOG_VALUE);
    expect(sanitized.nested).toEqual({ keyword: "keep-me", token: REDACTED_LOG_VALUE });
    expect(sanitized.list[0]).toEqual({ secret: REDACTED_LOG_VALUE });
    expect(sanitized.list[1]).toContain("...[truncated]");
    expect(JSON.stringify(sanitized.deep)).toContain("[max-depth]");
    expect(JSON.stringify(sanitized.deep)).not.toContain("secret-deep");
  });

  it("keeps LOG_RETENTION_DAYS.auditLogs aligned with AUDIT_LOG_RETENTION_DAYS", () => {
    expect(LOG_RETENTION_DAYS.auditLogs).toBe(AUDIT_LOG_RETENTION_DAYS);
    const forensic = LOG_RETENTION_REGISTRY.find((entry) => entry.collection === "forensic_audit_logs");
    expect(forensic).toMatchObject({ retentionDays: null, mechanism: "permanent" });
  });
});

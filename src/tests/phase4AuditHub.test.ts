import { describe, expect, it } from "@jest/globals";
import { computeMetricDelta } from "../services/audit/observabilityHubService";

describe("Phase 4 audit hub metrics", () => {
  it("computes positive, negative, zero, and baseline-zero deltas cleanly", () => {
    expect(computeMetricDelta("auditTotal", "操作审计总请求", "audit", 120, 100)).toEqual({
      key: "auditTotal",
      label: "操作审计总请求",
      group: "audit",
      current: 120,
      previous: 100,
      delta: 20,
      deltaPercent: 20,
    });
    expect(computeMetricDelta("auditFailures", "操作审计失败", "audit", 5, 10)).toMatchObject({
      delta: -5,
      deltaPercent: -50,
    });
    expect(computeMetricDelta("zero", "零基线", "security", 0, 0)).toMatchObject({
      delta: 0,
      deltaPercent: 0,
    });
    expect(computeMetricDelta("spike", "新增", "telemetry", 7, 0)).toMatchObject({
      delta: 7,
      deltaPercent: null,
    });
  });
});

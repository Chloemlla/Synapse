/**
 * 量表指标与复测组卷的纯逻辑测试。
 *
 * 心理测量是论文的核心证据，这些函数必须先在合成数据上表现正确，
 * 才能拿去算真实实验数据——否则「KR-20 = 0.8」可能只是个巧合。
 */
import { computePsychometrics } from "../tianshi/tools/psychometrics";
import { auditQuestionBank } from "../tianshi/diagnosis/scoring";
import { ALL_TIANSHI_ITEMS, TIANSHI_ITEMS } from "../tianshi/bank/items";
import { TIANSHI_VARIANT_ITEMS } from "../tianshi/bank/variants";
import { buildSessionItems, selectRetestItems } from "../tianshi/diagnosis/adaptive";

describe("心理测量指标", () => {
  it("完美区分的题目：高分组全对、低分组全错", () => {
    // 10 人 × 1 题：前 5 人对，后 5 人错
    const matrix = [[1], [1], [1], [1], [1], [0], [0], [0], [0], [0]];
    const report = computePsychometrics(["Q1"], matrix);
    expect(report.sampleSize).toBe(10);
    expect(report.items[0].difficulty).toBe(0.5);
    // 前 27% = 3 人全对、后 27% = 3 人全错
    expect(report.items[0].discrimination).toBe(1);
  });

  it("全对或全错的题区分度为 0", () => {
    expect(computePsychometrics(["Q1"], Array(10).fill([1])).items[0].discrimination).toBe(0);
    expect(computePsychometrics(["Q1"], Array(10).fill([0])).items[0].discrimination).toBe(0);
  });

  it("未作答按错计（保守口径）", () => {
    const report = computePsychometrics(["Q1"], [[1], [null], [0], [null]]);
    expect(report.items[0].difficulty).toBe(0.25);
    expect(report.meanScore).toBe(0.25);
  });

  it("KR-20 在全对/全错时无定义（方差为 0）", () => {
    expect(computePsychometrics(["Q1", "Q2"], Array(8).fill([1, 1])).kr20).toBeNull();
  });

  it("KR-20 在 Gutman 式阶梯作答上给出高信度", () => {
    // 10 人 × 4 题，能力越高答对越靠后的题：典型的单维量表结构
    const matrix = [
      [1, 1, 1, 0], [1, 1, 1, 0], [1, 1, 0, 0], [1, 0, 0, 0], [1, 1, 0, 0],
      [0, 0, 0, 0], [1, 1, 1, 0], [1, 0, 0, 0], [0, 0, 0, 0], [1, 1, 0, 0],
    ];
    const report = computePsychometrics(["A", "B", "C", "D"], matrix);
    expect(report.kr20).not.toBeNull();
    expect(report.kr20 as number).toBeGreaterThan(0.6);
  });

  it("所有人作答完全一致时 KR-20 无定义（总分方差为 0）", () => {
    const matrix = Array.from({ length: 10 }, () => [1, 1, 1, 0]);
    expect(computePsychometrics(["A", "B", "C", "D"], matrix).kr20).toBeNull();
  });

  it("难度区间与区分度占比只统计该统计的题", () => {
    // 3 题：0.5 / 0.1 / 0.9 → 只有第一题落在 0.3–0.8
    const matrix = [
      [1, 1, 1],
      [0, 0, 1],
      [0, 1, 1],
      [1, 0, 1],
      [0, 0, 1],
      [1, 0, 1],
      [1, 0, 1],
      [0, 0, 1],
      [1, 0, 1],
      [0, 0, 1],
    ];
    const report = computePsychometrics(["A", "B", "C"], matrix);
    expect(report.items[0].difficulty).toBe(0.5);
    expect(report.acceptableDifficultyRatio).toBeCloseTo(1 / 3, 2);
  });
});

describe("变式复测题库", () => {
  it("变式题不进正式卷，但题库自检仍覆盖它们", () => {
    expect(TIANSHI_ITEMS.every((item) => item.source !== "variant")).toBe(true);
    expect(TIANSHI_VARIANT_ITEMS.length).toBeGreaterThanOrEqual(12);
    expect(ALL_TIANSHI_ITEMS.length).toBe(TIANSHI_ITEMS.length + TIANSHI_VARIANT_ITEMS.length);
    expect(auditQuestionBank()).toEqual([]);
  });

  it("每条变式题绑定它要复测的误概念", () => {
    for (const item of TIANSHI_VARIANT_ITEMS) {
      const bound = item.options.filter((option) => option.misconceptionId).map((option) => option.misconceptionId);
      expect(bound.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("正式卷组卷永远不含变式题", () => {
    const items = buildSessionItems({ size: 50, seed: "paper-only", items: TIANSHI_ITEMS });
    expect(items.every((item) => !item.id.includes("-V-"))).toBe(true);
  });

  it("主题闯关只出所选域的题", () => {
    for (const domain of ["D1", "D2", "D3", "D4", "D5"] as const) {
      const items = buildSessionItems({ size: 10, seed: `domain-${domain}`, items: TIANSHI_ITEMS, domains: [domain] });
      expect(items).toHaveLength(10);
      expect(items.every((item) => item.domain === domain)).toBe(true);
    }
  });

  it("快测 10 题仍覆盖全部五个域", () => {
    const items = buildSessionItems({ size: 10, seed: "quick", items: TIANSHI_ITEMS });
    expect(items).toHaveLength(10);
    expect(new Set(items.map((item) => item.domain)).size).toBe(5);
  });
});

describe("变式复测选题", () => {
  const parentItem = TIANSHI_ITEMS.find((item) => item.id === "D3-M31-01")!;

  it("优先选探测同一误概念、且原卷没用过的题", () => {
    const { items, repeatItemIds } = selectRetestItems({
      parentItems: [parentItem],
      targetIds: ["M31"],
      size: 3,
    });
    expect(items.length).toBe(3);
    expect(repeatItemIds).toEqual([]);
    expect(items[0].id).toBe("D3-V-M31");
  });

  it("没有可用新题时重复原题，并显式列出 repeatItemIds", () => {
    const onlyItem = TIANSHI_ITEMS.find((item) => item.id === "D3-M35-01")!;
    const { items, repeatItemIds } = selectRetestItems({
      parentItems: [onlyItem],
      targetIds: ["M35"],
      allItems: [onlyItem],
      size: 1,
    });
    expect(items.map((item) => item.id)).toEqual(["D3-M35-01"]);
    expect(repeatItemIds).toEqual(["D3-M35-01"]);
  });

  it("复测卷不重复、不超过请求的题数", () => {
    const { items } = selectRetestItems({
      parentItems: TIANSHI_ITEMS.slice(0, 10),
      targetIds: ["M31", "M34", "M21", "M41"],
      size: 10,
    });
    expect(new Set(items.map((item) => item.id)).size).toBe(items.length);
    expect(items.length).toBeLessThanOrEqual(10);
  });
});

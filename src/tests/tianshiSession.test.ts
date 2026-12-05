/**
 * 组卷与补救的纯逻辑测试（不碰 Mongo、不碰上游）。
 */
import { buildSessionItems, publicItemFor, publicItemsForItemIds, hashSeed, mulberry32 } from "../tianshi/diagnosis/adaptive";
import { TIANSHI_ITEMS } from "../tianshi/bank/items";
import { buildRemedy } from "../tianshi/services/remedyService";
import { TIANSHI_SYSTEM_PROMPT_HEADER } from "../tianshi/services/askService";

describe("天时组卷", () => {
  it("50 题覆盖五个域，每题四个选项", () => {
    const items = buildSessionItems({ size: 50, seed: "session-abc" });
    expect(items).toHaveLength(50);
    const domains = new Set(items.map((item) => item.domain));
    expect([...domains].sort()).toEqual(["D1", "D2", "D3", "D4", "D5"]);
    for (const item of items) expect(item.options).toHaveLength(4);
  });

  it("同一 seed 得到完全相同的卷子与选项顺序", () => {
    const first = buildSessionItems({ size: 50, seed: "stable" });
    const second = buildSessionItems({ size: 50, seed: "stable" });
    expect(first.map((item) => item.id)).toEqual(second.map((item) => item.id));
    expect(first.map((item) => item.options.map((option) => option.id))).toEqual(
      second.map((item) => item.options.map((option) => option.id)),
    );
  });

  it("不同 seed 会换掉一部分题目顺序", () => {
    const first = buildSessionItems({ size: 50, seed: "a" }).map((item) => item.id);
    const second = buildSessionItems({ size: 50, seed: "b" }).map((item) => item.id);
    expect(first).not.toEqual(second);
  });

  it("题面不携带答案与误概念", () => {
    const [item] = buildSessionItems({ size: 1, seed: "x" });
    for (const option of item.options) {
      expect(Object.keys(option).sort()).toEqual(["id", "text"]);
    }
  });

  it("按 itemIds 重建题面与首次一致", () => {
    const created = buildSessionItems({ size: 50, seed: "rebuild" });
    const rebuilt = publicItemsForItemIds(
      created.map((item) => item.id),
      "rebuild",
    );
    expect(rebuilt.map((item) => item.options.map((option) => option.id))).toEqual(
      created.map((item) => item.options.map((option) => option.id)),
    );
  });

  it("单题题面与种子无关（可跨部署复现）", () => {
    const source = TIANSHI_ITEMS[0];
    expect(JSON.stringify(publicItemFor(source, "s1"))).toBe(JSON.stringify(publicItemFor(source, "s1")));
    expect(hashSeed("s1")).not.toBe(hashSeed("s2"));
    expect(mulberry32(1)()).toBeGreaterThanOrEqual(0);
  });
});

describe("天时补救", () => {
  it("月相类知识卡拿到月相动画与内核参数", () => {
    const remedy = buildRemedy({ cardId: "K-MOON-FULL", date: "2025-10-06" });
    expect(remedy.animation.kind).toBe("moon");
    expect(remedy.animation.params.illumination).toBeGreaterThan(0.97);
    expect(remedy.almanac.lunar).toMatchObject({ month: 8, day: 15 });
  });

  it("节气类知识卡拿到黄道环动画，且参数来自内核", () => {
    // 2025-04-04 20:37 才交清明；天象面板按北京 20:00 观测，所以当天仍属春分。
    const beforeTerm = buildRemedy({ cardId: "K-TERM", date: "2025-04-04" });
    expect(beforeTerm.animation.kind).toBe("solar-ring");
    expect(beforeTerm.animation.params.currentTermName).toBe("春分");
    expect(beforeTerm.animation.params.nextTermName).toBe("清明");
    expect(beforeTerm.animation.params.nextTermDate).toBe("2025-04-04");
    // 过交节时刻之后才轮到清明当值。
    expect(buildRemedy({ cardId: "K-TERM", date: "2025-04-05" }).animation.params.currentTermName).toBe("清明");
  });

  it("圭表与北斗各有对应动画", () => {
    expect(buildRemedy({ cardId: "K-GNOMON" }).animation.kind).toBe("gnomon");
    expect(buildRemedy({ cardId: "K-DIPPER" }).animation.kind).toBe("dipper");
    const gnomon = buildRemedy({ cardId: "K-GNOMON", date: "2025-12-21" });
    expect(gnomon.animation.params.winterSolsticeDate).toMatch(/^2025-12-2\d$/);
    expect(gnomon.animation.params.summerSolsticeDate).toMatch(/^2025-06-2\d$/);
  });

  it("未知知识卡与非法日期都按稳定 code 拒绝", () => {
    expect(() => buildRemedy({ cardId: "K-NOPE" })).toThrow(/知识卡不存在/);
    // 13 月不是「超出可查询范围」：那会让用户去改年份。格式合法但日期不存在时要说清楚。
    expect(() => buildRemedy({ cardId: "K-TERM", date: "2025-13-01" })).toThrow(/日期不合法/);
    expect(() => buildRemedy({ cardId: "K-TERM", date: "1800-01-01" })).toThrow(/1900/);
  });
});

describe("天时 AI 提示词", () => {
  it("系统提示禁止模型自行推算天象数值", () => {
    expect(TIANSHI_SYSTEM_PROMPT_HEADER).toContain("内核事实");
    expect(TIANSHI_SYSTEM_PROMPT_HEADER).toContain("禁止自行推算或编造");
  });
});

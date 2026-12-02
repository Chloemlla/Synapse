/**
 * 「天时」天文历法内核的回归基准。
 *
 * 断言全部用「北京民用日期」而不是时刻：节气/朔日落在哪一天才是题目答案的基础，
 * 时刻精度只写进报告（内核承诺 ≤15 分钟），不拿来当合并闸门。
 */
import { almanacForDateString, isValidCivilDate } from "../tianshi/kernel";
import { solarTermInstant } from "../tianshi/kernel/solarTerms";
import { dayGanzhi } from "../tianshi/kernel/ganzhi";
import { lunarDateFromJd } from "../tianshi/kernel/lunar";
import { julianDayFromBeijingDate } from "../tianshi/kernel/julian";

function lunarOf(dateString: string) {
  const [year, month, day] = dateString.split("-").map(Number);
  return lunarDateFromJd(julianDayFromBeijingDate(year, month, day) + 12 / 24);
}

describe("天时内核 · 农历", () => {
  it("春节（正月初一）与权威农历一致", () => {
    expect(lunarOf("2024-02-10")).toMatchObject({ month: 1, day: 1, isLeapMonth: false });
    expect(lunarOf("2025-01-29")).toMatchObject({ month: 1, day: 1 });
    expect(lunarOf("2026-02-17")).toMatchObject({ month: 1, day: 1 });
  });

  it("闰月落在权威位置", () => {
    expect(lunarOf("2023-03-22")).toMatchObject({ month: 2, day: 1, isLeapMonth: true });
    expect(lunarOf("2025-07-25")).toMatchObject({ month: 6, day: 1, isLeapMonth: true });
    expect(lunarOf("2024-09-17")).toMatchObject({ month: 8, day: 15, isLeapMonth: false });
  });

  it("平年与闰年的月份数正确", () => {
    // 2024 农历年无闰月：腊月只有 29 天，除夕是 2025-01-28
    expect(lunarOf("2025-01-28")).toMatchObject({ month: 12, day: 29 });
    // 2023 闰二月：闰二月初一的前一天仍是二月的最后一天
    expect(lunarOf("2023-03-21")).toMatchObject({ month: 2, day: 30, isLeapMonth: false });
  });
});

describe("天时内核 · 二十四节气", () => {
  it("2025 年关键节气落在正确日期", () => {
    const cases: Array<[number, string]> = [
      [0, "2025-03-20"],
      [15, "2025-04-04"],
      [90, "2025-06-21"],
      [180, "2025-09-23"],
      [270, "2025-12-21"],
    ];
    for (const [angle, expected] of cases) {
      expect(solarTermInstant(2025, angle).dateString).toBe(expected);
    }
  });

  it("2024 年冬至落在 12 月 21 日", () => {
    expect(solarTermInstant(2024, 270).dateString).toBe("2024-12-21");
  });
});

describe("天时内核 · 干支与黄历", () => {
  it("2000-01-01 是戊午日", () => {
    expect(dayGanzhi(2451545)).toBe("戊午");
  });

  it("中秋当天的月相接近满月", () => {
    const almanac = almanacForDateString("2025-10-06");
    expect(almanac.lunar).toMatchObject({ month: 8, day: 15 });
    expect(almanac.moon.illumination).toBeGreaterThan(0.97);
    expect(almanac.moon.phaseName).toContain("望");
  });

  it("拒绝超出承诺区间的日期", () => {
    expect(isValidCivilDate(1899, 12, 31)).toBe(false);
    expect(isValidCivilDate(2101, 1, 1)).toBe(false);
    expect(isValidCivilDate(2025, 2, 29)).toBe(false);
    expect(isValidCivilDate(2024, 2, 29)).toBe(true);
    expect(() => almanacForDateString("2025-13-01")).toThrow();
  });
});

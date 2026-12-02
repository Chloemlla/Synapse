/**
 * 内核校核表（E1）：与权威历书逐条比对的回归基准。
 *
 * 纪律：断言只用**北京民用日期**，不用时刻——题目答案依赖「节气落在哪一天」，
 * 时刻精度只作为报告指标（内核承诺 ≤15 分钟），不拿来当合并闸门。
 *
 * 数据来源：紫金山天文台历年《中国天文年历》与公开历书。
 * 这些日期是人工抄录的对照值，改动前请先查权威历书，不要为了让用例变绿去改期望值。
 */
import { solarTermInstant, solarTermsOfYear } from "../tianshi/kernel/solarTerms";
import { julianDayFromBeijingDate, beijingDateFromJulianDay } from "../tianshi/kernel/julian";
import { lunarDateFromJd } from "../tianshi/kernel/lunar";
import { almanacForDateString } from "../tianshi/kernel";

function lunarOf(dateString: string) {
  const [year, month, day] = dateString.split("-").map(Number);
  return lunarDateFromJd(julianDayFromBeijingDate(year, month, day) + 12 / 24);
}

describe("内核校核 E1 · 春节（正月初一）", () => {
  const springFestivals: Array<[number, string]> = [
    [2020, "2020-01-25"],
    [2021, "2021-02-12"],
    [2022, "2022-02-01"],
    [2023, "2023-01-22"],
    [2024, "2024-02-10"],
    [2025, "2025-01-29"],
    [2026, "2026-02-17"],
    [2027, "2027-02-06"],
    [2028, "2028-01-26"],
    [2029, "2029-02-13"],
    [2030, "2030-02-03"],
  ];

  it.each(springFestivals)("%i 年春节是 %s", (_year, dateString) => {
    expect(lunarOf(dateString)).toMatchObject({ month: 1, day: 1, isLeapMonth: false });
    // 前一天必须是腊月（月序 12）：这条负向断言能挡住「整月偏移」型的巧合通过。
    const [year, month, day] = dateString.split("-").map(Number);
    const previous = new Date(Date.UTC(year, month - 1, day - 1));
    const previousString = [
      previous.getUTCFullYear(),
      String(previous.getUTCMonth() + 1).padStart(2, "0"),
      String(previous.getUTCDate()).padStart(2, "0"),
    ].join("-");
    expect(lunarOf(previousString).month).toBe(12);
  });
});

describe("内核校核 E1 · 闰月", () => {
  const leapYears: Array<[number, string]> = [
    [2020, "闰四月"],
    [2023, "闰二月"],
    [2025, "闰六月"],
    [2028, "闰五月"],
    // 2033 年是著名的「闰十一月」异常年，专测「无中气置闰」是否真的在按规则算
    [2033, "闰冬月"],
  ];

  it.each(leapYears)("%i 年有 %s", (year, expected) => {
    const found: string[] = [];
    for (let month = 1; month <= 12; month += 1) {
      for (let day = 1; day <= 28; day += 1) {
        const lunar = lunarOf(`${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
        if (lunar.isLeapMonth && !found.includes(lunar.monthName)) found.push(lunar.monthName);
      }
    }
    expect(found).toEqual([expected]);
  });
});

describe("内核校核 E1 · 二分二至", () => {
  const solstices: Array<[number, number, string]> = [
    [2022, 0, "2022-03-20"],
    [2022, 90, "2022-06-21"],
    [2022, 180, "2022-09-23"],
    [2022, 270, "2022-12-22"],
    [2023, 0, "2023-03-21"],
    [2024, 0, "2024-03-20"],
    [2024, 90, "2024-06-21"],
    [2024, 180, "2024-09-22"],
    [2024, 270, "2024-12-21"],
    [2025, 0, "2025-03-20"],
    [2025, 90, "2025-06-21"],
    [2025, 180, "2025-09-23"],
    [2025, 270, "2025-12-21"],
    [2026, 270, "2026-12-22"],
  ];

  it.each(solstices)("%i 年黄经 %i° 落在 %s", (year, angle, dateString) => {
    expect(solarTermInstant(year, angle).dateString).toBe(dateString);
  });
});

describe("内核校核 E1 · 2025 全年 24 节气", () => {
  const expected: Record<string, string> = {
    小寒: "2025-01-05",
    大寒: "2025-01-20",
    立春: "2025-02-03",
    雨水: "2025-02-18",
    惊蛰: "2025-03-05",
    春分: "2025-03-20",
    清明: "2025-04-04",
    谷雨: "2025-04-20",
    立夏: "2025-05-05",
    小满: "2025-05-21",
    芒种: "2025-06-05",
    夏至: "2025-06-21",
    小暑: "2025-07-07",
    大暑: "2025-07-22",
    立秋: "2025-08-07",
    处暑: "2025-08-23",
    白露: "2025-09-07",
    秋分: "2025-09-23",
    寒露: "2025-10-08",
    霜降: "2025-10-23",
    立冬: "2025-11-07",
    小雪: "2025-11-22",
    大雪: "2025-12-07",
    冬至: "2025-12-21",
  };

  it("24 个节气全部落在权威日期", () => {
    const actual = Object.fromEntries(solarTermsOfYear(2025).map((term) => [term.term.name, term.dateString]));
    expect(actual).toEqual(expected);
  });

  it("节气的相邻间隔在 14.5–16 天之间（定气而非均分）", () => {
    const terms = solarTermsOfYear(2025);
    const gaps = terms.slice(1).map((term, index) => term.jd - terms[index].jd);
    for (const gap of gaps) {
      expect(gap).toBeGreaterThan(14.4);
      expect(gap).toBeLessThan(16);
    }
    // 至少出现一次「不等于 15 天取整」的间隔——否则说明实现是按 15 天硬分的。
    expect(gaps.some((gap) => Math.abs(gap - 15) > 0.6)).toBe(true);
  });
});

describe("内核校核 E1 · 月相与日期自洽", () => {
  it("中秋当天的农历日期与月相同时成立", () => {
    for (const dateString of ["2024-09-17", "2025-10-06", "2026-09-25"]) {
      const almanac = almanacForDateString(dateString);
      expect(almanac.lunar.month).toBe(8);
      expect(almanac.lunar.day).toBe(15);
      expect(almanac.moon.illumination).toBeGreaterThan(0.9);
    }
  });

  it("公历→农历→日期字符串可往返", () => {
    const jd = julianDayFromBeijingDate(2025, 10, 6) + 12 / 24;
    const lunar = lunarDateFromJd(jd);
    expect(lunar.monthName).toBe("八月");
    expect(lunar.dayName).toBe("十五");
    expect(beijingDateFromJulianDay(jd).dateString).toBe("2025-10-06");
  });
});

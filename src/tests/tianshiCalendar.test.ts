/**
 * 年历与日历订阅的契约用例。
 *
 * 这些断言钉住的是「输出形状与历法口径」，不是内核精度（精度另有 tianshiKernelAccuracy）：
 * - 节气日期与权威历书一致（北京民用日）；
 * - 朔望数量与日期单调；
 * - ICS 是 RFC 5545 可被日历客户端直接吃下的形态（CRLF、75 字节折行、转义、UID 唯一）。
 */
import { buildIcsCalendar, buildYearCalendar } from "../tianshi/services/calendarService";

describe("年历 · 二十四节气", () => {
  it("2025 年给出 24 个节气，且日期与历书一致", () => {
    const calendar = buildYearCalendar(2025);
    expect(calendar.terms).toHaveLength(24);

    const byName = new Map(calendar.terms.map((term) => [term.name, term.dateString]));
    expect(byName.get("立春")).toBe("2025-02-03");
    expect(byName.get("春分")).toBe("2025-03-20");
    expect(byName.get("夏至")).toBe("2025-06-21");
    expect(byName.get("秋分")).toBe("2025-09-23");
    expect(byName.get("冬至")).toBe("2025-12-21");
  });

  it("按交节时刻升序，且 12 个中气", () => {
    const calendar = buildYearCalendar(2025);
    const instants = calendar.terms.map((term) => Date.parse(term.isoUtc));
    expect([...instants].sort((a, b) => a - b)).toEqual(instants);
    expect(calendar.terms.filter((term) => term.isMajor)).toHaveLength(12);
  });
});

describe("年历 · 朔望", () => {
  it("2025 年有 12–13 次朔与 12–13 次望，按时刻升序且都在当年", () => {
    const calendar = buildYearCalendar(2025);
    expect(calendar.newMoons.length).toBeGreaterThanOrEqual(12);
    expect(calendar.newMoons.length).toBeLessThanOrEqual(13);
    expect(calendar.fullMoons.length).toBeGreaterThanOrEqual(12);
    expect(calendar.fullMoons.length).toBeLessThanOrEqual(13);

    for (const list of [calendar.newMoons, calendar.fullMoons]) {
      const instants = list.map((moment) => Date.parse(moment.isoUtc));
      expect([...instants].sort((a, b) => a - b)).toEqual(instants);
      expect(list.every((moment) => moment.dateString.startsWith("2025-"))).toBe(true);
    }
  });

  it("朔日带农历月名（含闰月时可能出现「闰」字）", () => {
    const calendar = buildYearCalendar(2025);
    expect(calendar.newMoons[0].lunarMonthName).toMatch(/月$/);
    // 2025 年有闰六月：该年的朔里必须出现一次闰月，否则是置闰规则被改坏了。
    expect(calendar.newMoons.some((moment) => moment.lunarMonthName.startsWith("闰"))).toBe(true);
  });
});

describe("日历订阅 · RFC 5545 形态", () => {
  const feed = buildIcsCalendar(2025);

  it("外层是 VCALENDAR，行尾一律 CRLF", () => {
    expect(feed.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(feed.trimEnd().endsWith("END:VCALENDAR")).toBe(true);
    expect(/(?<!\r)\n/.test(feed)).toBe(false);
  });

  it("每行不超过 75 个八位组", () => {
    const encoder = new TextEncoder();
    for (const line of feed.split("\r\n")) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    }
  });

  it("节气事件与年表一一对应，UID 唯一", () => {
    const beginCount = feed.split("BEGIN:VEVENT").length - 1;
    const calendar = buildYearCalendar(2025);
    expect(beginCount).toBe(calendar.terms.length + calendar.newMoons.length + calendar.fullMoons.length);
    expect(beginCount).toBe(feed.split("END:VEVENT").length - 1);

    const uids = [...feed.matchAll(/^UID:(.+)$/gm)].map((match) => match[1]);
    expect(uids).toHaveLength(beginCount);
    expect(new Set(uids).size).toBe(uids.length);
  });

  it("TEXT 值里的逗号与分号被转义", () => {
    // 这条用例防的是以后往 SUMMARY/DESCRIPTION 里塞「甲,乙」而忘记按 RFC 5545 转义。
    for (const line of feed.split("\r\n")) {
      if (!/^(SUMMARY|DESCRIPTION):/.test(line)) continue;
      const value = line.replace(/^(SUMMARY|DESCRIPTION):/, "");
      const unescaped = value.replace(/\\\\/g, "").replace(/\\[;,]/g, "");
      expect(unescaped).not.toMatch(/[;,]/);
    }
  });

  it("全天事件（朔/望）的 DTEND 取次日，不会退化成零长度", () => {
    const lines = feed.split("\r\n");
    const startLines = lines.filter((line) => line.startsWith("DTSTART;VALUE=DATE:"));
    const endLines = lines.filter((line) => line.startsWith("DTEND;VALUE=DATE:"));
    expect(startLines.length).toBeGreaterThan(0);
    expect(startLines.length).toBe(endLines.length);

    for (let i = 0; i < startLines.length; i += 1) {
      const parse = (line: string) => {
        const value = line.split(":")[1];
        return Date.UTC(Number(value.slice(0, 4)), Number(value.slice(4, 6)) - 1, Number(value.slice(6, 8)));
      };
      expect(parse(endLines[i]) - parse(startLines[i])).toBe(86_400_000);
    }
  });

  it("越界年份的行为由调用方校验（这里只钉 1900/2100 边界可算）", () => {
    expect(() => buildYearCalendar(1900)).not.toThrow();
    expect(() => buildYearCalendar(2100)).not.toThrow();
  });
});

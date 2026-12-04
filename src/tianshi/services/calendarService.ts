/**
 * 「天时」的年历与日历订阅出口。
 *
 * 只读内核、不落库、不记录任何请求者信息：同一年的输出是纯函数结果。
 * 两件产出物共用同一批内核时刻，避免「网页上写的冬至」与「日历里提醒的冬至」出现分歧：
 * - `buildYearCalendar`：给前端渲染二十四节气年表与朔望表；
 * - `buildIcsCalendar`：给手机/电脑日历订阅的 iCalendar 文本。
 */
import {
  JD_UNIX_EPOCH,
  beijingDateFromJulianDay,
  jdFromJde,
  jdeFromJd,
  julianDayFromCalendar,
  lunarDateFromJd,
  moonPhaseJde,
  MOON_PHASE_FULL,
  MOON_PHASE_NEW,
  approximateLunationNumber,
  solarTermsOfYear,
} from "../kernel";

export interface CalendarMoment {
  /** 北京民用日期 `YYYY-MM-DD`。 */
  dateString: string;
  /** 北京时刻 `HH:mm`。 */
  timeString: string;
  /** UTC 瞬时（ISO 8601），供日历客户端与前端排序使用。 */
  isoUtc: string;
}

export interface SolarTermCalendarEntry extends CalendarMoment {
  name: string;
  /** 太阳视黄经（度）。 */
  angle: number;
  /** 中气 = 黄经为 30° 的整数倍。 */
  isMajor: boolean;
}

export interface MoonMomentEntry extends CalendarMoment {
  /** 农历月名（正月/闰二月/冬月……），只对朔有意义。 */
  lunarMonthName: string;
  /** 该朔所属农历年，只对朔有意义。 */
  lunarYear: number;
}

export interface YearCalendar {
  year: number;
  terms: SolarTermCalendarEntry[];
  newMoons: MoonMomentEntry[];
  /** 望只有时刻，没有农历月名（十五不一定在望上，不伪造对应关系）。 */
  fullMoons: CalendarMoment[];
}

function momentFromJd(jd: number): CalendarMoment {
  const beijing = beijingDateFromJulianDay(jd);
  return {
    dateString: beijing.dateString,
    timeString: `${String(beijing.hour).padStart(2, "0")}:${String(beijing.minute).padStart(2, "0")}`,
    isoUtc: new Date((jd - JD_UNIX_EPOCH) * 86_400_000).toISOString(),
  };
}

/**
 * 从公历 1 月 1 日往前退一个朔望月开始扫，直到跨出该公历年。
 * 先退一格是因为元旦当天可能刚过朔，不退会漏掉「正月之前」的那一次。
 */
function lunarMomentsOfYear(year: number): { newMoons: YearCalendar["newMoons"]; fullMoons: CalendarMoment[] } {
  const yearStartJde = jdeFromJd(julianDayFromCalendar({ year, month: 1, day: 1 }));
  const startLunation = Math.floor(approximateLunationNumber(yearStartJde)) - 1;
  const newMoons: YearCalendar["newMoons"] = [];
  const fullMoons: CalendarMoment[] = [];

  // 一年最多 13 个朔望月；多扫两格兜住年初年末的边界。
  for (let lunation = startLunation; lunation <= startLunation + 16; lunation += 1) {
    const newMoonJd = jdFromJde(moonPhaseJde(lunation, MOON_PHASE_NEW));
    const newMoon = momentFromJd(newMoonJd);
    if (newMoon.dateString.slice(0, 4) === String(year)) {
      const lunar = lunarDateFromJd(newMoonJd);
      newMoons.push({ ...newMoon, lunarMonthName: lunar.monthName, lunarYear: lunar.year });
    }

    const fullMoonJd = jdFromJde(moonPhaseJde(lunation, MOON_PHASE_FULL));
    const fullMoon = momentFromJd(fullMoonJd);
    if (fullMoon.dateString.slice(0, 4) === String(year)) {
      fullMoons.push(fullMoon);
    }
  }

  newMoons.sort((a, b) => a.isoUtc.localeCompare(b.isoUtc));
  fullMoons.sort((a, b) => a.isoUtc.localeCompare(b.isoUtc));
  return { newMoons, fullMoons };
}

/** 某一公历年的二十四节气、朔、望。 */
export function buildYearCalendar(year: number): YearCalendar {
  const terms: SolarTermCalendarEntry[] = solarTermsOfYear(year).map((instant) => ({
    name: instant.term.name,
    angle: instant.term.angle,
    isMajor: instant.term.isMajor,
    ...momentFromJd(instant.jd),
  }));
  const { newMoons, fullMoons } = lunarMomentsOfYear(year);
  return { year, terms, newMoons, fullMoons };
}

/** ✅ RFC 5545 §3.3.11：TEXT 值里的反斜杠、分号、逗号与换行必须转义。 */
function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

/** `2025-02-03T22:10:00.000Z` → `20250203T221000Z`。 */
function formatIcsUtc(isoUtc: string): string {
  return new Date(isoUtc).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

/** `2025-02-03` → `20250203`。 */
function formatIcsDate(dateString: string): string {
  return dateString.replace(/-/g, "");
}

/**
 * RFC 5545 §3.1：每行不超过 75 个**八位组**，超出部分折到下一行（续行以一个空格开头）。
 * 按字节而不是字符折行——中文一个字 3 字节，按字符数折会让日历客户端直接不认。
 */
function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;

  const parts: string[] = [];
  let current = "";
  let currentBytes = 0;
  for (const char of line) {
    const charBytes = encoder.encode(char).length;
    // 续行行首的空格也算一个字节，所以限制是 74。
    const limit = parts.length === 0 ? 75 : 74;
    if (currentBytes + charBytes > limit) {
      parts.push(current);
      current = "";
      currentBytes = 0;
    }
    current += char;
    currentBytes += charBytes;
  }
  if (current) parts.push(current);
  return parts.join("\r\n ");
}

/** 一个事件是若干行；返回值不拼接，交给最后的统一折行步骤处理。 */
function vevent(lines: string[]): string[] {
  return ["BEGIN:VEVENT", ...lines, "END:VEVENT"];
}

/** `2025-02-03` + 1 天。全天事件的 DTEND 是**开区间**，与 DTSTART 同日等于零长度，部分客户端会吞掉。 */
function nextDateString(dateString: string): string {
  const [year, month, day] = dateString.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  return next.toISOString().slice(0, 10);
}

/**
 * 某一年的 iCalendar 订阅源：二十四节气 + 朔 + 望。
 *
 * 为什么给 UTC 时刻而不是 TZID：订阅方（手机日历、Outlook、Thunderbird）对
 * `Asia/Shanghai` 的 VTIMEZONE 支持参差，`...Z` 是所有实现都认的写法；
 * SUMMARY 里仍然用北京日期口径，看日历的人不需要心算时区。
 */
export function buildIcsCalendar(year: number): string {
  const calendar = buildYearCalendar(year);
  const stamp = formatIcsUtc(new Date().toISOString());
  // 先把所有行收集成一维数组，再逐行折行：折行是**按行**的（RFC 5545 §3.1），
  // 对已经拼好的多行块调用会把续行空格插进别的属性中间。
  const body: string[] = [];

  for (const term of calendar.terms) {
    const summary = `${term.name}（${term.isMajor ? "中气" : "节气"}）`;
    body.push(
      ...vevent([
        `UID:tianshi-term-${year}-${term.angle}@synapse`,
        `DTSTAMP:${stamp}`,
        `DTSTART:${formatIcsUtc(term.isoUtc)}`,
        `DTEND:${formatIcsUtc(new Date(new Date(term.isoUtc).getTime() + 30 * 60_000).toISOString())}`,
        `SUMMARY:${escapeIcsText(summary)}`,
        `DESCRIPTION:${escapeIcsText(`太阳视黄经 ${term.angle}°，${term.dateString} ${term.timeString}（北京时间）交节。`)}`,
        "CATEGORIES:二十四节气",
        "TRANSP:TRANSPARENT",
      ]),
    );
  }

  for (const newMoon of calendar.newMoons) {
    body.push(
      ...vevent([
        `UID:tianshi-newmoon-${newMoon.dateString}@synapse`,
        `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${formatIcsDate(newMoon.dateString)}`,
        // 全天事件：DTEND 为开区间，取次日；与 DTSTART 同日会被理解成零长度事件。
        `DTEND;VALUE=DATE:${formatIcsDate(nextDateString(newMoon.dateString))}`,
        `SUMMARY:${escapeIcsText(`朔 · ${newMoon.lunarMonthName}初一`)}`,
        `DESCRIPTION:${escapeIcsText(`农历${newMoon.lunarYear}年${newMoon.lunarMonthName}初一。朔发生于 ${newMoon.dateString} ${newMoon.timeString}（北京时间）。`)}`,
        "CATEGORIES:朔望",
        "TRANSP:TRANSPARENT",
      ]),
    );
  }

  for (const fullMoon of calendar.fullMoons) {
    body.push(
      ...vevent([
        `UID:tianshi-fullmoon-${fullMoon.dateString}@synapse`,
        `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${formatIcsDate(fullMoon.dateString)}`,
        `DTEND;VALUE=DATE:${formatIcsDate(nextDateString(fullMoon.dateString))}`,
        `SUMMARY:${escapeIcsText("望 · 满月")}`,
        `DESCRIPTION:${escapeIcsText(`望发生于 ${fullMoon.dateString} ${fullMoon.timeString}（北京时间）。`)}`,
        "CATEGORIES:朔望",
        "TRANSP:TRANSPARENT",
      ]),
    );
  }

  const header = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Synapse//Tianshi Calendar//ZH-CN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(`天时 · ${year} 年节气与朔望`)}`,
    "X-WR-TIMEZONE:Asia/Shanghai",
    `X-WR-CALDESC:${escapeIcsText("二十四节气的交节时刻，以及每次朔、望的时间；全部按北京时间的民用日计算。")}`,
    "REFRESH-INTERVAL;VALUE=DURATION:P1D",
    "X-PUBLISHED-TTL:P1D",
  ];

  return [...header, ...body, "END:VCALENDAR", ""].map(foldIcsLine).join("\r\n");
}

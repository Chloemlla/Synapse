/**
 * 农历（GB/T 33661—2017《农历的编算和颁行》的规则实现）
 *
 * 三条规则决定一切：
 * 1. 朔所在日为初一（用真实朔时刻，不用月龄推算）；
 * 2. 冬至所在月为十一月；
 * 3. 两个相邻十一月之间若有 13 个月，则第一个不含中气的月为闰月。
 *
 * 本文件只做「日期 → 农历年月日」，不做吉凶宜忌之类的民俗内容。
 */
import {
  beijingDateFromJulianDay,
  beijingDayNumber,
  jdFromJde,
} from "./julian";
import { moonPhaseJde, MOON_PHASE_NEW } from "./moon";
import { majorSolarTermsOfYear, solarTermJde } from "./solarTerms";

export interface NewMoonInstant {
  lunation: number;
  jde: number;
  jd: number;
  dateString: string;
  dayNumber: number;
}

export interface LunarMonth {
  /** 月序号 1–12（正月 = 1，冬月 = 11，腊月 = 12）。 */
  number: number;
  isLeap: boolean;
  name: string;
  startDateString: string;
  startDayNumber: number;
  hasMajorTerm: boolean;
}

export interface LunarDate {
  year: number;
  month: number;
  isLeapMonth: boolean;
  day: number;
  monthName: string;
  dayName: string;
  /** 如「二零二五年闰六月初三」，报告与分享卡直接用。 */
  displayName: string;
}

const MONTH_NAMES = ["", "正月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "冬月", "腊月"];

const DAY_NAMES = [
  "",
  "初一", "初二", "初三", "初四", "初五", "初六", "初七", "初八", "初九", "初十",
  "十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十",
  "廿一", "廿二", "廿三", "廿四", "廿五", "廿六", "廿七", "廿八", "廿九", "三十",
];

export function newMoonInstant(lunation: number): NewMoonInstant {
  const jde = moonPhaseJde(lunation, MOON_PHASE_NEW);
  const jd = jdFromJde(jde);
  const beijing = beijingDateFromJulianDay(jd);
  return {
    lunation,
    jde,
    jd,
    dateString: beijing.dateString,
    dayNumber: beijingDayNumber(jd),
  };
}

/** 北京日期 ≤ 给定时刻的最后一个朔（「该日含朔」即从该日开始算初一）。 */
function lastNewMoonOnOrBefore(jd: number): NewMoonInstant {
  const target = beijingDateFromJulianDay(jd);
  const guess = Math.floor((jd - 2451550.09766) / 29.530588861);
  let best: NewMoonInstant | null = null;
  for (let k = guess - 2; k <= guess + 2; k += 1) {
    const candidate = newMoonInstant(k);
    if (candidate.dateString > target.dateString) continue;
    if (!best || candidate.dayNumber > best.dayNumber) best = candidate;
  }
  // 搜索窗 ±2 个朔望月必然覆盖「上一个朔」；拿不到只能说明入参不是有限数。
  if (!best) throw new Error(`无法定位 ${target.dateString} 之前的朔日`);
  return best;
}

/** 以「冬至所在公历年」为一轮，构建从十一月到下一个十一月的月序。 */
export function buildLunarCycle(cycleYear: number): LunarMonth[] {
  const winterSolsticeJd = jdFromJde(solarTermJde(cycleYear, 270));
  const nextWinterSolsticeJd = jdFromJde(solarTermJde(cycleYear + 1, 270));

  const first = lastNewMoonOnOrBefore(winterSolsticeJd);
  const nextFirst = lastNewMoonOnOrBefore(nextWinterSolsticeJd);

  const starts: NewMoonInstant[] = [];
  for (let k = first.lunation; k <= nextFirst.lunation + 1; k += 1) {
    const instant = newMoonInstant(k);
    starts.push(instant);
    if (instant.lunation >= nextFirst.lunation) break;
  }

  const majorTermDates = [
    ...majorSolarTermsOfYear(cycleYear),
    ...majorSolarTermsOfYear(cycleYear + 1),
  ]
    .map((instant) => instant.dateString)
    .sort();

  const months: LunarMonth[] = [];
  for (let i = 0; i < starts.length - 1; i += 1) {
    const start = starts[i];
    const end = starts[i + 1];
    const hasMajorTerm = majorTermDates.some(
      (dateString) => dateString >= start.dateString && dateString < end.dateString,
    );
    months.push({
      number: 0,
      isLeap: false,
      name: "",
      startDateString: start.dateString,
      startDayNumber: start.dayNumber,
      hasMajorTerm,
    });
  }

  const isLeapCycle = months.length === 13;
  let leapIndex = -1;
  if (isLeapCycle) {
    for (let i = 1; i < months.length; i += 1) {
      if (!months[i].hasMajorTerm) {
        leapIndex = i;
        break;
      }
    }
  }

  return months.map((month, index) => {
    let effectiveIndex = index;
    let isLeap = false;
    if (leapIndex >= 0) {
      if (index === leapIndex) {
        isLeap = true;
        effectiveIndex = leapIndex - 1;
      } else if (index > leapIndex) {
        effectiveIndex = index - 1;
      }
    }
    const number = ((10 + effectiveIndex) % 12) + 1;
    return {
      ...month,
      number,
      isLeap,
      name: `${isLeap ? "闰" : ""}${MONTH_NAMES[number]}`,
    };
  });
}

/** 北京时刻所在的那一轮农历（以冬至公历年标识）。 */
export function lunarCycleYearForJd(jd: number): number {
  const target = beijingDateFromJulianDay(jd);
  const currentYear = target.year;
  const m11ThisYear = lastNewMoonOnOrBefore(jdFromJde(solarTermJde(currentYear, 270)));
  return target.dateString >= m11ThisYear.dateString ? currentYear : currentYear - 1;
}

export function lunarDateFromJd(jd: number): LunarDate {
  const target = beijingDateFromJulianDay(jd);
  const cycleYear = lunarCycleYearForJd(jd);
  const months = lunarCycleCached(cycleYear);

  const monthIndex = months.findIndex(
    (month, index) =>
      target.dateString >= month.startDateString &&
      (index === months.length - 1 || target.dateString < months[index + 1].startDateString),
  );
  const safeIndex = monthIndex >= 0 ? monthIndex : months.length - 1;
  const month = months[safeIndex];

  const day = beijingDayNumber(jd) - month.startDayNumber + 1;
  const safeDay = Math.min(Math.max(day, 1), 30);
  const lunarYear = month.number >= 11 ? cycleYear : cycleYear + 1;

  return {
    year: lunarYear,
    month: month.number,
    isLeapMonth: month.isLeap,
    day: safeDay,
    monthName: month.name,
    dayName: DAY_NAMES[safeDay],
    displayName: `${chineseYearName(lunarYear)}年${month.name}${DAY_NAMES[safeDay]}`,
  };
}

/** 农历年的下一轮月序缓存的上限：只是避免一次请求里重复构建同一轮。 */
const cycleCache = new Map<number, LunarMonth[]>();

export function lunarCycleCached(cycleYear: number): LunarMonth[] {
  const cached = cycleCache.get(cycleYear);
  if (cached) return cached;
  const built = buildLunarCycle(cycleYear);
  if (cycleCache.size > 32) cycleCache.clear();
  cycleCache.set(cycleYear, built);
  return built;
}

export { DAY_NAMES, MONTH_NAMES };

function chineseYearName(year: number): string {
  const digits = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
  return String(year)
    .split("")
    .map((char) => digits[Number(char)] ?? char)
    .join("");
}

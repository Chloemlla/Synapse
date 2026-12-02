/**
 * 黄历查询：把内核各层组装成一份「某天发生了什么」的稳定结构。
 * 前端动画、题库变式、答辩演示都只消费这一个出口。
 */
import {
  beijingDateFromJulianDay,
  julianDayFromBeijingDate,
  jdFromJde,
  jdeFromJd,
} from "./julian";
import { dayGanzhi, shichenAt, watchAt, yearGanzhi, zodiac } from "./ganzhi";
import { lunarDateFromJd, type LunarDate } from "./lunar";
import {
  moonIllumination,
  moonPhaseAngle,
  moonPhaseJde,
  MOON_PHASE_FULL,
  MOON_PHASE_NEW,
} from "./moon";
import { surroundingSolarTerms, type SolarTermInstant } from "./solarTerms";
import { sunApparentLongitude } from "./solar";

export interface MoonMoment {
  jd: number;
  dateString: string;
  timeString: string;
}

export interface AlmanacResult {
  dateString: string;
  /** 北京时间 20:00 的观测时刻。 */
  observingTime: string;
  solarLongitude: number;
  solarTerm: {
    current: SolarTermInstant;
    next: SolarTermInstant;
    /** 节气已经过去的天数（小数）。 */
    daysSinceCurrent: number;
  };
  lunar: LunarDate & {
    yearGanzhi: string;
    zodiac: string;
  };
  moon: {
    /** 相位角 0–360：0 = 朔，180 = 望。 */
    phaseAngle: number;
    illumination: number;
    phaseName: string;
    nextNewMoon: MoonMoment;
    nextFullMoon: MoonMoment;
  };
  ganzhi: {
    day: string;
    shichen: string;
    shichenRange: string;
    watch: string;
  };
}

const PHASE_NAMES: Array<{ untilDay: number; name: string }> = [
  { untilDay: 1, name: "朔（新月）" },
  { untilDay: 6, name: "娥眉月" },
  { untilDay: 9, name: "上弦月" },
  { untilDay: 14, name: "盈凸月" },
  { untilDay: 17, name: "望（满月）" },
  { untilDay: 22, name: "亏凸月" },
  { untilDay: 25, name: "下弦月" },
  { untilDay: 29, name: "残月" },
  { untilDay: 30, name: "晦" },
];

export function moonPhaseName(lunarDay: number): string {
  return PHASE_NAMES.find((entry) => lunarDay <= entry.untilDay)?.name || "晦";
}

/** 北京日期（YYYY-MM-DD）→ 当天 20:00 的 UTC 儒略日。 */
export function observingJdForDateString(dateString: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateString);
  if (!match) throw new Error(`日期格式应为 YYYY-MM-DD：${dateString}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidCivilDate(year, month, day)) throw new Error(`无效日期：${dateString}`);
  return julianDayFromBeijingDate(year, month, day) + 20 / 24;
}

export function isValidCivilDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1900 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day >= 1 && day <= daysInMonth;
}

export function formatJdInstant(jd: number): MoonMoment {
  const beijing = beijingDateFromJulianDay(jd);
  return {
    jd,
    dateString: beijing.dateString,
    timeString: `${String(beijing.hour).padStart(2, "0")}:${String(beijing.minute).padStart(2, "0")}`,
  };
}

function nextMoonPhase(jd: number, phase: number): MoonMoment {
  const approximate = (jd - 2451550.09766) / 29.530588861;
  const base = Math.floor(approximate) - 1;
  let best: number | null = null;
  for (let k = base; k <= base + 4; k += 1) {
    const instant = jdFromJde(moonPhaseJde(k, phase));
    if (instant > jd && (best === null || instant < best)) best = instant;
  }
  return formatJdInstant(best ?? jd);
}

/** 按北京日期查询当天天象（默认取 20:00 观测时刻）。 */
export function almanacForDateString(dateString: string): AlmanacResult {
  return almanacForJd(observingJdForDateString(dateString));
}

export function almanacForJd(jd: number): AlmanacResult {
  const observing = beijingDateFromJulianDay(jd);
  const lunar = lunarDateFromJd(jd);
  const { current, next } = surroundingSolarTerms(jd);
  const jde = jdeFromJd(jd);
  const phaseAngle = moonPhaseAngle(jde);
  const shichen = shichenAt(jd);
  const watch = watchAt(jd);

  return {
    dateString: observing.dateString,
    observingTime: `${String(observing.hour).padStart(2, "0")}:${String(observing.minute).padStart(2, "0")}`,
    solarLongitude: sunApparentLongitude(jde),
    solarTerm: {
      current,
      next,
      daysSinceCurrent: jd - current.jd,
    },
    lunar: {
      ...lunar,
      yearGanzhi: yearGanzhi(lunar.year),
      zodiac: zodiac(lunar.year),
    },
    moon: {
      phaseAngle,
      illumination: moonIllumination(jde),
      phaseName: moonPhaseName(lunar.day),
      nextNewMoon: nextMoonPhase(jd, MOON_PHASE_NEW),
      nextFullMoon: nextMoonPhase(jd, MOON_PHASE_FULL),
    },
    ganzhi: {
      day: dayGanzhi(jd),
      shichen: shichen.name,
      shichenRange: `${String(shichen.startHour).padStart(2, "0")}:00–${String(shichen.endHour).padStart(2, "0")}:00`,
      watch: watch.name,
    },
  };
}

/** 今天（北京时区）的天象。 */
export function almanacToday(now: Date = new Date()): AlmanacResult {
  const beijing = new Date(now.getTime() + 8 * 3600 * 1000);
  const dateString = `${beijing.getUTCFullYear()}-${String(beijing.getUTCMonth() + 1).padStart(2, "0")}-${String(
    beijing.getUTCDate(),
  ).padStart(2, "0")}`;
  return almanacForDateString(dateString);
}

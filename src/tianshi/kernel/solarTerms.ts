/**
 * 二十四节气（定气）
 *
 * 定义：太阳视黄经每 15° 一个节气，春分 0°、夏至 90°、秋分 180°、冬至 270°。
 * 黄经为偶数的 12 个是「中气」，奇数为「节气」——闰月规则只认中气，别混用。
 *
 * 求根从「公历年 + 角度」的近似日期出发，用太阳黄经的平均日变化率作牛顿步，
 * 因为黄经与时间是近似线性关系，8 次迭代内必然收敛到 1e-7°。
 */
import {
  beijingDateFromJulianDay,
  jdFromJde,
  julianDayFromCalendar,
  jdeFromJd,
} from "./julian";
import { solveSolarLongitudeJde } from "./solar";

export interface SolarTermDefinition {
  name: string;
  /** 太阳视黄经（度）。 */
  angle: number;
  /** 中气 = 黄经为 30° 的整数倍。 */
  isMajor: boolean;
}

/** 按黄经从春分起排列；索引 i 对应角度 i×15°。 */
export const SOLAR_TERMS: SolarTermDefinition[] = [
  { name: "春分", angle: 0, isMajor: true },
  { name: "清明", angle: 15, isMajor: false },
  { name: "谷雨", angle: 30, isMajor: true },
  { name: "立夏", angle: 45, isMajor: false },
  { name: "小满", angle: 60, isMajor: true },
  { name: "芒种", angle: 75, isMajor: false },
  { name: "夏至", angle: 90, isMajor: true },
  { name: "小暑", angle: 105, isMajor: false },
  { name: "大暑", angle: 120, isMajor: true },
  { name: "立秋", angle: 135, isMajor: false },
  { name: "处暑", angle: 150, isMajor: true },
  { name: "白露", angle: 165, isMajor: false },
  { name: "秋分", angle: 180, isMajor: true },
  { name: "寒露", angle: 195, isMajor: false },
  { name: "霜降", angle: 210, isMajor: true },
  { name: "立冬", angle: 225, isMajor: false },
  { name: "小雪", angle: 240, isMajor: true },
  { name: "大雪", angle: 255, isMajor: false },
  { name: "冬至", angle: 270, isMajor: true },
  { name: "小寒", angle: 285, isMajor: false },
  { name: "大寒", angle: 300, isMajor: true },
  { name: "立春", angle: 315, isMajor: false },
  { name: "雨水", angle: 330, isMajor: true },
  { name: "惊蛰", angle: 345, isMajor: false },
];

const TERM_BY_ANGLE = new Map<number, SolarTermDefinition>(
  SOLAR_TERMS.map((term) => [term.angle, term]),
);

export interface SolarTermInstant {
  term: SolarTermDefinition;
  /** UTC 儒略日。 */
  jd: number;
  /** 北京民用日期 `YYYY-MM-DD`。 */
  dateString: string;
  /** 北京时刻，`HH:mm`。 */
  timeString: string;
}

/**
 * 指定公历年里、指定黄经的节气时刻（JDE）。
 *
 * 种子取「公历 1 月 1 日 + (angle+80)/360×回归年」：春分（0°）落在 3 月下旬，
 * 小寒（285°）落在 1 月初，冬至（270°）落在 12 月下旬，覆盖同一公历年内的 24 个节气。
 */
export function solarTermJde(year: number, angle: number): number {
  const yearStartJd = julianDayFromCalendar({ year, month: 1, day: 1 });
  const offsetDegrees = (((angle + 80) % 360) + 360) % 360;
  const seedJde = jdeFromJd(yearStartJd) + (offsetDegrees / 360) * 365.2422;
  return solveSolarLongitudeJde(angle, seedJde);
}

export function solarTermInstant(year: number, angle: number): SolarTermInstant {
  const jd = jdFromJde(solarTermJde(year, angle));
  const beijing = beijingDateFromJulianDay(jd);
  const term = TERM_BY_ANGLE.get(angle);
  if (!term) throw new Error(`未知节气黄经: ${angle}`);
  return {
    term,
    jd,
    dateString: beijing.dateString,
    timeString: `${String(beijing.hour).padStart(2, "0")}:${String(beijing.minute).padStart(2, "0")}`,
  };
}

/** 某个公历年内的全部 24 个节气，按时间升序。 */
export function solarTermsOfYear(year: number): SolarTermInstant[] {
  return SOLAR_TERMS.map((term) => solarTermInstant(year, term.angle)).sort((a, b) => a.jd - b.jd);
}

/**
 * 给定时刻所在的节气区间。
 * 返回「已过的最近一个节气」与「下一个节气」；早于当年小寒时会回看上一年。
 */
export function surroundingSolarTerms(jd: number): {
  current: SolarTermInstant;
  next: SolarTermInstant;
} {
  const year = beijingDateFromJulianDay(jd).year;
  const candidates = [...solarTermsOfYear(year - 1), ...solarTermsOfYear(year), ...solarTermsOfYear(year + 1)].sort(
    (a, b) => a.jd - b.jd,
  );

  let current = candidates[0];
  let next = candidates[candidates.length - 1];
  for (let i = 0; i < candidates.length; i += 1) {
    if (candidates[i].jd <= jd) {
      current = candidates[i];
      next = candidates[i + 1] || candidates[i];
    } else {
      break;
    }
  }
  return { current, next };
}

/** 某个公历年里全部中气时刻（黄经 30° 的整数倍）。 */
export function majorSolarTermsOfYear(year: number): SolarTermInstant[] {
  return SOLAR_TERMS.filter((term) => term.isMajor).map((term) => solarTermInstant(year, term.angle));
}

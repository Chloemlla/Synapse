/**
 * 「天时」天文历法内核 · 时间基准层
 *
 * 约定（全内核统一，别在别处另立一套）：
 * - 对外暴露的历法时刻一律是 **UTC 儒略日**（JD），与 `Date` 无关，避免宿主时区漂移；
 * - 动力学计算用 **力学时儒略日**（JDE = JD + ΔT/86400），ΔT 见 `deltaTSeconds()`；
 * - 「哪一天」一律按**北京时间（东经 120°，UTC+8）**的民用日判定，与 GB/T 33661 一致。
 */

/** UTC 儒略日与 Unix 纪元（1970-01-01T00:00:00Z）的差。 */
export const JD_UNIX_EPOCH = 2440587.5;

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

export interface CalendarFields {
  year: number;
  month: number;
  day: number;
  hour?: number;
  minute?: number;
  second?: number;
}

export interface BeijingDate {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** `YYYY-MM-DD`，只表示北京民用日，用于同日比较。 */
  dateString: string;
}

/** 公历（或儒略历）日期 → UTC 儒略日。1582-10-15 之前自动按儒略历处理。 */
export function julianDayFromCalendar(input: CalendarFields): number {
  let year = input.year;
  let month = input.month;
  const day = input.day + ((input.hour || 0) + (input.minute || 0) / 60 + (input.second || 0) / 3600) / 24;

  if (month <= 2) {
    year -= 1;
    month += 12;
  }

  const isGregorian = isGregorianDate(input.year, input.month, input.day);
  const century = Math.floor(year / 100);
  const correction = isGregorian ? 2 - century + Math.floor(century / 4) : 0;

  return (
    Math.floor(365.25 * (year + 4716)) +
    Math.floor(30.6001 * (month + 1)) +
    day +
    correction -
    1524.5
  );
}

function isGregorianDate(year: number, month: number, day: number): boolean {
  if (year > 1582) return true;
  if (year < 1582) return false;
  if (month > 10) return true;
  if (month < 10) return false;
  return day >= 15;
}

/** UTC 儒略日 → 北京民用日期（含时分秒）。 */
export function beijingDateFromJulianDay(jd: number): BeijingDate {
  const ms = (jd - JD_UNIX_EPOCH) * 86400000 + BEIJING_OFFSET_MS;
  const date = new Date(ms);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  return {
    year,
    month,
    day,
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
    second: date.getUTCSeconds(),
    dateString: `${pad4(year)}-${pad2(month)}-${pad2(day)}`,
  };
}

/** 北京民用日期字符串 → 当天北京 0 点的 UTC 儒略日。 */
export function julianDayFromBeijingDate(year: number, month: number, day: number): number {
  return julianDayFromCalendar({ year, month, day }) - 8 / 24;
}

/** 北京民用日序号（整数，便于做天数差）。 */
export function beijingDayNumber(jd: number): number {
  return Math.floor(jd + 0.5 + 8 / 24);
}

export function beijingDateString(year: number, month: number, day: number): string {
  return `${pad4(year)}-${pad2(month)}-${pad2(day)}`;
}

/**
 * ΔT = TT − UT（秒）。用到 2150 年为止的 Espenak & Meeus 分段多项式；
 * 1900–2150 之外的区间只保证量级正确——本内核的对外承诺区间本来就是 1900–2100。
 */
export function deltaTSeconds(year: number): number {
  if (year >= 2005 && year < 2050) {
    const t = year - 2000;
    return 62.92 + 0.32217 * t + 0.005589 * t * t;
  }
  if (year >= 1986 && year < 2005) {
    const t = year - 2000;
    return (
      63.86 +
      0.3345 * t -
      0.060374 * t * t +
      0.0017275 * t * t * t +
      0.000651814 * Math.pow(t, 4) +
      0.00002373599 * Math.pow(t, 5)
    );
  }
  if (year >= 1961 && year < 1986) {
    const t = year - 1975;
    return 45.45 + 1.067 * t - (t * t) / 260 - (t * t * t) / 718;
  }
  if (year >= 1941 && year < 1961) {
    const t = year - 1950;
    return 29.07 + 0.407 * t - (t * t) / 233 + (t * t * t) / 2547;
  }
  if (year >= 1920 && year < 1941) {
    const t = year - 1920;
    return 21.2 + 0.84493 * t - 0.0761 * t * t + 0.0020936 * t * t * t;
  }
  if (year >= 1900 && year < 1920) {
    const t = year - 1900;
    return -2.79 + 1.494119 * t - 0.0598939 * t * t + 0.0061966 * Math.pow(t, 3) - 0.000197 * Math.pow(t, 4);
  }
  const u = (year - 1820) / 100;
  return -20 + 32 * u * u;
}

/** UTC 儒略日 → 力学时儒略日。 */
export function jdeFromJd(jd: number): number {
  const year = beijingDateFromJulianDay(jd).year;
  return jd + deltaTSeconds(year) / 86400;
}

/** 力学时儒略日 → UTC 儒略日。 */
export function jdFromJde(jde: number): number {
  // ΔT 对年份不敏感（一年内变化 < 1 秒），用两次迭代足够。
  let year = 2000;
  let jd = jde;
  for (let i = 0; i < 2; i += 1) {
    year = beijingDateFromJulianDay(jd).year;
    jd = jde - deltaTSeconds(year) / 86400;
  }
  return jd;
}

/** 角度归一到 [0, 360)。 */
export function normalizeDegrees(value: number): number {
  const wrapped = value % 360;
  return wrapped < 0 ? wrapped + 360 : wrapped;
}

/** 角度差归一到 (-180, 180]，用于求根时跨越 0/360 边界。 */
export function normalizeSignedDegrees(value: number): number {
  const wrapped = normalizeDegrees(value);
  return wrapped > 180 ? wrapped - 360 : wrapped;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function pad4(value: number): string {
  return String(value).padStart(4, "0");
}

/**
 * 干支、十二时辰与更鼓
 *
 * 这里刻意把两种并行体系都返回，不做「哪个才对」的判断：
 * - 生肖/干支年：民俗与农历以正月初一为岁首，四柱命理以立春为界；
 * - 子时：23:00–01:00 跨日，命理里有「早子/晚子」换日口径。
 *
 * 题库里凡是涉及这两处的题都标成「口径题」：考的是知不知道有两种口径，而不是判对错。
 */
import { beijingDateFromJulianDay, beijingDayNumber } from "./julian";

export const STEMS = ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸"];
export const BRANCHES = ["子", "丑", "寅", "卯", "辰", "巳", "午", "未", "申", "酉", "戌", "亥"];

export const SHICHEN = [
  { branch: "子", name: "子时", startHour: 23, endHour: 1 },
  { branch: "丑", name: "丑时", startHour: 1, endHour: 3 },
  { branch: "寅", name: "寅时", startHour: 3, endHour: 5 },
  { branch: "卯", name: "卯时", startHour: 5, endHour: 7 },
  { branch: "辰", name: "辰时", startHour: 7, endHour: 9 },
  { branch: "巳", name: "巳时", startHour: 9, endHour: 11 },
  { branch: "午", name: "午时", startHour: 11, endHour: 13 },
  { branch: "未", name: "未时", startHour: 13, endHour: 15 },
  { branch: "申", name: "申时", startHour: 15, endHour: 17 },
  { branch: "酉", name: "酉时", startHour: 17, endHour: 19 },
  { branch: "戌", name: "戌时", startHour: 19, endHour: 21 },
  { branch: "亥", name: "亥时", startHour: 21, endHour: 23 },
];

export const WATCHES = [
  { name: "一更", startHour: 19, endHour: 21 },
  { name: "二更", startHour: 21, endHour: 23 },
  { name: "三更", startHour: 23, endHour: 1 },
  { name: "四更", startHour: 1, endHour: 3 },
  { name: "五更", startHour: 3, endHour: 5 },
];

/** 六十甲子序号（0 = 甲子），入参为 UTC 儒略日。以 2000-01-01 为戊午日校准。 */
export function daySexagenaryIndex(jd: number): number {
  const jdn = beijingDayNumber(jd);
  return ((jdn + 49) % 60 + 60) % 60;
}

export function sexagenaryName(index: number): string {
  const normalized = ((index % 60) + 60) % 60;
  return `${STEMS[normalized % 10]}${BRANCHES[normalized % 12]}`;
}

export function dayGanzhi(jd: number): string {
  return sexagenaryName(daySexagenaryIndex(jd));
}

/** 干支年：以农历年（正月初一换年）为口径，返回 60 甲子中的名称。 */
export function yearGanzhi(lunarYear: number): string {
  return sexagenaryName(lunarYear - 4);
}

/** 生肖：与农历年同口径（立春换年生肖的口径见题库的口径题）。 */
export function zodiac(lunarYear: number): string {
  const animals = ["鼠", "牛", "虎", "兔", "龙", "蛇", "马", "羊", "猴", "鸡", "狗", "猪"];
  return animals[((lunarYear - 4) % 12 + 12) % 12];
}

export function shichenAt(jd: number): { name: string; branch: string; startHour: number; endHour: number } {
  const hour = beijingDateFromJulianDay(jd).hour;
  const slot = SHICHEN.find((item) => (item.startHour < item.endHour
    ? hour >= item.startHour && hour < item.endHour
    : hour >= item.startHour || hour < item.endHour));
  return slot || SHICHEN[0];
}

export function watchAt(jd: number): { name: string; startHour: number; endHour: number } {
  const hour = beijingDateFromJulianDay(jd).hour;
  const slot = WATCHES.find((item) => (item.startHour < item.endHour
    ? hour >= item.startHour && hour < item.endHour
    : hour >= item.startHour || hour < item.endHour));
  return slot || WATCHES[0];
}

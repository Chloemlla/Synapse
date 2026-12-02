/**
 * 动画数据装配：前端每一种动画都只消费这里给出的数值，自己不做天文计算。
 *
 * 为什么放在服务端：答辩时要能「改一个日期，整套动画跟着变」。如果前端自己算，
 * 就变成了第二个事实源，迟早与判分用的内核不一致。这里所有字段都是内核的派生量。
 */
import {
  beijingDateFromJulianDay,
  jdFromJde,
  julianDayFromBeijingDate,
  moonIllumination,
  moonPhaseAngle,
  moonPhaseJde,
  MOON_PHASE_NEW,
  solarTermInstant,
  solarTermsOfYear,
  sunApparentLongitude,
  lunarDateFromJd,
  SHICHEN,
  WATCHES,
  beijingDayNumber,
  lunarCycleCached,
} from "../kernel";
import type { LunarDate } from "../kernel";

export interface LunarMonthDay {
  dateString: string;
  day: number;
  phaseAngle: number;
  illumination: number;
  isToday: boolean;
}

export interface TidePoint {
  hour: number;
  /** 相对米数的示意值（不是绝对潮高，只用于画出大小潮的相对差）。 */
  level: number;
}

export interface StageBundle {
  dateString: string;
  /** 当前月相角与照亮比例。 */
  moon: { phaseAngle: number; illumination: number; phaseName: string };
  /** 当月逐日：从初一到月末，每天 20:00 的月相。 */
  lunarMonth: {
    monthName: string;
    isLeapMonth: boolean;
    days: LunarMonthDay[];
    todayIndex: number;
  };
  /** 逐日相位序列（供「月相条」与潮汐包络共用）。 */
  tides: {
    points: TidePoint[];
    springNeap: "spring" | "neap" | "normal";
    springNeapLabel: string;
    amplitude: number;
  };
  /** 十二时辰环：当前时辰 + 五更。 */
  shichen: {
    currentIndex: number;
    hour: number;
    items: Array<{ name: string; branch: string; startHour: number; endHour: number; isCurrent: boolean }>;
    watches: Array<{ name: string; startHour: number; endHour: number; isCurrent: boolean }>;
    dayGanzhi: string;
    lunarDay: LunarDate;
  };
  /** 当年二十四节气（环上全部 24 个名字与日期）。 */
  solarTerms: Array<{
    name: string;
    angle: number;
    isMajor: boolean;
    dateString: string;
    timeString: string;
    isCurrent: boolean;
    isNext: boolean;
  }>;
  solarLongitude: number;
  /** 北斗：季节象限（0 春 / 90 夏 / 180 秋 / 270 冬）。 */
  dipper: { seasonAngle: number; seasonLabel: string; season: "spring" | "summer" | "autumn" | "winter" };
  /** 圭表：当年冬至/夏至的日期与正午影长示意比。 */
  gnomon: { winterSolsticeDate: string; summerSolsticeDate: string; ratio: number };
  /** 农历年长度信息（平年 12 个月 / 闰年 13 个月）。 */
  lunarYear: { isLeapYear: boolean; months: number; days: number };
}

const SEASON_LABEL: Record<StageBundle["dipper"]["season"], string> = {
  spring: "斗柄东指，天下皆春",
  summer: "斗柄南指，天下皆夏",
  autumn: "斗柄西指，天下皆秋",
  winter: "斗柄北指，天下皆冬",
};

/**
 * 潮汐模型：朔望大潮、上下弦小潮。
 * 振幅包络 A = 0.5 + 0.5·|cos(相位角)|，在朔（0°）与望（180°）最大、上下弦最小；
 * 半日潮周期取 12.42 小时（一个太阴日两次高潮）。这是教学示意模型，不用于实际潮汐预报。
 */
function buildTides(phaseAngle: number): StageBundle["tides"] {
  const amplitude = 0.5 + 0.5 * Math.abs(Math.cos((phaseAngle * Math.PI) / 180));
  const points: TidePoint[] = [];
  for (let hour = 0; hour < 24; hour += 1) {
    // 两次高潮间隔约 12.42 小时；相位偏移让高潮时刻随日期推移。
    const level = amplitude * Math.cos((2 * Math.PI * (hour + 1.2)) / 12.42);
    points.push({ hour, level: Number(level.toFixed(4)) });
  }

  const distanceToSpring = Math.min(
    Math.abs(phaseAngle - 0),
    Math.abs(phaseAngle - 180),
    Math.abs(phaseAngle - 360),
  );
  const springNeap: StageBundle["tides"]["springNeap"] =
    distanceToSpring <= 30 ? "spring" : Math.abs(phaseAngle - 90) <= 20 || Math.abs(phaseAngle - 270) <= 20 ? "neap" : "normal";

  return {
    points,
    springNeap,
    springNeapLabel:
      springNeap === "spring" ? "朔望大潮" : springNeap === "neap" ? "上下弦小潮" : "中潮（介于大小潮之间）",
    amplitude: Number(amplitude.toFixed(4)),
  };
}

/** 当月逐日相位：从初一到月末，每天北京 20:00 的月相。 */
function buildLunarMonth(jd: number): StageBundle["lunarMonth"] {
  const lunar = lunarDateFromJd(jd);
  const todayNumber = beijingDayNumber(jd);

  // 先把日期退到初一，再逐日前进，直到农历月份变化。
  let cursor = jd - (lunar.day - 1);

  const days: LunarMonthDay[] = [];
  for (let guard = 0; guard < 31; guard += 1) {
    const current = lunarDateFromJd(cursor);
    if (current.month !== lunar.month || current.isLeapMonth !== lunar.isLeapMonth || current.year !== lunar.year) break;
    const observing = julianDayFromBeijingDate(
      beijingDateFromJulianDay(cursor).year,
      beijingDateFromJulianDay(cursor).month,
      beijingDateFromJulianDay(cursor).day,
    ) + 20 / 24;
    const phaseAngle = moonPhaseAngle(jdFromJde(observing));
    days.push({
      dateString: beijingDateFromJulianDay(observing).dateString,
      day: current.day,
      phaseAngle,
      illumination: moonIllumination(jdFromJde(observing)),
      isToday: beijingDayNumber(observing) === todayNumber,
    });
    cursor += 1;
  }

  const todayIndex = days.findIndex((day) => day.isToday);

  return {
    monthName: lunar.monthName,
    isLeapMonth: lunar.isLeapMonth,
    days,
    todayIndex: todayIndex >= 0 ? todayIndex : 0,
  };
}

function buildShichen(jd: number): StageBundle["shichen"] {
  const beijing = beijingDateFromJulianDay(jd);
  const hour = beijing.hour;
  const lunarDay = lunarDateFromJd(jd);

  const items = SHICHEN.map((slot) => ({
    ...slot,
    isCurrent:
      slot.startHour < slot.endHour
        ? hour >= slot.startHour && hour < slot.endHour
        : hour >= slot.startHour || hour < slot.endHour,
  }));

  const watches = WATCHES.map((watch) => ({
    ...watch,
    isCurrent:
      watch.startHour < watch.endHour
        ? hour >= watch.startHour && hour < watch.endHour
        : hour >= watch.startHour || hour < watch.endHour,
  }));

  return {
    currentIndex: Math.max(0, items.findIndex((item) => item.isCurrent)),
    hour,
    items,
    watches,
    dayGanzhi: dayGanzhiOf(jd),
    lunarDay,
  };
}

/** 与 kernel/ganzhi 的日干支同算法；这里单独取用避免把整个模块搬进来。 */
function dayGanzhiOf(jd: number): string {
  const stems = ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸"];
  const branches = ["子", "丑", "寅", "卯", "辰", "巳", "午", "未", "申", "酉", "戌", "亥"];
  const index = (((beijingDayNumber(jd) + 49) % 60) + 60) % 60;
  return `${stems[index % 10]}${branches[index % 12]}`;
}

export function buildStageBundle(jd: number): StageBundle {
  const beijing = beijingDateFromJulianDay(jd);
  const lunar = lunarDateFromJd(jd);
  const phaseAngle = moonPhaseAngle(jdFromJde(jd));
  const illumination = moonIllumination(jdFromJde(jd));
  const solarLongitude = sunApparentLongitude(jdFromJde(jd));

  const yearTerms = solarTermsOfYear(beijing.year);
  const currentTermAngle = [...yearTerms].reverse().find((term) => term.jd <= jd)?.term.angle;
  const nextTerm = yearTerms.find((term) => term.jd > jd);

  const solarTerms = yearTerms.map((term) => ({
    name: term.term.name,
    angle: term.term.angle,
    isMajor: term.term.isMajor,
    dateString: term.dateString,
    timeString: term.timeString,
    isCurrent: term.term.angle === currentTermAngle,
    isNext: term.term.angle === nextTerm?.term.angle,
  }));

  // 季节按太阳黄经：0–90 春、90–180 夏、180–270 秋、270–360 冬。
  const normalized = ((solarLongitude % 360) + 360) % 360;
  const season: StageBundle["dipper"]["season"] =
    normalized < 90 ? "spring" : normalized < 180 ? "summer" : normalized < 270 ? "autumn" : "winter";

  const winter = solarTermInstant(beijing.year, 270);
  const summer = solarTermInstant(beijing.year, 90);
  const distanceFromSummer = Math.min(Math.abs(normalized - 90), 360 - Math.abs(normalized - 90));

  return {
    dateString: beijing.dateString,
    moon: { phaseAngle, illumination, phaseName: phaseNameOf(lunar.day) },
    lunarMonth: buildLunarMonth(jd),
    tides: buildTides(phaseAngle),
    shichen: buildShichen(jd),
    solarTerms,
    solarLongitude,
    dipper: { seasonAngle: normalized, seasonLabel: SEASON_LABEL[season], season },
    gnomon: {
      winterSolsticeDate: winter.dateString,
      summerSolsticeDate: summer.dateString,
      ratio: 0.45 + Math.min(distanceFromSummer / 180, 1) * 1.95,
    },
    lunarYear: lunarYearLength(lunar.year),
  };
}

/**
 * 农历年的月数：把前后两轮「冬至起算」的月序按归属年份数一遍。
 * 十一月/十二月属本轮年份，正月至十月属下一年——这样闰月落在哪一侧都能算对。
 */
function lunarYearLength(year: number): { isLeapYear: boolean; months: number; days: number } {
  let months = 0;
  for (const cycleYear of [year - 1, year]) {
    const cycle = lunarCycleCached(cycleYear);
    for (const month of cycle) {
      const belongsTo = month.number >= 11 ? cycleYear : cycleYear + 1;
      if (belongsTo === year) months += 1;
    }
  }
  return { isLeapYear: months === 13, months, days: months === 13 ? 384 : 354 };
}

function phaseNameOf(lunarDay: number): string {
  const table: Array<{ until: number; name: string }> = [
    { until: 1, name: "朔（新月）" },
    { until: 6, name: "娥眉月" },
    { until: 9, name: "上弦月" },
    { until: 14, name: "盈凸月" },
    { until: 17, name: "望（满月）" },
    { until: 22, name: "亏凸月" },
    { until: 25, name: "下弦月" },
    { until: 29, name: "残月" },
    { until: 30, name: "晦" },
  ];
  return table.find((entry) => lunarDay <= entry.until)?.name || "晦";
}

/** 下一个朔望时刻（供月相进度条标注）。 */
export function upcomingPhases(jd: number): Array<{ kind: "new" | "full"; dateString: string }> {
  const approximate = Math.floor((jd - 2451550.09766) / 29.530588861) - 1;
  const results: Array<{ kind: "new" | "full"; dateString: string }> = [];
  for (const [kind, phase] of [
    ["new", 0],
    ["full", 0.5],
  ] as const) {
    for (let k = approximate; k <= approximate + 4; k += 1) {
      const instant = jdFromJde(moonPhaseJde(k, phase));
      if (instant > jd) {
        results.push({ kind, dateString: beijingDateFromJulianDay(instant).dateString });
        break;
      }
    }
  }
  return results;
}

export { MOON_PHASE_NEW };

/**
 * 月相与月球黄经
 *
 * 两套算法各司其职，不要混用：
 * - `newMoonJde` / `fullMoonJde` / 上下弦：Meeus 第 49 章「真实月相」，精度约 1 分钟，
 *   用来定「初一是哪天」「望在哪天」；
 * - `moonEclipticLongitude`：Meeus 第 47 章截断级数，精度约 0.2°，只用于**相位角与照亮比例**
 *   （画月相盘、算光照），它的误差对「圆不圆」的观感没有影响。
 *
 * 农历日期必须用第 49 章的朔时刻，不能用「月龄×29.53」推算。
 */
import { normalizeDegrees } from "./julian";
import { sunApparentLongitude } from "./solar";

const DEG = Math.PI / 180;
const SYNODIC_MONTH = 29.530588861;
const NEW_MOON_EPOCH_JDE = 2451550.09766;

function sinDeg(degrees: number): number {
  return Math.sin(degrees * DEG);
}

function cosDeg(degrees: number): number {
  return Math.cos(degrees * DEG);
}

export const MOON_PHASE_NEW = 0;
export const MOON_PHASE_FIRST_QUARTER = 0.25;
export const MOON_PHASE_FULL = 0.5;
export const MOON_PHASE_LAST_QUARTER = 0.75;

export type MoonPhaseKind = "new" | "first-quarter" | "full" | "last-quarter";

/** 某一朔望周期序号 k 的月相时刻（JDE）。phase 取 0 / 0.25 / 0.5 / 0.75。 */
export function moonPhaseJde(k: number, phase: number): number {
  // 非朔相位把 k 加上 0.25 / 0.5 / 0.75：平均相位时刻与全部周期项都用这个「分数 k」。
  const kk = k + phase;
  const t = kk / 1236.85;
  const t2 = t * t;
  const t3 = t2 * t;
  const t4 = t3 * t;

  let jde =
    NEW_MOON_EPOCH_JDE +
    SYNODIC_MONTH * kk +
    0.00015437 * t2 -
    0.00000015 * t3 +
    0.00000000073 * t4;

  const e = 1 - 0.002516 * t - 0.0000074 * t2;
  const m = 2.5534 + 29.1053567 * kk - 0.0000014 * t2 - 0.00000011 * t3;
  const mp = 201.5643 + 385.81693528 * kk + 0.0107582 * t2 + 0.00001238 * t3 - 0.000000058 * t4;
  const f = 160.7108 + 390.67050284 * kk - 0.0016118 * t2 - 0.00000227 * t3 + 0.000000011 * t4;
  const omega = 124.7746 - 1.56375588 * kk + 0.0020672 * t2 + 0.00000215 * t3;

  if (phase === MOON_PHASE_NEW) {
    jde += newMoonCorrections(e, m, mp, f, omega);
  } else if (phase === MOON_PHASE_FULL) {
    jde += fullMoonCorrections(e, m, mp, f, omega);
  } else {
    const quarter = quarterCorrections(e, m, mp, f, omega);
    const w =
      0.00306 -
      0.00038 * e * cosDeg(m) +
      0.00026 * cosDeg(mp) -
      0.00002 * cosDeg(mp - m) +
      0.00002 * cosDeg(mp + m) +
      0.00002 * cosDeg(2 * f);
    jde += phase === MOON_PHASE_FIRST_QUARTER ? quarter + w : quarter - w;
  }

  return jde + planetaryCorrections(kk);
}

function newMoonCorrections(e: number, m: number, mp: number, f: number, omega: number): number {
  return (
    -0.4072 * sinDeg(mp) +
    0.17241 * e * sinDeg(m) +
    0.01608 * sinDeg(2 * mp) +
    0.01039 * sinDeg(2 * f) +
    0.00739 * e * sinDeg(mp - m) -
    0.00514 * e * sinDeg(mp + m) +
    0.00208 * e * e * sinDeg(2 * m) -
    0.00111 * sinDeg(mp - 2 * f) -
    0.00057 * sinDeg(mp + 2 * f) +
    0.00056 * e * sinDeg(2 * mp + m) -
    0.00042 * sinDeg(3 * mp) +
    0.00042 * e * sinDeg(m + 2 * f) +
    0.00038 * e * sinDeg(m - 2 * f) -
    0.00024 * e * sinDeg(2 * mp - m) -
    0.00017 * sinDeg(omega) -
    0.00007 * sinDeg(mp + 2 * m) +
    0.00004 * sinDeg(2 * mp - 2 * f) +
    0.00004 * sinDeg(3 * m) +
    0.00003 * sinDeg(mp + m - 2 * f) +
    0.00003 * sinDeg(2 * mp + 2 * f) -
    0.00003 * sinDeg(mp + m + 2 * f) +
    0.00003 * sinDeg(mp - m + 2 * f) -
    0.00002 * sinDeg(mp - m - 2 * f) -
    0.00002 * sinDeg(3 * mp + m) +
    0.00002 * sinDeg(4 * mp)
  );
}

function fullMoonCorrections(e: number, m: number, mp: number, f: number, omega: number): number {
  return (
    -0.40614 * sinDeg(mp) +
    0.17302 * e * sinDeg(m) +
    0.01614 * sinDeg(2 * mp) +
    0.01043 * sinDeg(2 * f) +
    0.00734 * e * sinDeg(mp - m) -
    0.00515 * e * sinDeg(mp + m) +
    0.00209 * e * e * sinDeg(2 * m) -
    0.00111 * sinDeg(mp - 2 * f) -
    0.00057 * sinDeg(mp + 2 * f) +
    0.00056 * e * sinDeg(2 * mp + m) -
    0.00042 * sinDeg(3 * mp) +
    0.00042 * e * sinDeg(m + 2 * f) +
    0.00038 * e * sinDeg(m - 2 * f) -
    0.00024 * e * sinDeg(2 * mp - m) -
    0.00017 * sinDeg(omega) -
    0.00007 * sinDeg(mp + 2 * m) +
    0.00004 * sinDeg(2 * mp - 2 * f) +
    0.00004 * sinDeg(3 * m) +
    0.00003 * sinDeg(mp + m - 2 * f) +
    0.00003 * sinDeg(2 * mp + 2 * f) -
    0.00003 * sinDeg(mp + m + 2 * f) +
    0.00003 * sinDeg(mp - m + 2 * f) -
    0.00002 * sinDeg(mp - m - 2 * f) -
    0.00002 * sinDeg(3 * mp + m) +
    0.00002 * sinDeg(4 * mp)
  );
}

function quarterCorrections(e: number, m: number, mp: number, f: number, omega: number): number {
  return (
    -0.62801 * sinDeg(mp) +
    0.17172 * e * sinDeg(m) -
    0.01183 * e * sinDeg(mp + m) +
    0.00862 * sinDeg(2 * mp) +
    0.00804 * sinDeg(2 * f) +
    0.00454 * e * sinDeg(mp - m) +
    0.00204 * e * e * sinDeg(2 * m) -
    0.0018 * sinDeg(mp - 2 * f) -
    0.0007 * sinDeg(mp + 2 * f) -
    0.0004 * sinDeg(3 * mp) -
    0.00034 * e * sinDeg(2 * mp - m) +
    0.00032 * e * sinDeg(m + 2 * f) +
    0.00032 * e * sinDeg(m - 2 * f) -
    0.00028 * e * e * sinDeg(mp + 2 * m) +
    0.00027 * e * sinDeg(2 * mp + m) -
    0.00017 * sinDeg(omega) -
    0.00005 * sinDeg(mp - m - 2 * f) +
    0.00004 * sinDeg(2 * mp + 2 * f) -
    0.00004 * sinDeg(mp + m + 2 * f) +
    0.00004 * sinDeg(mp - 2 * m) +
    0.00003 * sinDeg(mp + m - 2 * f) +
    0.00003 * sinDeg(3 * m) +
    0.00002 * sinDeg(2 * mp - 2 * f) +
    0.00002 * sinDeg(mp - m + 2 * f) -
    0.00002 * sinDeg(3 * mp + m)
  );
}

function planetaryCorrections(k: number): number {
  const a1 = 299.77 + 0.107408 * k - 0.009173 * Math.pow(k / 1236.85, 2);
  const a2 = 251.88 + 0.016321 * k;
  const a3 = 251.83 + 26.651886 * k;
  const a4 = 349.42 + 36.412478 * k;
  const a5 = 84.66 + 18.206239 * k;
  const a6 = 141.74 + 53.303771 * k;
  const a7 = 207.14 + 2.453732 * k;
  const a8 = 154.84 + 7.30686 * k;
  const a9 = 34.52 + 27.261239 * k;
  const a10 = 207.19 + 0.121824 * k;
  const a11 = 291.34 + 1.844379 * k;
  const a12 = 161.72 + 24.198154 * k;
  const a13 = 239.56 + 25.513099 * k;
  const a14 = 331.55 + 3.592518 * k;

  return (
    0.000325 * sinDeg(a1) +
    0.000165 * sinDeg(a2) +
    0.000164 * sinDeg(a3) +
    0.000126 * sinDeg(a4) +
    0.00011 * sinDeg(a5) +
    0.000062 * sinDeg(a6) +
    0.00006 * sinDeg(a7) +
    0.000056 * sinDeg(a8) +
    0.000047 * sinDeg(a9) +
    0.000042 * sinDeg(a10) +
    0.00004 * sinDeg(a11) +
    0.000037 * sinDeg(a12) +
    0.000035 * sinDeg(a13) +
    0.000023 * sinDeg(a14)
  );
}

/** 朔望周期序号 k 的近似值（可用于在给定 JDE 附近搜索）。 */
export function approximateLunationNumber(jde: number): number {
  return (jde - NEW_MOON_EPOCH_JDE) / SYNODIC_MONTH;
}

/** 月球黄经（度，0–360，截断级数，精度约 0.2°）。 */
export function moonEclipticLongitude(jde: number): number {
  const t = (jde - 2451545) / 36525;

  const lp = 218.3164477 + 481267.88123421 * t - 0.0015786 * t * t;
  const d = 297.8501921 + 445267.1114034 * t - 0.0018819 * t * t;
  const m = 357.5291092 + 35999.0502909 * t - 0.0001536 * t * t;
  const mp = 134.9633964 + 477198.8675055 * t + 0.0087414 * t * t;
  const f = 93.272095 + 483202.0175233 * t - 0.0036539 * t * t;

  const longitude =
    lp +
    6.288774 * sinDeg(mp) +
    1.274027 * sinDeg(2 * d - mp) +
    0.658314 * sinDeg(2 * d) +
    0.213618 * sinDeg(2 * mp) -
    0.185116 * sinDeg(m) -
    0.114332 * sinDeg(2 * f) +
    0.058793 * sinDeg(2 * d - 2 * mp) +
    0.057066 * sinDeg(2 * d - m - mp) +
    0.053322 * sinDeg(2 * d + mp) +
    0.045758 * sinDeg(2 * d - m) -
    0.040923 * sinDeg(m - mp) -
    0.03472 * sinDeg(d) -
    0.030383 * sinDeg(m + mp) +
    0.015327 * sinDeg(2 * d - 2 * f) -
    0.012528 * sinDeg(mp + 2 * f) +
    0.01098 * sinDeg(mp - 2 * f);

  return normalizeDegrees(longitude);
}

/**
 * 相位角（度，0 = 朔，180 = 望）。用月球与太阳视黄经差表示，
 * 对「月相盘转到哪个位置」足够精确。
 */
export function moonPhaseAngle(jde: number): number {
  const moon = moonEclipticLongitude(jde);
  const sun = sunApparentLongitude(jde);
  return normalizeDegrees(moon - sun);
}

/** 照亮比例（0–1）。 */
export function moonIllumination(jde: number): number {
  const elongation = moonPhaseAngle(jde) * DEG;
  return (1 - Math.cos(elongation)) / 2;
}

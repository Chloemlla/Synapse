/**
 * 太阳视黄经（Meeus《Astronomical Algorithms》第 25 章，低精度解 + 主摄动修正）。
 *
 * 精度取舍：低精度级数的形式误差约 0.01°（≈15 分钟时间）；补上金星/木星/月球主摄动项后
 * 可到 0.001° 量级。节气只关心「落在哪一天」，日级判定在 200 例抽样里必须 100% 一致；
 * 时刻误差是给报告用的次要指标，不承诺秒级。
 */
import { jdFromJde, normalizeDegrees } from "./julian";

const DEG = Math.PI / 180;

function sinDeg(degrees: number): number {
  return Math.sin(degrees * DEG);
}

function cosDeg(degrees: number): number {
  return Math.cos(degrees * DEG);
}

/** 太阳视黄经（度，0–360），入参为力学时儒略日。 */
export function sunApparentLongitude(jde: number): number {
  const t = (jde - 2451545) / 36525;

  const meanLongitude = 280.46646 + 36000.76983 * t + 0.0003032 * t * t;
  const meanAnomaly = 357.52911 + 35999.05029 * t - 0.0001537 * t * t;

  const equationOfCenter =
    (1.914602 - 0.004817 * t - 0.000014 * t * t) * sinDeg(meanAnomaly) +
    (0.019993 - 0.000101 * t) * sinDeg(2 * meanAnomaly) +
    0.000289 * sinDeg(3 * meanAnomaly);

  const trueLongitude = meanLongitude + equationOfCenter;
  const omega = 125.04 - 1934.136 * t;
  const apparent = trueLongitude - 0.00569 - 0.00478 * sinDeg(omega);

  return normalizeDegrees(apparent + planetaryCorrections(t));
}

/**
 * Meeus 第 25 章给出的金星、木星、月球主摄动修正（度）。
 * 这几项是低精度级数的主要残差来源；不加时节气时刻会有几分钟的系统偏移。
 */
function planetaryCorrections(t: number): number {
  const a = 153.23 + 22518.7541 * t;
  const b = 216.57 + 45037.5082 * t;
  const c = 312.69 + 32964.3577 * t;
  const d = 350.74 + 445267.1142 * t - 0.00144 * t * t;
  const e = 231.19 + 20.2 * t;
  const h = 353.4 + 65928.7155 * t;

  return (
    0.00134 * cosDeg(a) +
    0.00154 * cosDeg(b) +
    0.002 * cosDeg(c) +
    0.00179 * sinDeg(d) +
    0.00178 * sinDeg(e) +
    0.0000018 * sinDeg(h)
  );
}

/** 太阳视黄经随时间的平均变化率（度/日），用于求根步长。 */
export const SUN_LONGITUDE_RATE = 0.98564736;

/** 从初始 JDE 出发，求太阳视黄经等于目标值的时刻（JDE）。 */
export function solveSolarLongitudeJde(targetLongitude: number, seedJde: number): number {
  let jde = seedJde;
  for (let i = 0; i < 12; i += 1) {
    const current = sunApparentLongitude(jde);
    const diff = normalizeSigned(targetLongitude - current);
    if (Math.abs(diff) < 1e-7) break;
    jde += diff / SUN_LONGITUDE_RATE;
  }
  return jde;
}

/** 太阳视黄经等于目标值时的 UTC 儒略日。 */
export function solveSolarLongitudeJd(targetLongitude: number, seedJde: number): number {
  return jdFromJde(solveSolarLongitudeJde(targetLongitude, seedJde));
}

function normalizeSigned(value: number): number {
  const wrapped = normalizeDegrees(value);
  return wrapped > 180 ? wrapped - 360 : wrapped;
}

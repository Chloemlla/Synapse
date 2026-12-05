/**
 * 补救服务：把知识卡和「真实天象」装配成一个可以直接渲染的响应。
 *
 * 动画参数全部来自内核现算——前端不做天文计算，答辩时改日期就能重放，
 * 这一点是「参数化动画」与「预录视频」的分界线。
 */
import { almanacForDateString, almanacToday, isValidCivilDate, observingJdForDateString, type AlmanacResult, solarTermInstant } from "../kernel";
import { buildStageBundle, type StageBundle } from "./animationService";
import { getKnowledgeCard } from "../bank/cards";
import { getMisconception } from "../bank/misconceptions";
import type { KnowledgeCard } from "../bank/types";

export type TianshiAnimationKind = "moon" | "tides" | "solar-ring" | "shichen" | "lunar" | "gnomon" | "dipper";

export interface RemedyAnimation {
  kind: TianshiAnimationKind;
  /** 动画直接消费的参数，全部由内核算出。 */
  params: {
    phaseAngle: number;
    illumination: number;
    solarLongitude: number;
    currentTermName: string;
    currentTermDate: string;
    nextTermName: string;
    nextTermDate: string;
    lunarDisplayName: string;
    dayGanzhi: string;
    shichen: string;
    /** 圭表动画用的季节刻度（冬至/夏至的日期），由内核算出。 */
    winterSolsticeDate: string;
    summerSolsticeDate: string;
  };
}

export interface RemedyPayload {
  card: KnowledgeCard;
  misconception?: { id: string; label: string; correction: string };
  animation: RemedyAnimation;
  almanac: AlmanacResult;
  /** 动画舞台数据：知识卡面板里的动画与「动画剧场」共用同一份内核输出。 */
  stage: StageBundle;
}

export class RemedyError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "RemedyError";
    this.status = status;
    this.code = code;
  }
}

const ANIMATION_BY_CARD: Record<string, TianshiAnimationKind> = {
  "K-MOON-FULL": "moon",
  "K-MOON-SHAPE": "moon",
  "K-MOON-WHEN": "moon",
  "K-JIWANG": "moon",
  "K-TERM": "solar-ring",
  "K-TERM-GAP": "solar-ring",
  "K-QINGMING": "solar-ring",
  "K-EQUINOX": "solar-ring",
  "K-WINTER": "gnomon",
  "K-GNOMON": "gnomon",
  "K-DIPPER": "dipper",
  "K-LUNAR": "lunar",
  "K-LEAP": "lunar",
  "K-SPRING": "lunar",
  "K-SHICHEN": "shichen",
  "K-WATCH": "shichen",
};

export function buildRemedy(input: { cardId: string; date?: string; misconceptionId?: string }): RemedyPayload {
  const card = getKnowledgeCard(input.cardId);
  if (!card) throw new RemedyError(404, "CARD_NOT_FOUND", "知识卡不存在");

  let almanac: AlmanacResult;
  if (input.date) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.date);
    if (!match) throw new RemedyError(400, "BAD_DATE", "日期格式应为 YYYY-MM-DD");
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (!isValidCivilDate(year, month, day)) {
      // 年份越界与「月份/日期不存在」要分开说：把 2025-13-01 报成「超出 1900–2100」，
      // 用户会去改年份，而真正要改的是月份。
      if (year < 1900 || year > 2100) {
        throw new RemedyError(400, "DATE_OUT_OF_RANGE", "日期超出可查询范围（1900–2100）");
      }
      throw new RemedyError(400, "BAD_DATE", `日期不合法：请输入真实存在的日期（${year}-${month}-${day} 不存在）`);
    }
    almanac = almanacForDateString(input.date);
  } else {
    almanac = almanacToday();
  }

  const stage = buildStageBundle(observingJdForDateString(almanac.dateString));

  const animation: RemedyAnimation = {
    kind: ANIMATION_BY_CARD[card.id] || "solar-ring",
    params: {
      phaseAngle: almanac.moon.phaseAngle,
      illumination: almanac.moon.illumination,
      solarLongitude: almanac.solarLongitude,
      currentTermName: almanac.solarTerm.current.term.name,
      currentTermDate: almanac.solarTerm.current.dateString,
      nextTermName: almanac.solarTerm.next.term.name,
      nextTermDate: almanac.solarTerm.next.dateString,
      lunarDisplayName: almanac.lunar.displayName,
      dayGanzhi: almanac.ganzhi.day,
      shichen: almanac.ganzhi.shichen,
      winterSolsticeDate: solarTermInstant(almanac.lunar.year, 270).dateString,
      summerSolsticeDate: solarTermInstant(almanac.lunar.year, 90).dateString,
    },
  };

  const misconceptionId = input.misconceptionId?.trim();
  const misconception = misconceptionId ? getMisconception(misconceptionId) : undefined;

  return {
    card,
    ...(misconception
      ? { misconception: { id: misconception.id, label: misconception.label, correction: misconception.correction } }
      : {}),
    animation,
    almanac,
    stage,
  };
}

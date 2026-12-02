/**
 * 组卷：把「随机抽题」换成「按误概念覆盖分层 + 可复现的乱序」。
 *
 * 纯随机抽题的毛病：某些误概念可能一道题都没被抽到，诊断就无从谈起。
 * 所以选题按域配额分层，随机只用在两处——选项顺序、同域内的题序。
 *
 * 随机源是**种子化**的（mulberry32）：同一个 sessionId 永远得到同一份卷子与同一套选项顺序，
 * 用户刷新页面不会看到题目重排，答题记录也不会对不上。
 */
import type { PublicTianshiItem, TianshiDomain, TianshiItem } from "../bank/types";
import { ALL_TIANSHI_ITEMS, TIANSHI_ITEMS } from "../bank/items";
import { DOMAIN_ORDER } from "../bank/types";

export interface BuildSessionOptions {
  size: number;
  /** 会话种子，通常是 sessionId；同一会话必须复用同一个种子。 */
  seed: string;
  items?: TianshiItem[];
  /** 只在这些域里组卷（主题闯关用）；缺省 = 全部域。 */
  domains?: TianshiDomain[];
}

/** 测评模式：快测 10 题 / 标准 50 题 / 主题闯关（单域 10 题）。 */
export const TIANSHI_MODES = ["quick", "standard", "domain"] as const;
export type TianshiMode = (typeof TIANSHI_MODES)[number];
export const TIANSHI_MODE_SIZES: Record<TianshiMode, number> = { quick: 10, standard: 50, domain: 10 };

export function hashSeed(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: T[], random: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/** 分层配额：先按域平分，余数依次补给题目最多的几个域。 */
function domainQuotas(available: Map<TianshiDomain, number>, size: number): Map<TianshiDomain, number> {
  const quotas = new Map<TianshiDomain, number>();
  const domains = DOMAIN_ORDER.filter((domain) => (available.get(domain) || 0) > 0);
  if (!domains.length) return quotas;

  const base = Math.floor(size / domains.length);
  let remainder = size - base * domains.length;
  for (const domain of domains) {
    const quota = Math.min(base, available.get(domain) || 0);
    quotas.set(domain, quota);
    remainder -= quota;
  }
  // 余数补到仍有空位的域，按剩余题目数量从多到少。
  while (remainder > 0) {
    const candidates = domains
      .filter((domain) => (quotas.get(domain) || 0) < (available.get(domain) || 0))
      .sort((left, right) => (available.get(right) || 0) - (available.get(left) || 0));
    if (!candidates.length) break;
    for (const domain of candidates) {
      if (remainder <= 0) break;
      quotas.set(domain, (quotas.get(domain) || 0) + 1);
      remainder -= 1;
    }
  }
  return quotas;
}

/** 单题的题面：选项顺序由 `seed:itemId` 决定，与题库规模无关，因此可跨部署稳定复现。 */
export function publicItemFor(item: TianshiItem, seed: string): PublicTianshiItem {
  const random = mulberry32(hashSeed(`${seed}:${item.id}`));
  return {
    id: item.id,
    domain: item.domain,
    difficulty: item.difficulty,
    stem: item.stem,
    options: shuffle(
      item.options.map((option) => ({ id: option.id, text: option.text })),
      random,
    ),
  };
}

/** 按会话里落库的 itemIds 重建题面（顺序、选项顺序都与首次一致）。 */
export function publicItemsForItemIds(itemIds: string[], seed: string, items: TianshiItem[] = TIANSHI_ITEMS): PublicTianshiItem[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  return itemIds
    .map((id) => byId.get(id))
    .filter((item): item is TianshiItem => Boolean(item))
    .map((item) => publicItemFor(item, seed));
}

/** 选出本题库要用的题目，并给出每题的打乱后选项。 */
export function buildSessionItems(options: BuildSessionOptions): PublicTianshiItem[] {
  const basePool = options.items || TIANSHI_ITEMS;
  const pool = options.domains?.length
    ? basePool.filter((item) => options.domains?.includes(item.domain))
    : basePool;
  const random = mulberry32(hashSeed(options.seed));

  const byDomain = new Map<TianshiDomain, TianshiItem[]>();
  for (const item of pool) {
    const bucket = byDomain.get(item.domain) || [];
    bucket.push(item);
    byDomain.set(item.domain, bucket);
  }

  const available = new Map<TianshiDomain, number>();
  for (const [domain, bucket] of byDomain.entries()) available.set(domain, bucket.length);

  const size = Math.max(1, Math.min(options.size, pool.length));
  const quotas = domainQuotas(available, size);

  const selected: TianshiItem[] = [];
  for (const [domain, quota] of quotas.entries()) {
    const bucket = byDomain.get(domain) || [];
    // 同域内按难度升序，再用会话种子打乱，保证同一会话稳定、不同会话不同。
    const ordered = [...bucket].sort((left, right) => left.difficulty - right.difficulty);
    const picked = shuffle(ordered, random).slice(0, quota);
    selected.push(...picked);
  }

  const ordered = shuffle(selected, random);

  return ordered.map((item) => publicItemFor(item, options.seed));
}

/**
 * 变式复测的选题（纯函数，便于单测；服务层只负责落库）。
 *
 * 优先级：
 * 1. 原卷没用过、且探测同一误概念的新题/变式题；
 * 2. 不够时用命中域里没用过的题补齐（扩大验证面）；
 * 3. 仍不够才重复原题，并单独返回 `repeatItemIds` —— 重复题必须被显式标注，
 *    不能伪装成新题去抬高「复测有效」的结论。
 */
export function selectRetestItems(input: {
  parentItems: TianshiItem[];
  targetIds: string[];
  allItems?: TianshiItem[];
  size?: number;
}): { items: TianshiItem[]; repeatItemIds: string[] } {
  const all = input.allItems || ALL_TIANSHI_ITEMS;
  const size = Math.max(1, input.size || 10);
  const targetSet = new Set(input.targetIds);
  const used = new Set(input.parentItems.map((item) => item.id));
  const parentDomains = new Set(input.parentItems.map((item) => item.domain));

  const probeCount = (item: TianshiItem): number =>
    item.options.filter((option) => option.misconceptionId && targetSet.has(option.misconceptionId)).length;

  // 同分时变式题优先：它是专门为复测写的，题面与原卷差异最大。
  const variantRank = (item: TianshiItem): number => (item.source === "variant" ? 0 : 1);
  const fresh = all
    .filter((item) => !used.has(item.id) && probeCount(item) > 0)
    .sort(
      (left, right) =>
        probeCount(right) - probeCount(left) ||
        variantRank(left) - variantRank(right) ||
        left.difficulty - right.difficulty,
    );

  const selected: TianshiItem[] = fresh.slice(0, size);
  const repeatItemIds: string[] = [];

  if (selected.length < size) {
    const selectedIds = new Set(selected.map((item) => item.id));
    const filler = all
      .filter((item) => !used.has(item.id) && !selectedIds.has(item.id) && parentDomains.has(item.domain))
      .sort((left, right) => left.difficulty - right.difficulty);
    selected.push(...filler.slice(0, size - selected.length));
  }

  if (selected.length < size) {
    const selectedIds = new Set(selected.map((item) => item.id));
    const repeats = input.parentItems
      .filter((item) => probeCount(item) > 0 && !selectedIds.has(item.id))
      .slice(0, size - selected.length);
    selected.push(...repeats);
    repeatItemIds.push(...repeats.map((item) => item.id));
  }

  return { items: selected, repeatItemIds };
}

export { shuffle };

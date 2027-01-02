import crypto from "node:crypto";

/**
 * 通用防篡改哈希链审计原语（零数据库依赖）。
 *
 * 从 EcoEnchantsOpsService 的 `seq + previousEntryHash + entryHash` 实现抽离，
 * 供 `ecoenchants_ops_audit_logs` 与 `forensic_audit_logs` 等高保证审计集合共用：
 * - 单进程串行队列维持因果顺序，避免并发写入自发冲突；
 * - 跨进程一致性依赖集合上的稀疏唯一索引 `{ seq: 1 }, { unique: true, sparse: true }`；
 * - 发生 E11000 冲突时自动重读最新 tip 并重链，避免产生分叉。
 */

export const DEFAULT_AUDIT_CHAIN_MAX_ATTEMPTS = 5;

export interface HashChainTip {
  seq?: number | null;
  entryHash?: string | null;
}

export interface HashChainFields {
  seq: number;
  previousEntryHash?: string;
  entryHash: string;
}

export interface HashChainEntryRecord {
  seq?: number | null;
  previousEntryHash?: string | null;
  entryHash?: string | null;
  [key: string]: unknown;
}

export interface HashChainVerificationResult {
  ok: boolean;
  checked: number;
  skippedLegacy: number;
  brokenAtSeq: number | null;
  reason: string | null;
  headSeq: number | null;
  headHash: string | null;
}

const chainQueues = new Map<string, Promise<void>>();

export function isDuplicateKeyError(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { code?: unknown }).code === 11000);
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entryValue]) => entryValue !== undefined)
    .sort(([left], [right]) => left.localeCompare(right));
  return `{${entries.map(([key, entryValue]) => `${JSON.stringify(key)}:${stableStringify(entryValue)}`).join(",")}}`;
}

export function sha256Hex(value: string | Buffer): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function computeChainedEntryHash(
  base: Record<string, unknown>,
  previousEntryHash?: string | null,
): string {
  return sha256Hex(stableStringify({ ...base, previousEntryHash: previousEntryHash || null }));
}

export function runInChainQueue<T>(chainName: string, task: () => Promise<T>): Promise<T> {
  const prev = chainQueues.get(chainName) ?? Promise.resolve();
  const run = prev.then(task);
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  chainQueues.set(chainName, settled);
  return run;
}

export async function appendHashChainedEntry<T extends Record<string, unknown>, R>(options: {
  chainName: string;
  maxAttempts?: number;
  findLatestTip: () => Promise<HashChainTip | null>;
  buildBase: (seq: number, previousEntryHash?: string) => T;
  createEntry: (entry: T & HashChainFields) => Promise<R>;
}): Promise<R> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_AUDIT_CHAIN_MAX_ATTEMPTS);

  return runInChainQueue(options.chainName, async () => {
    let lastError: unknown;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const previous = await options.findLatestTip();
      const previousSeq = Number(previous?.seq);
      const seq = Number.isFinite(previousSeq) && previousSeq >= 1 ? Math.floor(previousSeq) + 1 : 1;
      const previousEntryHash =
        typeof previous?.entryHash === "string" && previous.entryHash ? previous.entryHash : undefined;
      const base = options.buildBase(seq, previousEntryHash);
      const entryHash = computeChainedEntryHash(base, previousEntryHash);
      try {
        return await options.createEntry({
          ...base,
          seq,
          previousEntryHash,
          entryHash,
        });
      } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
        lastError = error;
      }
    }
    throw lastError instanceof Error
      ? lastError
      : new Error(`Audit hash chain "${options.chainName}" append kept conflicting.`);
  });
}

/**
 * 校验已按 `seq` 升序排列的审计记录列表。
 * 忽略早期没有 `seq`/`entryHash` 的存量记录，避免升级前的老数据被误报为篡改。
 */
export function verifyHashChain(
  entries: readonly HashChainEntryRecord[],
  options: {
    /** 若从链中段开始抽样，可传起始前驱哈希。 */
    omitFields?: readonly string[];
  } = {},
): HashChainVerificationResult {
  const omit = new Set<string>(["_id", "__v", "seq", "previousEntryHash", "entryHash", ...(options.omitFields ?? [])]);
  let checked = 0;
  let skippedLegacy = 0;
  let prevSeq: number | null = null;
  let prevHash: string | null = null;

  for (const entry of entries) {
    const seqNum = Number(entry.seq);
    if (!Number.isFinite(seqNum) || seqNum < 1 || typeof entry.entryHash !== "string" || !entry.entryHash) {
      skippedLegacy += 1;
      continue;
    }

    const seq = Math.floor(seqNum);
    if (prevSeq !== null && seq !== prevSeq + 1) {
      return {
        ok: false,
        checked,
        skippedLegacy,
        brokenAtSeq: seq,
        reason: `seq_gap: expected ${prevSeq + 1}, got ${seq}`,
        headSeq: prevSeq,
        headHash: prevHash,
      };
    }

    const expectedPrevHash = prevHash;
    const actualPrevHash =
      typeof entry.previousEntryHash === "string" && entry.previousEntryHash ? entry.previousEntryHash : null;
    if (prevSeq !== null && actualPrevHash !== expectedPrevHash) {
      return {
        ok: false,
        checked,
        skippedLegacy,
        brokenAtSeq: seq,
        reason: "previous_hash_mismatch",
        headSeq: prevSeq,
        headHash: prevHash,
      };
    }

    const base: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(entry)) {
      if (omit.has(key)) continue;
      base[key] = value;
    }
    const recomputed = computeChainedEntryHash(base, actualPrevHash);
    if (recomputed !== entry.entryHash) {
      return {
        ok: false,
        checked,
        skippedLegacy,
        brokenAtSeq: seq,
        reason: "entry_hash_mismatch",
        headSeq: prevSeq,
        headHash: prevHash,
      };
    }

    checked += 1;
    prevSeq = seq;
    prevHash = entry.entryHash;
  }

  return {
    ok: true,
    checked,
    skippedLegacy,
    brokenAtSeq: null,
    reason: null,
    headSeq: prevSeq,
    headHash: prevHash,
  };
}

import crypto from "node:crypto";
import {
  type INexaiEncryptedPayload,
  NexaiEncryptedSyncCounterModel,
  NexaiEncryptedSyncRecordModel,
} from "../../models/nexaiEncryptedSyncModel";
import { TransactionService } from "../store/transactionService";
import logger from "../../utils/logger";

const SUPPORTED_CATEGORIES = new Set([
  "settings",
  "conversations",
  "notes",
  "translationHistory",
  "shortUrls",
  "savedPasswords",
]);

const SUPPORTED_ALGORITHMS = new Set(["XCHACHA20-POLY1305", "AES-256-GCM"]);
const DEFAULT_MAX_RECORDS_PER_REQUEST = 1000;
const DEFAULT_MAX_CIPHERTEXT_BYTES = 1024 * 1024;
// G7-37: 读路径的每页上限，既是默认页大小也是调用方能请求的上限。
const DEFAULT_MAX_RECORDS_PER_PAGE = 2000;
// G7-38: metadata is a client-controlled opaque field that used to be stored
// verbatim with no size limit — it could bypass the ciphertext cap. Bound it.
const MAX_METADATA_BYTES = 256 * 1024;
// G7-38: reject client timestamps that are absurdly in the future (a clock
// skewed / malicious device could otherwise make its writes win forever).
const MAX_TIMESTAMP_SKEW_MS = 10 * 60 * 1000;

export interface EncryptedSyncRecordInput {
  id?: unknown;
  recordId?: unknown;
  category?: unknown;
  updatedAt?: unknown;
  deleted?: unknown;
  crypto?: unknown;
  metadata?: unknown;
}

export interface EncryptedSyncRecordOutput {
  id: string;
  category: string;
  revision: number;
  updatedAt: string;
  deleted: boolean;
  crypto: INexaiEncryptedPayload;
  metadata?: unknown;
}

export interface EncryptedSyncConflict {
  category: string;
  id: string;
  serverUpdatedAt: string;
  clientUpdatedAt: string;
}

interface NormalizedRecord {
  recordId: string;
  category: string;
  updatedAt: string;
  deleted: boolean;
  crypto: INexaiEncryptedPayload;
  metadata?: unknown;
}

function httpError(message: string, statusCode = 400, code = "NEXAI_SYNC_V2_INVALID_REQUEST"): Error {
  return Object.assign(new Error(message), { statusCode, code });
}

function parsePositiveLimit(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function getMaxRecordsPerRequest(): number {
  return parsePositiveLimit(process.env.NEXAI_SYNC_V2_MAX_RECORDS, DEFAULT_MAX_RECORDS_PER_REQUEST);
}

function getMaxCiphertextBytes(): number {
  return parsePositiveLimit(process.env.NEXAI_SYNC_V2_MAX_CIPHERTEXT_BYTES, DEFAULT_MAX_CIPHERTEXT_BYTES);
}

function getMaxRecordsPerPage(): number {
  return Math.floor(parsePositiveLimit(process.env.NEXAI_SYNC_V2_MAX_PAGE_RECORDS, DEFAULT_MAX_RECORDS_PER_PAGE));
}

function normalizePageLimit(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }

  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw httpError("limit must be a positive integer");
  }
  return Math.min(parsed, getMaxRecordsPerPage());
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireString(value: unknown, field: string, maxLength = 4096): string {
  if (typeof value !== "string" || !value.trim()) {
    throw httpError(`sync v2 record ${field} is required`);
  }

  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    throw httpError(`sync v2 record ${field} is too long`);
  }
  return trimmed;
}

function normalizeTimestamp(value: unknown): string {
  const timestamp = requireString(value, "updatedAt", 64);
  const parsed = Date.parse(timestamp);
  if (Number.isNaN(parsed)) {
    throw httpError("sync v2 record updatedAt must be an ISO 8601 timestamp");
  }
  // G7-38: bound how far in the future a client timestamp may be.
  if (parsed > Date.now() + MAX_TIMESTAMP_SKEW_MS) {
    throw httpError("sync v2 record updatedAt is too far in the future");
  }
  return timestamp;
}

function normalizeMetadata(value: unknown): unknown {
  if (value === undefined || value === null) return undefined;
  if (Array.isArray(value) || typeof value !== "object") {
    throw httpError("sync v2 record metadata must be an object");
  }
  let serialized: string;
  try {
    serialized = JSON.stringify(value);
  } catch {
    throw httpError("sync v2 record metadata must be JSON-serializable");
  }
  if (Buffer.byteLength(serialized, "utf8") > MAX_METADATA_BYTES) {
    throw httpError("sync v2 record metadata is too large");
  }
  return value;
}

function normalizeCrypto(value: unknown): INexaiEncryptedPayload {
  if (!isObject(value)) {
    throw httpError("sync v2 record crypto is required");
  }

  const alg = requireString(value.alg, "crypto.alg", 64).toUpperCase();
  if (!SUPPORTED_ALGORITHMS.has(alg)) {
    throw httpError(`unsupported sync v2 crypto alg: ${alg}`);
  }

  const ciphertext = requireString(value.ciphertext, "crypto.ciphertext", getMaxCiphertextBytes());
  if (Buffer.byteLength(ciphertext, "utf8") > getMaxCiphertextBytes()) {
    throw httpError("sync v2 record ciphertext is too large");
  }

  const payload: INexaiEncryptedPayload = {
    alg,
    kdf: requireString(value.kdf, "crypto.kdf", 64),
    keyId: requireString(value.keyId, "crypto.keyId", 256),
    nonce: requireString(value.nonce, "crypto.nonce", 512),
    ciphertext,
  };

  if (value.aad !== undefined && value.aad !== null && value.aad !== "") {
    payload.aad = requireString(value.aad, "crypto.aad", 4096);
  }

  return payload;
}

function normalizeRecord(input: EncryptedSyncRecordInput): NormalizedRecord {
  if (!isObject(input)) {
    throw httpError("sync v2 records must be objects");
  }

  const recordId = requireString(input.id ?? input.recordId, "id", 256);
  const category = requireString(input.category, "category", 128);
  if (!SUPPORTED_CATEGORIES.has(category)) {
    throw httpError(`unsupported sync v2 category: ${category}`);
  }

  return {
    recordId,
    category,
    updatedAt: normalizeTimestamp(input.updatedAt),
    deleted: input.deleted === true,
    crypto: normalizeCrypto(input.crypto),
    metadata: normalizeMetadata(input.metadata),
  };
}

function normalizeRecords(value: unknown): NormalizedRecord[] {
  if (!Array.isArray(value)) {
    throw httpError("sync v2 records must be an array");
  }

  if (value.length > getMaxRecordsPerRequest()) {
    throw httpError("sync v2 request contains too many records");
  }

  const byKey = new Map<string, NormalizedRecord>();
  for (const item of value) {
    const record = normalizeRecord(item as EncryptedSyncRecordInput);
    byKey.set(`${record.category}:${record.recordId}`, record);
  }

  return Array.from(byKey.values());
}

function normalizeRevision(value: unknown): number {
  if (value === undefined || value === null || value === "") {
    return 0;
  }

  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw httpError("sinceRevision must be a non-negative integer");
  }
  return parsed;
}

function serializeRecord(record: any): EncryptedSyncRecordOutput {
  return {
    id: record.recordId,
    category: record.category,
    revision: Number(record.revision ?? 0),
    updatedAt: record.updatedAt,
    deleted: Boolean(record.deleted),
    crypto: {
      alg: record.crypto.alg,
      kdf: record.crypto.kdf,
      keyId: record.crypto.keyId,
      nonce: record.crypto.nonce,
      aad: record.crypto.aad,
      ciphertext: record.crypto.ciphertext,
    },
    ...(record.metadata !== undefined ? { metadata: record.metadata } : {}),
  };
}

export class NexaiEncryptedSyncService {
  private static async getCurrentRevision(userId: string): Promise<number> {
    const counter = await NexaiEncryptedSyncCounterModel.findOne({ userId }).lean();
    return Number(counter?.revision ?? 0);
  }

  private static async allocateRevisions(userId: string, count: number): Promise<number[]> {
    if (count <= 0) {
      return [];
    }

    const counter = await NexaiEncryptedSyncCounterModel.findOneAndUpdate(
      { userId },
      { $inc: { revision: count } },
      { upsert: true, returnDocument: "after", lean: true },
    );
    const end = Number(counter?.revision ?? count);
    const start = end - count + 1;

    return Array.from({ length: count }, (_, index) => start + index);
  }

  static async putSnapshot(
    userId: string,
    body: { records?: unknown; deviceId?: unknown; snapshotId?: unknown },
  ): Promise<{ serverTime: string; revision: number }> {
    const records = normalizeRecords(body.records ?? []);
    const revisionCount = Math.max(records.length, 1);
    const revisions = await this.allocateRevisions(userId, revisionCount);
    const revision = revisions[revisions.length - 1] ?? (await this.getCurrentRevision(userId));

    const deviceId = typeof body.deviceId === "string" ? body.deviceId : undefined;
    const snapshotId = typeof body.snapshotId === "string" && body.snapshotId.trim()
      ? body.snapshotId.trim()
      : `snap_${crypto.randomUUID()}`;

    // G7-11: the previous delete-then-insert was not atomic — if insertMany
    // failed after deleteMany succeeded, the user's ENTIRE encrypted sync (incl.
    // savedPasswords) was wiped. Wrap both in a transaction when supported.
    await TransactionService.executeTransaction(async (session) => {
      const deleteOpts = session ? { session } : {};
      await NexaiEncryptedSyncRecordModel.deleteMany({ userId }, deleteOpts);

      if (records.length > 0) {
        const docs = records.map((record, index) => ({
          userId,
          category: record.category,
          recordId: record.recordId,
          revision: revisions[index],
          updatedAt: record.updatedAt,
          deleted: record.deleted,
          crypto: record.crypto,
          metadata: record.metadata,
          deviceId,
          snapshotId,
        }));
        await NexaiEncryptedSyncRecordModel.insertMany(
          docs,
          session ? { ordered: false, session } : { ordered: false },
        );
      }
    });

    logger.info("[NexAI Sync V2] snapshot stored", { userId, records: records.length, revision });
    return { serverTime: new Date().toISOString(), revision };
  }

  static async getSnapshot(
    userId: string,
    options: { cursor?: unknown; limit?: unknown } = {},
  ): Promise<{
    schemaVersion: 2;
    serverTime: string;
    revision: number;
    records: EncryptedSyncRecordOutput[];
    hasMore: boolean;
    nextCursor?: number;
  }> {
    const paginated = options.cursor !== undefined || options.limit !== undefined;
    const cursor = normalizeRevision(options.cursor);
    const pageSize = normalizePageLimit(options.limit) ?? getMaxRecordsPerPage();

    const [revision, page] = await Promise.all([
      this.getCurrentRevision(userId),
      NexaiEncryptedSyncRecordModel.find({ userId, revision: { $gt: cursor } })
        .sort({ revision: 1 })
        .limit(pageSize + 1)
        .lean(),
    ]);

    const hasMore = page.length > pageSize;

    // G7-37: 快照读以前是无界 find()，记录多的用户能把整个进程读爆。截断后如果调用方
    // 没有显式分页，返回半份快照比报错更危险——客户端可能拿它去做 PUT 全量覆盖，
    // 把服务端剩下的记录删掉。所以未分页的调用宁可失败。
    if (hasMore && !paginated) {
      throw httpError(
        "sync v2 snapshot exceeds one page; page with cursor/limit or use incremental sync",
        413,
        "NEXAI_SYNC_V2_SNAPSHOT_TOO_LARGE",
      );
    }

    const records = (hasMore ? page.slice(0, pageSize) : page).map(serializeRecord);

    return {
      schemaVersion: 2,
      serverTime: new Date().toISOString(),
      revision,
      records,
      hasMore,
      ...(hasMore ? { nextCursor: records[records.length - 1].revision } : {}),
    };
  }

  static async getMeta(userId: string): Promise<{
    schemaVersion: 2;
    serverTime: string;
    revision: number;
    hasData: boolean;
    recordCount: number;
  }> {
    const [revision, recordCount] = await Promise.all([
      this.getCurrentRevision(userId),
      NexaiEncryptedSyncRecordModel.countDocuments({ userId }),
    ]);

    return {
      schemaVersion: 2,
      serverTime: new Date().toISOString(),
      revision,
      hasData: recordCount > 0,
      recordCount,
    };
  }

  static async incrementalSync(
    userId: string,
    body: { sinceRevision?: unknown; records?: unknown; deviceId?: unknown },
  ): Promise<{
    serverTime: string;
    revision: number;
    records: EncryptedSyncRecordOutput[];
    conflicts: EncryptedSyncConflict[];
    hasMore: boolean;
  }> {
    const sinceRevision = normalizeRevision(body.sinceRevision);
    const records = normalizeRecords(body.records ?? []);
    const conflicts: EncryptedSyncConflict[] = [];
    const writableRecords: NormalizedRecord[] = [];

    // G7-37: batch-load existing records in one query instead of one findOne per
    // record (previously up to 1000 sequential round trips per sync).
    const existingByKey = new Map<string, { updatedAt: string; revision?: number }>();
    if (records.length > 0) {
      const orConditions = records.map((r) => ({ category: r.category, recordId: r.recordId }));
      // chunk $or to stay within Mongo's internal limits
      for (let i = 0; i < orConditions.length; i += 200) {
        const chunk = orConditions.slice(i, i + 200);
        const existingDocs = await NexaiEncryptedSyncRecordModel.find({
          userId,
          $or: chunk,
        })
          .select({ category: 1, recordId: 1, updatedAt: 1, revision: 1 })
          .lean();
        for (const doc of existingDocs) {
          existingByKey.set(`${doc.category}:${doc.recordId}`, {
            updatedAt: doc.updatedAt,
            revision: Number(doc.revision ?? 0),
          });
        }
      }
    }

    for (const record of records) {
      const existing = existingByKey.get(`${record.category}:${record.recordId}`);
      // G7-38: 冲突判定只看服务端分配的 revision，不看客户端 updatedAt——客户端时钟
      // 不可信，时钟快的设备原先能让自己的写入永远胜出，而被判「服务端更新」的写入
      // 在 revision <= sinceRevision 时会被静默丢弃、连冲突都不上报。
      // existing.revision > sinceRevision 表示客户端没见过服务端当前版本，才是真冲突。
      if (existing && Number(existing.revision ?? 0) > sinceRevision) {
        conflicts.push({
          category: record.category,
          id: record.recordId,
          serverUpdatedAt: existing.updatedAt,
          clientUpdatedAt: record.updatedAt,
        });
        continue;
      }

      writableRecords.push(record);
    }

    const revisions = await this.allocateRevisions(userId, writableRecords.length);
    const deviceId = typeof body.deviceId === "string" ? body.deviceId : undefined;

    // G7-37: single bulkWrite instead of up to 1000 concurrent updateOne ops.
    if (writableRecords.length > 0) {
      await NexaiEncryptedSyncRecordModel.bulkWrite(
        writableRecords.map((record, index) => ({
          updateOne: {
            filter: { userId, category: record.category, recordId: record.recordId },
            update: {
              $set: {
                revision: revisions[index],
                updatedAt: record.updatedAt,
                deleted: record.deleted,
                crypto: record.crypto,
                metadata: record.metadata,
                deviceId,
              },
            },
            upsert: true,
          },
        })),
        { ordered: false },
      );
    }

    const pageSize = getMaxRecordsPerPage();
    const [counterRevision, changedPage] = await Promise.all([
      this.getCurrentRevision(userId),
      NexaiEncryptedSyncRecordModel.find({ userId, revision: { $gt: sinceRevision } })
        .sort({ revision: 1 })
        .limit(pageSize + 1)
        .lean(),
    ]);

    const hasMore = changedPage.length > pageSize;
    const changedRecords = (hasMore ? changedPage.slice(0, pageSize) : changedPage).map(serializeRecord);
    // G7-37: 截断时 revision 必须回落到已下发的最高 revision。客户端会拿它当下一次的
    // sinceRevision，报计数器头部就会跳过本次没下发的记录。
    const revision = hasMore ? changedRecords[changedRecords.length - 1].revision : counterRevision;

    logger.info("[NexAI Sync V2] incremental sync complete", {
      userId,
      incoming: records.length,
      written: writableRecords.length,
      conflicts: conflicts.length,
      sinceRevision,
      revision,
      hasMore,
    });

    return {
      serverTime: new Date().toISOString(),
      revision,
      records: changedRecords,
      conflicts,
      hasMore,
    };
  }

  static async deleteSnapshot(userId: string): Promise<{ serverTime: string; revision: number }> {
    const [revision] = await this.allocateRevisions(userId, 1);
    await NexaiEncryptedSyncRecordModel.deleteMany({ userId });

    logger.info("[NexAI Sync V2] snapshot deleted", { userId, revision });
    return { serverTime: new Date().toISOString(), revision };
  }
}

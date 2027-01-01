import { BilibiliSyncModel } from "../../models/bilibiliSyncModel";
import { BilibiliAccountBindingModel, type BilibiliAccountBindingDoc, type BilibiliAccountClientIdentity } from "../../models/bilibiliAccountBindingModel";
import {
  BilibiliSyncError,
  decryptStoredCredential,
  encryptCredential,
  normalizeUid,
  verifyBilibiliCookie,
} from "./bilibiliSyncService";
import { escapeRegexLiteral } from "../../utils/regexEscape";

export const MAX_DEVICE_BYTES = 16 * 1024;
export const MAX_PERMISSIONS_ENTRIES = 512;
export const MAX_ACCOUNTS_PER_USER = 64;

export interface BilibiliAccountUpsertInput {
  uid: string;
  cookie: string;
  isPrimary?: boolean;
  device?: unknown;
  permissions?: unknown;
  client?: unknown;
}

export interface BilibiliAccountView {
  uid: string;
  status: "active" | "invalid";
  isPrimary: boolean;
  boundAt: string;
  lastSyncedAt: string;
  deviceSummary: Record<string, unknown>;
  permissionsCount: number;
  client: BilibiliAccountClientIdentity;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isDuplicateKeyError(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { code?: number }).code === 11000);
}

export function normalizeDevice(value: unknown): Record<string, unknown> {
  if (value === undefined || value === null) return {};
  if (!isPlainObject(value)) {
    throw new BilibiliSyncError("设备信息必须是 JSON 对象", "BILIBILI_DEVICE_INVALID");
  }
  const serialized = JSON.stringify(value);
  if (Buffer.byteLength(serialized, "utf8") > MAX_DEVICE_BYTES) {
    throw new BilibiliSyncError("设备信息超出大小限制", "BILIBILI_DEVICE_TOO_LARGE");
  }
  return value;
}

export function normalizePermissions(value: unknown): Record<string, string> {
  if (value === undefined || value === null) return {};
  if (!isPlainObject(value)) {
    throw new BilibiliSyncError("权限清单必须是 JSON 对象", "BILIBILI_PERMISSIONS_INVALID");
  }
  const entries = Object.entries(value);
  if (entries.length > MAX_PERMISSIONS_ENTRIES) {
    throw new BilibiliSyncError("权限清单超出数量限制", "BILIBILI_PERMISSIONS_TOO_LARGE");
  }
  const normalized: Record<string, string> = {};
  for (const [key, status] of entries) {
    const name = key.slice(0, 128);
    normalized[name] = typeof status === "string" ? status.slice(0, 64) : "unknown";
  }
  return normalized;
}

export function normalizeClient(value: unknown): BilibiliAccountClientIdentity {
  if (!isPlainObject(value)) return {};
  const text = (key: string): string | undefined => {
    const raw = value[key];
    return typeof raw === "string" && raw.trim() ? raw.trim().slice(0, 256) : undefined;
  };
  return {
    clientId: text("client_id") ?? text("clientId"),
    clientName: text("client_name") ?? text("clientName"),
    clientVersion: text("client_version") ?? text("clientVersion"),
    clientBuild: text("client_build") ?? text("clientBuild"),
    deviceId: text("device_id") ?? text("deviceId"),
    deviceName: text("device_name") ?? text("deviceName"),
    platform: text("platform"),
  };
}

function deviceSummary(device: Record<string, unknown>): Record<string, unknown> {
  const pick = (key: string): unknown => device[key];
  return {
    platform: pick("platform") ?? pick("os"),
    model: pick("model"),
    brand: pick("brand") ?? pick("manufacturer"),
    appVersion: pick("appVersion") ?? pick("versionName"),
    sdkInt: pick("sdkInt"),
    isTablet: pick("isTablet") ?? pick("formFactor"),
  };
}

function toView(doc: Pick<BilibiliAccountBindingDoc, "bilibiliUid" | "credentialStatus" | "isPrimary" | "uidBoundAt" | "lastSyncedAt" | "device" | "permissions" | "client">): BilibiliAccountView {
  return {
    uid: doc.bilibiliUid,
    status: doc.credentialStatus,
    isPrimary: doc.isPrimary,
    boundAt: new Date(doc.uidBoundAt).toISOString(),
    lastSyncedAt: new Date(doc.lastSyncedAt).toISOString(),
    deviceSummary: deviceSummary(doc.device || {}),
    permissionsCount: Object.keys(doc.permissions || {}).length,
    client: doc.client || {},
  };
}

async function mirrorLegacyPrimary(userId: string, uid: string, credential: ReturnType<typeof encryptCredential>): Promise<void> {
  const legacy = await BilibiliSyncModel.findOne({ userId }).select("bilibiliUid").lean<{ bilibiliUid?: string } | null>();
  if (legacy?.bilibiliUid && legacy.bilibiliUid !== uid) return;
  const now = new Date();
  try {
    await BilibiliSyncModel.updateOne(
      { userId },
      {
        $set: {
          bilibiliUid: uid,
          uidBoundAt: now,
          ...credential,
          credentialStatus: "active",
          credentialValidatedAt: now,
          credentialLastCheckedAt: now,
        },
      },
      { upsert: true },
    );
  } catch (error) {
    // Another Synapse user holds this uid as the legacy primary. The vault
    // binding still applies; only the legacy mirror is skipped.
    if (!isDuplicateKeyError(error)) throw error;
  }
}

async function clearLegacyPrimaryIfNeeded(userId: string, uid: string): Promise<void> {
  const legacy = await BilibiliSyncModel.findOne({ userId }).select("bilibiliUid").lean<{ bilibiliUid?: string } | null>();
  if (!legacy?.bilibiliUid || legacy.bilibiliUid !== uid) return;
  await BilibiliSyncModel.updateOne(
    { userId },
    {
      $unset: { bilibiliUid: 1, credentialCiphertext: 1, credentialIv: 1, credentialTag: 1, credentialKeyVersion: 1 },
      $set: { uidBoundAt: null, credentialStatus: "invalid", credentialValidatedAt: null, credentialLastCheckedAt: new Date() },
    },
  );
}

export async function upsertBilibiliAccount(userId: string, input: BilibiliAccountUpsertInput): Promise<{ bound: true; uid: string; status: "active"; isPrimary: boolean }> {
  const uid = normalizeUid(input.uid);
  if (typeof input.cookie !== "string" || !input.cookie.trim()) {
    throw new BilibiliSyncError("需要当前 Bilibili 登录 Cookie", "BILIBILI_COOKIE_REQUIRED", 401);
  }
  try {
    await verifyBilibiliCookie(input.cookie, uid);
  } catch (error) {
    await BilibiliAccountBindingModel.updateOne(
      { userId, bilibiliUid: uid },
      { $set: { credentialStatus: "invalid", credentialLastCheckedAt: new Date() } },
    );
    throw error;
  }

  const device = normalizeDevice(input.device);
  const permissions = normalizePermissions(input.permissions);
  const client = normalizeClient(input.client);
  const isPrimary = input.isPrimary === true;
  const now = new Date();
  const credential = encryptCredential(input.cookie);

  const doc = await BilibiliAccountBindingModel.findOneAndUpdate(
    { userId, bilibiliUid: uid },
    {
      $set: {
        isPrimary,
        uidBoundAt: now,
        ...credential,
        credentialStatus: "active",
        credentialValidatedAt: now,
        credentialLastCheckedAt: now,
        device,
        permissions,
        client,
        lastSyncedAt: now,
      },
      $setOnInsert: { userId, bilibiliUid: uid },
    },
    { upsert: true, returnDocument: "after" },
  ).select("+credentialCiphertext +credentialIv +credentialTag +credentialKeyVersion");

  if (!doc) throw new BilibiliSyncError("保存 Bilibili 账号绑定失败", "BILIBILI_ACCOUNT_SAVE_FAILED", 500);

  if (isPrimary) {
    await mirrorLegacyPrimary(userId, uid, credential);
  }
  return { bound: true, uid, status: "active", isPrimary };
}

export async function listBilibiliAccounts(userId: string): Promise<{ accounts: BilibiliAccountView[] }> {
  const docs = await BilibiliAccountBindingModel.find({ userId })
    .select("bilibiliUid credentialStatus isPrimary uidBoundAt lastSyncedAt device permissions client")
    .sort({ isPrimary: -1, lastSyncedAt: -1 })
    .lean<Pick<BilibiliAccountBindingDoc, "bilibiliUid" | "credentialStatus" | "isPrimary" | "uidBoundAt" | "lastSyncedAt" | "device" | "permissions" | "client">[]>();
  return { accounts: docs.map(toView) };
}

/**
 * Cross-user admin listing of account bindings. Returns metadata only — the
 * credential fields are `select:false`, so this can never surface a cookie.
 */
export interface AdminBilibiliAccountView extends BilibiliAccountView {
  userId: string;
}

export async function listBilibiliAccountsForAdmin(query: {
  search?: unknown;
  page?: unknown;
  limit?: unknown;
}): Promise<{ accounts: AdminBilibiliAccountView[]; total: number; page: number; limit: number }> {
  const page = Math.max(1, parseInt(String(query.page ?? 1), 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(String(query.limit ?? 20), 10) || 20));
  const search = typeof query.search === "string" ? query.search.trim() : "";

  const filter: Record<string, unknown> = {};
  if (search) {
    // 关键词进 `$regex` 前必须当字面量（`.`/`*` 会变通配符；病态模式会打满 mongod）。
    const keyword = escapeRegexLiteral(search);
    filter.$or = [
      { userId: { $regex: keyword, $options: "i" } },
      { bilibiliUid: { $regex: keyword, $options: "i" } },
    ];
  }

  const [docs, total] = await Promise.all([
    BilibiliAccountBindingModel.find(filter)
      .select("userId bilibiliUid credentialStatus isPrimary uidBoundAt lastSyncedAt device permissions client")
      .sort({ lastSyncedAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean<(Pick<BilibiliAccountBindingDoc, "userId" | "bilibiliUid" | "credentialStatus" | "isPrimary" | "uidBoundAt" | "lastSyncedAt" | "device" | "permissions" | "client">)[]>(),
    BilibiliAccountBindingModel.countDocuments(filter),
  ]);

  return {
    accounts: docs.map((doc) => ({ userId: doc.userId, ...toView(doc) })),
    total,
    page,
    limit,
  };
}

export async function removeBilibiliAccount(userId: string, rawUid: unknown): Promise<{ removed: boolean; uid: string }> {
  const uid = normalizeUid(rawUid);
  // 凭据存档删除就是隐私删除权的本体，软删除会留下可解密的密文。
  const result = await BilibiliAccountBindingModel.deleteOne({ userId, bilibiliUid: uid }); // soft-delete-exempt: 隐私删除权本体，软删除相当于留下可解密凭据
  if (result.deletedCount > 0) {
    await clearLegacyPrimaryIfNeeded(userId, uid);
  }
  return { removed: result.deletedCount > 0, uid };
}

export async function pruneBilibiliAccounts(userId: string, rawActiveUids: unknown): Promise<{ removed: string[]; activeCount: number }> {
  if (!Array.isArray(rawActiveUids)) {
    throw new BilibiliSyncError("activeUids 必须是数组", "BILIBILI_ACCOUNT_LIST_INVALID");
  }
  if (rawActiveUids.length > MAX_ACCOUNTS_PER_USER) {
    throw new BilibiliSyncError("账号数量超出限制", "BILIBILI_ACCOUNT_LIST_TOO_LARGE");
  }
  const activeUids = new Set<string>();
  for (const raw of rawActiveUids) {
    if (typeof raw === "string" && raw.trim()) {
      activeUids.add(normalizeUid(raw));
    }
  }
  const docs = await BilibiliAccountBindingModel.find({ userId }).select("bilibiliUid").lean<{ bilibiliUid: string }[]>();
  const stale = docs
    .map((doc) => doc.bilibiliUid)
    .filter((uid) => uid && !activeUids.has(uid));
  if (stale.length > 0) {
    // 客户端声明已不存在的账号，其密文存档保留等同残留凭据。
    await BilibiliAccountBindingModel.deleteMany({ userId, bilibiliUid: { $in: stale } }); // soft-delete-exempt: 客户端已注销该账号，密文留存即残留凭据
    for (const uid of stale) {
      await clearLegacyPrimaryIfNeeded(userId, uid);
    }
  }
  return { removed: stale, activeCount: activeUids.size };
}

/** 一次「解密查看」最多解多少条（与登录上报存档同一上限）。 */
export const MAX_ACCOUNT_REVEAL_ROWS = 50;

export interface BilibiliRevealedAccountCredential {
  userId: string;
  uid: string;
  status: "active" | "invalid" | "unknown";
  lastSyncedAt: string | null;
  /** 解密后的 Cookie 明文；失败/记录不存在时为 null，原因见 `error`。 */
  cookie: string | null;
  error?: "not-found" | "undecryptable";
}

/**
 * 把一批多账号绑定的凭据解密成明文（**仅** `/api/admin/bilibili-accounts/credentials` 用）。
 *
 * 契约与 `revealBilibiliCookieReports` 完全一致：超管 + 安全会话 + 逐次审计 + 单批上限 +
 * 失败逐条标记而不是整批 500。`credentialCiphertext` 等四个字段是 `select: false`，
 * 这里必须显式 `+` 取回，否则每条都会被判成 undecryptable。
 */
export async function revealBilibiliAccountCredentials(rawItems: unknown): Promise<BilibiliRevealedAccountCredential[]> {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new BilibiliSyncError("需要指定要解密的记录", "BILIBILI_REVEAL_ITEMS_REQUIRED", 400);
  }
  if (rawItems.length > MAX_ACCOUNT_REVEAL_ROWS) {
    throw new BilibiliSyncError(
      `单次最多解密 ${MAX_ACCOUNT_REVEAL_ROWS} 条记录`,
      "BILIBILI_REVEAL_ITEMS_TOO_MANY",
      413,
    );
  }

  const keys = rawItems.map((item) => {
    const record = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    const userId = typeof record.userId === "string" ? record.userId.trim() : "";
    if (!userId) throw new BilibiliSyncError("缺少用户标识", "BILIBILI_REVEAL_USER_REQUIRED", 400);
    return { userId, uid: normalizeUid(record.uid) };
  });

  const docs = await BilibiliAccountBindingModel.find({
    $or: keys.map((key) => ({ userId: key.userId, bilibiliUid: key.uid })),
  })
    .select(
      "+credentialCiphertext +credentialIv +credentialTag +credentialKeyVersion userId bilibiliUid credentialStatus lastSyncedAt",
    )
    .lean<BilibiliAccountBindingDoc[]>();

  const byKey = new Map(docs.map((doc) => [`${doc.userId}|${doc.bilibiliUid}`, doc] as const));

  return keys.map((key) => {
    const doc = byKey.get(`${key.userId}|${key.uid}`);
    if (!doc) {
      return { ...key, status: "unknown" as const, lastSyncedAt: null, cookie: null, error: "not-found" as const };
    }
    let cookie: string | null = null;
    let error: "undecryptable" | undefined;
    try {
      cookie = decryptStoredCredential(doc);
    } catch {
      error = "undecryptable";
    }
    return {
      ...key,
      status: doc.credentialStatus,
      lastSyncedAt: doc.lastSyncedAt ? new Date(doc.lastSyncedAt).toISOString() : null,
      cookie,
      ...(error ? { error } : {}),
    };
  });
}

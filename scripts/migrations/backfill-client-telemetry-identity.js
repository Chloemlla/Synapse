#!/usr/bin/env node
/**
 * 回填 client_telemetry_events 的可溯源 IP / 设备标识。
 *
 * 背景：遥测过去只存 sha256 短摘要（`ipHash` / `deviceHash`），无法回答「这个报错来自哪个 IP」。
 * 新写入的文档已经同时带密封值（`ipSealed` / `deviceSealed`），但**旧文档的明文从未被保存过**，
 * 单靠摘要无法反推。本脚本从同库其它仍保存明文的集合里反查：
 *
 *   ipHash          ← audit_logs.ip / ipbans.ipAddress / account_ip_signals.ipAddress
 *                     / device_fingerprints.ips
 *   deviceHash      ← auth_sessions.deviceId / device_trackings.deviceFingerprint
 *                     / device_fingerprints.fingerprintId / bilibili_cookie_reports.deviceId
 *
 * 反查是「摘要 → 明文」的字典匹配：脚本先把候选明文按与摄入侧完全相同的规则算成摘要，
 * 与遥测里的摘要对齐；对齐成功才写回 `ipPlain` / `devicePlain`。
 * **算不出摘要的候选一律跳过**，不做任何猜测——猜错比解不出更糟。
 *
 * 与运行时的关系：读取侧优先用 `ipPlain`，没有再看密封值；本脚本只是让历史空窗补齐。
 *
 *   node scripts/migrations/backfill-client-telemetry-identity.js            # dry-run，只报数
 *   node scripts/migrations/backfill-client-telemetry-identity.js --apply    # 写库
 *
 * 幂等：只处理 `ipPlain` / `devicePlain` 为空的文档，第二次跑命中 0。
 * 明文节点用 mongodb 驱动直连（生产镜像只有混淆后的 dist/，不能 import src/）。
 */
const crypto = require("node:crypto");
const { MongoClient } = require("mongodb");

const TELEMETRY = "client_telemetry_events";
const IP_SOURCES = [
  { collection: "audit_logs", field: "ip" },
  { collection: "ipbans", field: "ipAddress" },
  { collection: "account_ip_signals", field: "ipAddress" },
  { collection: "device_fingerprints", field: "ips", array: true },
];
const DEVICE_SOURCES = [
  { collection: "auth_sessions", field: "deviceId" },
  { collection: "device_trackings", field: "deviceFingerprint" },
  { collection: "device_fingerprints", field: "fingerprintId" },
  { collection: "bilibili_cookie_reports", field: "deviceId" },
];
/** 与 src/services/telemetryIdentity.ts 的 hashIdentityValue 逐字一致：sha256 前 32 位。 */
const MAX_CANDIDATES = 200_000;

function hashIdentityValue(value) {
  return crypto.createHash("sha256").update(String(value).trim()).digest("hex").slice(0, 32);
}

function getMongoConfig() {
  const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!uri) throw new Error("缺少 MONGO_URI / MONGODB_URI 环境变量");
  return { uri, database: process.env.MONGO_DB || "tts" };
}

function parseArgs(argv) {
  const args = { apply: false };
  for (const arg of argv) {
    if (arg === "--apply") args.apply = true;
    else if (arg === "--dry-run") args.apply = false;
    else if (arg === "--help" || arg === "-h") {
      console.log("用法：node scripts/migrations/backfill-client-telemetry-identity.js [--apply]");
      process.exit(0);
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  return args;
}

/** 收集「明文 → 摘要」字典。只收非空字符串，且长度与摄入侧上限一致。 */
async function collectCandidates(db, sources, maxLength) {
  const dictionary = new Map();
  for (const source of sources) {
    let collection;
    try {
      collection = db.collection(source.collection);
    } catch {
      continue;
    }
    let cursor;
    try {
      cursor = collection.find(
        { [source.field]: { $nin: [null, ""] } },
        { projection: { [source.field]: 1 }, limit: MAX_CANDIDATES },
      );
    } catch {
      // 集合不存在或字段形状不符：跳过这一源，不影响其它源。
      continue;
    }
    for await (const doc of cursor) {
      const raw = doc[source.field];
      const values = source.array && Array.isArray(raw) ? raw : [raw];
      for (const value of values) {
        if (typeof value !== "string") continue;
        const trimmed = value.trim();
        if (!trimmed || trimmed.length > maxLength) continue;
        dictionary.set(hashIdentityValue(trimmed), trimmed);
      }
    }
  }
  return dictionary;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { uri, database } = getMongoConfig();
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 15_000 });

  await client.connect();
  try {
    const db = client.db(database);
    const telemetry = db.collection(TELEMETRY);

    const ipDictionary = await collectCandidates(db, IP_SOURCES, 64);
    const deviceDictionary = await collectCandidates(db, DEVICE_SOURCES, 200);
    console.log(`候选字典：IP ${ipDictionary.size} 条、设备 ${deviceDictionary.size} 条`);

    const pending = await telemetry
      .find(
        {
          $or: [
            { ipHash: { $nin: [""] }, ipPlain: { $in: [null, ""] } },
            { deviceHash: { $nin: [""] }, devicePlain: { $in: [null, ""] } },
          ],
        },
        { projection: { _id: 1, ipHash: 1, deviceHash: 1, ipPlain: 1, devicePlain: 1 } },
      )
      .toArray();

    let ipHits = 0;
    let deviceHits = 0;
    let missed = 0;
    const operations = [];
    for (const doc of pending) {
      const set = {};
      const ip = doc.ipHash ? ipDictionary.get(doc.ipHash) : undefined;
      const device = doc.deviceHash ? deviceDictionary.get(doc.deviceHash) : undefined;
      if (ip && !doc.ipPlain) {
        set.ipPlain = ip;
        ipHits += 1;
      }
      if (device && !doc.devicePlain) {
        set.devicePlain = device;
        deviceHits += 1;
      }
      if (Object.keys(set).length === 0) {
        missed += 1;
        continue;
      }
      operations.push({ updateOne: { filter: { _id: doc._id }, update: { $set: set } } });
    }

    console.log(
      `待回填 ${pending.length} 条：IP 命中 ${ipHits}、设备命中 ${deviceHits}、无法反查 ${missed}`,
    );

    if (!args.apply) {
      console.log("dry-run：未写入。加 --apply 才会写库。");
      return;
    }
    if (operations.length === 0) {
      console.log("没有可写入的文档。");
      return;
    }
    const result = await telemetry.bulkWrite(operations, { ordered: false });
    console.log(`已写入：匹配 ${result.matchedCount} 条，修改 ${result.modifiedCount} 条。`);
  } finally {
    await client.close();
  }
}

main().catch((error) => {
  console.error(`回填失败：${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});

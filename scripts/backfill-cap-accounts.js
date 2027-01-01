#!/usr/bin/env node
/**
 * One-time idempotent backfill script for Cap `/accounts/sync`.
 *
 * Defaults to dry-run. Pass `--apply` to actually send batches to Cap.
 * Run AFTER Cap dashboard panels have been registered so Cap retains encrypted user IDs.
 */
const mongoose = require("mongoose");
const axios = require("axios");

const BATCH_SIZE = 1000;
const APPLY = process.argv.includes("--apply");

function resolveHttpsAvatar(url) {
  if (typeof url !== "string") return undefined;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 512 || !trimmed.startsWith("https://")) return undefined;
  return trimmed;
}

function extractFactors(user) {
  const factors = [];
  if (user.passkeyEnabled || (Array.isArray(user.passkeyCredentials) && user.passkeyCredentials.length > 0)) {
    factors.push("passkey");
  }
  if (user.totpEnabled) factors.push("totp");
  if (Array.isArray(user.backupCodes) && user.backupCodes.length > 0) factors.push("recovery_codes");
  if (typeof user.email === "string" && user.email.trim()) factors.push("email");
  return factors;
}

function buildRecord(user) {
  const id = String(user.id || user._id || "");
  const email = typeof user.email === "string" ? user.email.trim() : "";
  const username = typeof user.username === "string" ? user.username.trim() : "";
  const avatar = resolveHttpsAvatar(user.avatarUrl);
  const record = {
    id,
    emails: email ? [email] : [],
    usernames: username ? [username] : [],
    phones: [],
    label: (email || username || id).slice(0, 120),
    factors: extractFactors(user),
    traits: {
      role: String(user.role || "user"),
      status: String(user.accountStatus || "active"),
      riskTier: String(user.riskTier || "normal"),
      provider: String(user.authProvider || "local"),
    },
  };
  if (username) record.name = username.slice(0, 120);
  if (avatar) record.avatar = avatar;
  if (user.lastLoginAt) record.lastActive = user.lastLoginAt;
  if (user.createdAt) record.createdAt = user.createdAt;
  return record;
}

async function resolveCapConfig(db) {
  const rcDoc = await db.collection("runtime_config_settings").findOne({ key: "CAP_ACCOUNT_PROTECTION" });
  const rcVal = rcDoc && rcDoc.value ? rcDoc.value : {};
  const legacyDocs = await db.collection("cap_settings").find({ key: { $in: ["CAP_SITE_KEY", "CAP_SECRET_KEY", "CAP_API_ENDPOINT"] } }).toArray();
  const legacy = {};
  for (const d of legacyDocs) legacy[d.key] = d.value;

  const siteKey = String(rcVal.siteKey || legacy.CAP_SITE_KEY || process.env.CAP_SITE_KEY || "").trim();
  const secretKey = String(rcVal.secretKey || legacy.CAP_SECRET_KEY || process.env.CAP_SECRET_KEY || "").trim();
  const apiEndpoint = String(rcVal.apiEndpoint || legacy.CAP_API_ENDPOINT || process.env.CAP_API_ENDPOINT || "https://cap.chloemlla.com").trim().replace(/\/+$/, "");

  return { siteKey, secretKey, apiEndpoint };
}

async function main() {
  const mongoUri = process.env.MONGO_URI || process.env.MONGODB_URI;
  const dbName = process.env.MONGO_DB || undefined;
  if (!mongoUri) {
    throw new Error("Missing MONGO_URI / MONGODB_URI");
  }

  await mongoose.connect(mongoUri, dbName ? { dbName } : undefined);
  const db = mongoose.connection.db;
  const { siteKey, secretKey, apiEndpoint } = await resolveCapConfig(db);

  if (!siteKey || !secretKey) {
    throw new Error("Missing Cap siteKey or secretKey in runtime_config_settings / cap_settings / env");
  }

  const cursor = db
    .collection("users")
    .find(
      { $or: [{ deletedAt: { $exists: false } }, { deletedAt: null }, { deletedAt: 0 }] },
      {
        projection: {
          password: 0,
          passwordHash: 0,
          passwordCiphertext: 0,
          passwordIv: 0,
          passwordTag: 0,
          passwordWrappedDek: 0,
          totpSecret: 0,
        },
      },
    );

  let batch = [];
  let total = 0;
  let synced = 0;
  let failedCount = 0;

  const flush = async () => {
    if (!batch.length) return;
    if (!APPLY) {
      console.log(`[DRY-RUN] Would sync ${batch.length} accounts (sample id=${batch[0].id})`);
      batch = [];
      return;
    }
    const res = await axios.post(
      `${apiEndpoint}/${encodeURIComponent(siteKey)}/accounts/sync`,
      { secret: secretKey, accounts: batch },
      { headers: { "Content-Type": "application/json" }, timeout: 20000 },
    );
    const failed = Array.isArray(res.data?.failed) ? res.data.failed : [];
    synced += Math.max(0, batch.length - failed.length);
    failedCount += failed.length;
    if (failed.length > 0) {
      console.warn("[CapSync] Rejected entries:", JSON.stringify(failed));
    }
    batch = [];
  };

  while (await cursor.hasNext()) {
    const user = await cursor.next();
    if (!user || !(user.id || user._id)) continue;
    batch.push(buildRecord(user));
    total += 1;
    if (batch.length >= BATCH_SIZE) {
      await flush();
    }
  }
  await flush();

  console.log(JSON.stringify({ mode: APPLY ? "apply" : "dry-run", total, synced, failedCount }));
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});

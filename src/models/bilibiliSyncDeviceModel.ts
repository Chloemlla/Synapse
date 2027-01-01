import { mongoose } from "../services/infra/mongoService";

/**
 * 通过浏览器扩展接入的「异地设备」会话。
 *
 * 一条记录 = 一个 Synapse 账号在某台浏览器上的扩展授权。`oauthTokenId` 指向 OAuth access token：
 * 吊销设备时同步吊销这枚 token，这样即使扩展还攥着本地 Token 也拿不到新数据。
 * IP / UA 只存脱敏后的展示值，不存原文 —— 设备列表是给用户自己看的，不需要可回溯原件。
 */
export type BilibiliSyncDeviceStatus = "active" | "revoked";

export interface BilibiliSyncDeviceDoc {
  userId: string;
  deviceId: string;
  deviceLabel: string;
  ipMasked: string;
  userAgent: string;
  oauthTokenId: string;
  oauthClientId: string;
  status: BilibiliSyncDeviceStatus;
  lastHeartbeatAt: Date | null;
  lastFetchAt: Date | null;
  fetchCount: number;
  revokedAt: Date | null;
  revokedReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const bilibiliSyncDeviceSchema = new mongoose.Schema<BilibiliSyncDeviceDoc>(
  {
    userId: { type: String, required: true, index: true },
    deviceId: { type: String, required: true },
    deviceLabel: { type: String, required: true, default: "未命名设备" },
    ipMasked: { type: String, default: "unknown" },
    userAgent: { type: String, default: "unknown" },
    oauthTokenId: { type: String, required: true, index: true },
    oauthClientId: { type: String, required: true, default: "unknown" },
    status: { type: String, enum: ["active", "revoked"], default: "active", index: true },
    lastHeartbeatAt: { type: Date, default: null },
    lastFetchAt: { type: Date, default: null },
    fetchCount: { type: Number, default: 0 },
    revokedAt: { type: Date, default: null },
    revokedReason: { type: String, default: null },
  },
  {
    collection: "bilibili_sync_devices",
    timestamps: true,
  },
);

// 同一账号下同一浏览器只有一条设备记录；重新授权（新 token）走 upsert 覆盖。
bilibiliSyncDeviceSchema.index({ userId: 1, deviceId: 1 }, { unique: true });
bilibiliSyncDeviceSchema.index({ userId: 1, status: 1, lastHeartbeatAt: -1 });
bilibiliSyncDeviceSchema.index({ status: 1, lastFetchAt: -1 });

export const BilibiliSyncDeviceModel =
  (mongoose.models.BilibiliSyncDevice as mongoose.Model<BilibiliSyncDeviceDoc>) ||
  mongoose.model<BilibiliSyncDeviceDoc>("BilibiliSyncDevice", bilibiliSyncDeviceSchema);

import { mongoose } from "../services/infra/mongoService";

/**
 * B 站登录态保险库（跨设备同步用）。
 *
 * 一个 Synapse 账号一条记录：Cookie 以 AES-256-GCM 密文存放，三件套（密文/IV/AuthTag）
 * 全部 `select: false` —— 读取必须显式投影，漏写就会「解密失败」而不是把明文误发出去。
 * 脱敏 `DedeUserID` 单独存一份明文，用于在界面上显示「同步的是哪个 B 站账号」，
 * 它不足以登录，且与 `bilibili_sync.bilibiliUid` 同口径（数字串）。
 */
export interface BilibiliCookieVaultDoc {
  userId: string;
  /** 脱敏后的 DedeUserID（如 12***78），用于展示；原始 UID 不落库明文。 */
  biliUidMasked: string;
  /** Cookie 条数，用于摘要展示与异常监控。 */
  cookieCount: number;
  /** 所有持久 Cookie 中最晚的过期时间；会话级 Cookie 不参与。 */
  cookiesExpireAt: Date | null;
  cookieCiphertext?: string;
  cookieIv?: string;
  cookieTag?: string;
  cookieKeyVersion?: string;
  lastUploadAt: Date;
  lastUploadIpMasked: string;
  lastUploadUserAgent: string;
  /** 最近一次上传来自哪台设备（扩展的 deviceId）；网页端上传为 null。 */
  lastUploadDeviceId: string | null;
  /**
   * 用户主动销毁云端副本的时间。软删除：密文留在库里（取证/审计可追），但所有读写接口
   * 都把 `deletedAt != null` 视为「没有云端登录态」；重新上传会把该字段清回 null。
   */
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const bilibiliCookieVaultSchema = new mongoose.Schema<BilibiliCookieVaultDoc>(
  {
    userId: { type: String, required: true, unique: true, index: true },
    biliUidMasked: { type: String, required: true, default: "未知账号" },
    cookieCount: { type: Number, required: true, default: 0 },
    cookiesExpireAt: { type: Date, default: null },
    cookieCiphertext: { type: String, select: false },
    cookieIv: { type: String, select: false },
    cookieTag: { type: String, select: false },
    cookieKeyVersion: { type: String, select: false },
    lastUploadAt: { type: Date, required: true, default: () => new Date() },
    lastUploadIpMasked: { type: String, default: "unknown" },
    lastUploadUserAgent: { type: String, default: "unknown" },
    lastUploadDeviceId: { type: String, default: null },
    deletedAt: { type: Date, default: null },
  },
  {
    collection: "bilibili_cookie_vaults",
    timestamps: true,
  },
);

bilibiliCookieVaultSchema.index({ lastUploadAt: -1 });
// 有效记录索引：读路径一律带 deletedAt: null，避免把已销毁的副本当成可用来源。
bilibiliCookieVaultSchema.index({ userId: 1, deletedAt: 1 });

export const BilibiliCookieVaultModel =
  (mongoose.models.BilibiliCookieVault as mongoose.Model<BilibiliCookieVaultDoc>) ||
  mongoose.model<BilibiliCookieVaultDoc>("BilibiliCookieVault", bilibiliCookieVaultSchema);

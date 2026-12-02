/**
 * 「天时」的持久化模型。
 *
 * 两条隐私边界（写进 docs/governance/privacy-data-map.json）：
 * - 匿名测评只存题目与作答，**不存 IP、UA、设备指纹**，7 天 TTL 自动清除；
 * - 登录用户额外按派生键（`user:<sha256>`）累计误概念掌握度，不存原始 userId。
 */
import mongoose, { type Document, type Model, Schema } from "mongoose";

export const TIANSHI_SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

export interface TianshiAnswerRecord {
  itemId: string;
  optionId: string;
}

export type TianshiSessionMode = "quick" | "standard" | "domain" | "retest";

export interface ITianshiSession extends Document {
  sessionId: string;
  /** 组卷模式：快测 / 标准 / 主题闯关 / 变式复测。 */
  mode: TianshiSessionMode;
  /** 主题闯关选的域；其它模式为 null。 */
  domain: string | null;
  /** 复测会话指向的原会话。 */
  parentSessionId: string | null;
  /** 复测目标误概念 id。 */
  targets: string[];
  /** 令牌的 SHA-256（带域分隔），不存原文。 */
  tokenHash: string;
  /** 登录用户的派生键；匿名会话为 null。 */
  ownerKey: string | null;
  itemIds: string[];
  answers: TianshiAnswerRecord[];
  submittedAt: Date | null;
  createdAt: Date;
  expiresAt: Date;
}

const TianshiSessionSchema: Schema<ITianshiSession> = new Schema<ITianshiSession>(
  {
    sessionId: { type: String, required: true },
    mode: { type: String, default: "standard" },
    domain: { type: String, default: null },
    parentSessionId: { type: String, default: null },
    targets: { type: [String], default: [] },
    tokenHash: { type: String, required: true },
    ownerKey: { type: String, default: null },
    itemIds: { type: [String], default: [] },
    answers: {
      type: [
        new Schema<TianshiAnswerRecord>(
          {
            itemId: { type: String, required: true },
            optionId: { type: String, required: true },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    submittedAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true },
  },
  { collection: "tianshi_sessions" },
);

TianshiSessionSchema.index({ sessionId: 1 }, { unique: true });
// 物理 TTL：匿名测评无需长期保留，过期由 Mongo 清理。
TianshiSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
TianshiSessionSchema.index({ ownerKey: 1, createdAt: -1 });

// 显式标注 Model<ITianshiSession>：`mongoose.models.X` 的类型是 Model<any>，
// 与它做 `||` 联合后整个模型会退化成 any，itemIds/answers 的类型全部丢失。
export const TianshiSessionModel: Model<ITianshiSession> =
  (mongoose.models.TianshiSession as Model<ITianshiSession> | undefined) ||
  mongoose.model<ITianshiSession>("TianshiSession", TianshiSessionSchema);

export interface TianshiMasteryEntry {
  /** 被两个题面命中的次数。 */
  confirmed: number;
  /** 只被一个题面命中的次数。 */
  suspected: number;
  lastSeenAt: Date;
}

export interface ITianshiMastery extends Document {
  ownerKey: string;
  sessions: number;
  misconceptions: Record<string, TianshiMasteryEntry>;
  updatedAt: Date;
  createdAt: Date;
}

const TianshiMasterySchema: Schema<ITianshiMastery> = new Schema<ITianshiMastery>(
  {
    ownerKey: { type: String, required: true },
    sessions: { type: Number, default: 0 },
    misconceptions: { type: Schema.Types.Mixed, default: {} },
    updatedAt: { type: Date, default: Date.now },
    createdAt: { type: Date, default: Date.now },
  },
  { collection: "tianshi_mastery" },
);

TianshiMasterySchema.index({ ownerKey: 1 }, { unique: true });

export const TianshiMasteryModel: Model<ITianshiMastery> =
  (mongoose.models.TianshiMastery as Model<ITianshiMastery> | undefined) ||
  mongoose.model<ITianshiMastery>("TianshiMastery", TianshiMasterySchema);

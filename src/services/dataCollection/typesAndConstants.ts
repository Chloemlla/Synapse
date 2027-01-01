import { mongoose } from "../infra/mongoService";

// FilterQuery type definition for compatibility
export type FilterQuery<T> = {
  [P in keyof T]?:
    | T[P]
    | { $in: T[P][] }
    | { $ne: T[P] }
    | { $gt: T[P] }
    | { $gte: T[P] }
    | { $lt: T[P] }
    | { $lte: T[P] }
    | { $exists: boolean };
} & { _id?: any };

// 性能监控接口
export interface PerformanceStats {
  totalWrites: number;
  batchWrites: number;
  singleWrites: number;
  avgBatchSize: number;
  avgWriteTime: number;
  cacheHitRate: number;
  queueSize: number;
  errorCount: number;
  lastFlushTime: number;
  retryCount: number;
  failedRetries: number;
  dedupeHits: number;
}

// 健康状态接口
export interface HealthStatus {
  status: "healthy" | "degraded" | "unhealthy";
  uptime: number;
  queueUtilization: number;
  errorRate: number;
  avgWriteLatency: number;
  mongoConnected: boolean;
  lastError?: string;
  lastErrorTime?: number;
}

// 批量写入项接口
export interface BatchWriteItem {
  data: any;
  timestamp: number;
  retryCount: number;
}

export type StorageMode = "mongo" | "file" | "both";

// 排空上限，压在 shutdown.ts 的 8s 总宽限之内，给强制 processBatch 留出余量。
export const SHUTDOWN_DRAIN_MS = 5_000;

// 统一限制：键名长度、深度、键数量、数组长度、字符串长度与整体大小
export const MAX_KEY_LENGTH = 128;
export const MAX_DEPTH = 6;
export const MAX_KEYS_PER_OBJECT = 200;
export const MAX_ARRAY_LENGTH = 200;
export const MAX_STRING_LENGTH = 40960; // 40KB 字符
export const MAX_DETAILS_BYTES = 5 * 1024 * 1024; // 5MB

// MongoDB 数据收集 Schema（开启 strict 以拒绝未声明字段）
export const DataCollectionSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, index: true, maxlength: 128 },
    action: { type: String, required: true, index: true, maxlength: 128 },
    timestamp: { type: String, required: true, maxlength: 64 },
    details: { type: Object },
    // 智能分析增强字段（可选）
    riskScore: { type: Number, default: 0, min: 0, max: 1 },
    riskLevel: { type: String, enum: ["LOW", "MEDIUM", "HIGH", "CRITICAL"], default: "LOW", index: true },
    analysis: { type: Object },
    hash: { type: String, index: true, maxlength: 64 },
    duplicate: { type: Boolean, default: false, index: true },
    category: { type: String, index: true, maxlength: 64 },
    tags: { type: [String], default: [] },
  },
  {
    collection: "data_collections",
    strict: true,
    // 添加TTL索引：可选自动过期数据（默认禁用，可通过环境变量启用）
    ...(process.env.DATA_COLLECTION_TTL_DAYS
      ? {
          timestamps: true,
          expireAfterSeconds: parseInt(process.env.DATA_COLLECTION_TTL_DAYS, 10) * 86400,
        }
      : {}),
  },
);

// 复合索引优化常用查询
DataCollectionSchema.index({ timestamp: -1 });
DataCollectionSchema.index({ userId: 1, timestamp: -1 });
DataCollectionSchema.index({ action: 1, timestamp: -1 });
DataCollectionSchema.index({ riskLevel: 1, timestamp: -1 });
DataCollectionSchema.index({ duplicate: 1, hash: 1 });
DataCollectionSchema.index({ category: 1, timestamp: -1 });

export const DataCollectionModel =
  mongoose.models.DataCollection || mongoose.model("DataCollection", DataCollectionSchema);

import mongoose from "mongoose";
import logger from "../../utils/logger";

// GitHub Billing 配置文档接口
export interface GitHubBillingSettingDoc {
  key: string;
  value: string;
  updatedAt?: Date;
}

// GitHub Billing 多配置文档接口
export interface GitHubBillingMultiConfigDoc {
  configKey: "config1" | "config2" | "config3";
  url: string;
  method: string;
  headers: Record<string, string>;
  cookies: string;
  customerId?: string;
  headersCount: number;
  hasCookies: boolean;
  updatedAt: Date;
  createdAt: Date;
}

// GitHub Billing 配置 Schema
const GitHubBillingSettingSchema = new mongoose.Schema<GitHubBillingSettingDoc>(
  {
    key: { type: String, required: true, unique: true },
    value: { type: String, required: true },
    updatedAt: { type: Date, default: Date.now },
  },
  { collection: "github_billing_settings" },
);

// GitHub Billing 多配置 Schema
const GitHubBillingMultiConfigSchema = new mongoose.Schema<GitHubBillingMultiConfigDoc>(
  {
    configKey: { type: String, enum: ["config1", "config2", "config3"], required: true, unique: true },
    url: { type: String, required: true },
    method: { type: String, required: true, default: "GET" },
    headers: { type: mongoose.Schema.Types.Mixed, required: true, default: {} },
    cookies: { type: String, required: true, default: "" },
    customerId: { type: String },
    headersCount: { type: Number, default: 0 },
    hasCookies: { type: Boolean, default: false },
    updatedAt: { type: Date, default: Date.now },
    createdAt: { type: Date, default: Date.now },
  },
  { collection: "github_billing_multi_configs" },
);

export const GitHubBillingSettingModel =
  (mongoose.models.GitHubBillingSetting as mongoose.Model<GitHubBillingSettingDoc>) ||
  mongoose.model<GitHubBillingSettingDoc>("GitHubBillingSetting", GitHubBillingSettingSchema);

export const GitHubBillingMultiConfigModel =
  (mongoose.models.GitHubBillingMultiConfig as mongoose.Model<GitHubBillingMultiConfigDoc>) ||
  mongoose.model<GitHubBillingMultiConfigDoc>("GitHubBillingMultiConfig", GitHubBillingMultiConfigSchema);

// curl 命令解析结果接口
export interface ParsedCurlCommand {
  url: string;
  method: string;
  headers: Record<string, string>;
  cookies: string;
  customerId?: string;
}

// 多配置 curl 命令接口
export interface MultiCurlConfig {
  config1?: ParsedCurlCommand;
  config2?: ParsedCurlCommand;
  config3?: ParsedCurlCommand;
  lastUpdated: Date;
}

// 聚合计费数据接口
export interface AggregatedBillingData {
  totalBillableAmount: number;
  totalDiscountAmount: number;
  configCount: number;
  configs: {
    config1?: GitHubBillingUsage;
    config2?: GitHubBillingUsage;
    config3?: GitHubBillingUsage;
  };
  aggregatedRepoBreakdown: Record<string, number>;
  aggregatedOrgBreakdown: Record<string, number>;
  aggregatedDailyBreakdown: Record<string, number>;
  timestamp: string;
}

// GitHub Billing 折扣目标接口
export interface DiscountTarget {
  id: string;
  type: string;
}

// GitHub Billing 折扣详情接口
export interface DiscountDetail {
  targets: DiscountTarget[];
  percentage: number;
  targetAmount: number;
  uuid: string;
  startDate: number;
  endDate: number;
  discountType: string;
  fundingSource: string;
}

// GitHub Billing 使用项接口（新格式）
export interface GitHubUsageItem {
  billedAmount: number;
  totalAmount: number;
  discountAmount: number;
  quantity: number | null;
  product: string | null;
  repo: {
    name: string;
  };
  org: {
    name: string;
    avatarSrc: string;
    login: string;
  };
  usageAt: string;
}

// GitHub Billing 其他项接口（新格式）
export interface GitHubOtherItem {
  billedAmount: number;
  netAmount: number;
  discountAmount: number;
  usageAt: string;
}

// GitHub Billing 新响应格式接口
export interface GitHubBillingNewResponse {
  usage: GitHubUsageItem[];
  other: GitHubOtherItem[];
}

// GitHub Billing 折扣项接口
export interface BillingDiscount {
  isFullyApplied: boolean;
  currentAmount: number;
  targetAmount: number;
  percentage: number;
  uuid: string;
  targets: DiscountTarget[];
  discount: DiscountDetail;
  name: string | null;
}

// GitHub Billing 折扣响应接口
export interface GitHubBillingDiscountResponse {
  discounts: BillingDiscount[];
}

// GitHub Billing 使用情况响应接口
export interface GitHubBillingUsage {
  total_usage?: number;
  included_usage?: number;
  billable_usage?: number;
  usage_breakdown?: {
    actions: number;
    packages: number;
    codespaces: number;
    copilot: number;
  };
  billing_cycle?: {
    start_date: string;
    end_date: string;
  };
  // 新增字段：从折扣数据中提取的计费金额
  billable_amount?: number;
  discount_details?: BillingDiscount[];
  // 新增字段：支持新的usage数组格式
  total_discount_amount?: number;
  usage_details?: GitHubUsageItem[];
  other_details?: GitHubOtherItem[];
  repo_breakdown?: Record<string, number>;
  org_breakdown?: Record<string, number>;
  daily_breakdown?: Record<string, number>;
  // 兼容字段
  total_paid_minutes_used?: number;
  included_minutes?: number;
  minutes_used_breakdown?: Record<string, number>;
  timestamp?: string;
}

// GitHub Billing 缓存数据接口
export interface GitHubBillingCacheDoc {
  customerId: string;
  data: GitHubBillingUsage;
  lastUpdated: Date;
  expiresAt: Date;
  accessCount: number;
  lastAccessed: Date;
  createdAt: Date;
  priority: "low" | "medium" | "high";
}

// GitHub Billing API 日志接口
export interface GitHubBillingLogDoc {
  customerId: string;
  action: "fetch" | "cache_hit" | "cache_miss" | "error";
  timestamp: Date;
  duration?: number;
  success: boolean;
  errorMessage?: string;
  dataSize?: number;
  requestUrl?: string;
  statusCode?: number;
}

const GitHubBillingCacheSchema = new mongoose.Schema<GitHubBillingCacheDoc>(
  {
    customerId: { type: String, required: true, unique: true },
    data: { type: mongoose.Schema.Types.Mixed, required: true },
    lastUpdated: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true },
    accessCount: { type: Number, default: 0 },
    lastAccessed: { type: Date, default: Date.now },
    createdAt: { type: Date, default: Date.now },
    priority: { type: String, enum: ["low", "medium", "high"], default: "medium" },
  },
  { collection: "github_billing_cache" },
);

GitHubBillingCacheSchema.index({ expiresAt: 1 });
GitHubBillingCacheSchema.index({ lastAccessed: 1, accessCount: 1 });

export const GitHubBillingCacheModel =
  (mongoose.models.GitHubBillingCache as mongoose.Model<GitHubBillingCacheDoc>) ||
  mongoose.model<GitHubBillingCacheDoc>("GitHubBillingCache", GitHubBillingCacheSchema);

const GitHubBillingLogSchema = new mongoose.Schema<GitHubBillingLogDoc>(
  {
    customerId: { type: String, required: true },
    action: { type: String, enum: ["fetch", "cache_hit", "cache_miss", "error"], required: true },
    timestamp: { type: Date, default: Date.now },
    duration: { type: Number },
    success: { type: Boolean, required: true },
    errorMessage: { type: String },
    dataSize: { type: Number },
    requestUrl: { type: String },
    statusCode: { type: Number },
  },
  { collection: "github_billing_logs" },
);

// 90 天 TTL（与 translationLogModel 一致；普通 audit_logs 已收窄为 60 天）
GitHubBillingLogSchema.index({ timestamp: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

export const GitHubBillingLogModel =
  (mongoose.models.GitHubBillingLog as mongoose.Model<GitHubBillingLogDoc>) ||
  mongoose.model<GitHubBillingLogDoc>("GitHubBillingLog", GitHubBillingLogSchema);

export const CACHE_LIMIT_SWEEP_INTERVAL_MS = 5 * 60 * 1000;

/**
 * 处理折扣数据格式，提取计费金额
 */
export function processDiscountData(
  discountResponse: GitHubBillingDiscountResponse,
  customerId?: string,
): GitHubBillingUsage {
  logger.info(`[processDiscountData] 开始处理折扣数据，折扣项数量: ${discountResponse.discounts.length}`);

  // 计算总的计费金额（所有折扣项的 currentAmount 之和）
  let totalBillableAmount = 0;
  const processedDiscounts: BillingDiscount[] = [];

  discountResponse.discounts.forEach((discount, index) => {
    logger.info(`[processDiscountData] 处理折扣项 ${index + 1}:`);
    logger.info(`  - UUID: ${discount.uuid}`);
    logger.info(`  - 名称: ${discount.name || "未命名"}`);
    logger.info(`  - 当前金额: $${discount.currentAmount}`);
    logger.info(`  - 目标金额: $${discount.targetAmount}`);
    logger.info(`  - 是否完全应用: ${discount.isFullyApplied}`);
    logger.info(`  - 百分比: ${discount.percentage}%`);
    logger.info(`  - 目标数量: ${discount.targets.length}`);

    // 累加当前金额作为计费金额
    totalBillableAmount += discount.currentAmount || 0;
    processedDiscounts.push(discount);
  });

  logger.info(`[processDiscountData] 计算完成，总计费金额: $${totalBillableAmount}`);

  // 构造标准的 GitHubBillingUsage 格式
  const billingData: GitHubBillingUsage = {
    total_usage: totalBillableAmount,
    included_usage: 0,
    billable_usage: totalBillableAmount,
    usage_breakdown: {
      actions: 0,
      packages: 0,
      codespaces: 0,
      copilot: 0,
    },
    billing_cycle: {
      start_date: new Date().toISOString().split("T")[0],
      end_date: new Date().toISOString().split("T")[0],
    },
    // 新增字段：从折扣数据中提取的计费金额
    billable_amount: totalBillableAmount,
    discount_details: processedDiscounts,
  };

  // 如果提供了客户ID，则添加到结果中
  if (customerId && customerId !== "default") {
    (billingData as any).customerId = customerId;
  }

  logger.info(`[processDiscountData] 返回处理后的计费数据:`, {
    billable_amount: billingData.billable_amount,
    total_usage: billingData.total_usage,
    discount_count: processedDiscounts.length,
  });

  return billingData;
}

/**
 * 处理新的usage数组格式数据
 */
export function processUsageArrayData(
  usageResponse: GitHubBillingNewResponse,
  customerId?: string,
): GitHubBillingUsage {
  let totalBillableAmount = 0;
  let totalDiscountAmount = 0;
  const repoBreakdown: Record<string, number> = {};
  const orgBreakdown: Record<string, number> = {};
  const dailyBreakdown: Record<string, number> = {};

  // 处理usage数组
  usageResponse.usage.forEach((item) => {
    totalBillableAmount += item.billedAmount || 0;
    totalDiscountAmount += item.discountAmount || 0;

    // 按仓库统计
    if (item.repo?.name) {
      repoBreakdown[item.repo.name] = (repoBreakdown[item.repo.name] || 0) + (item.billedAmount || 0);
    }

    // 按组织统计
    if (item.org?.name) {
      orgBreakdown[item.org.name] = (orgBreakdown[item.org.name] || 0) + (item.billedAmount || 0);
    }

    // 按日期统计
    if (item.usageAt) {
      const date = item.usageAt.split("T")[0];
      dailyBreakdown[date] = (dailyBreakdown[date] || 0) + (item.billedAmount || 0);
    }
  });

  // 处理other数组
  usageResponse.other.forEach((item) => {
    totalBillableAmount += item.billedAmount || 0;
    totalDiscountAmount += item.discountAmount || 0;
  });

  // 构建标准化的计费数据
  const billingData: GitHubBillingUsage = {
    billable_amount: totalBillableAmount,
    total_discount_amount: totalDiscountAmount,
    usage_details: usageResponse.usage,
    other_details: usageResponse.other,
    repo_breakdown: repoBreakdown,
    org_breakdown: orgBreakdown,
    daily_breakdown: dailyBreakdown,
    total_paid_minutes_used: 0,
    included_minutes: 0,
    minutes_used_breakdown: {},
    timestamp: new Date().toISOString(),
  };

  // 如果有客户ID，添加到数据中
  if (customerId && customerId !== "default") {
    (billingData as any).customerId = customerId;
  }

  return billingData;
}

/**
 * 记录API日志到数据库
 */
export async function logApiActivity(logData: Partial<GitHubBillingLogDoc>): Promise<void> {
  try {
    if (mongoose.connection.readyState === 1) {
      await GitHubBillingLogModel.create({
        timestamp: new Date(),
        ...logData,
      });
    }
  } catch (error) {
    logger.error("记录API日志失败:", error);
  }
}

/**
 * 从数据库获取配置值
 */
export async function getConfigValue(key: string, defaultValue?: string): Promise<string | undefined> {
  try {
    if (mongoose.connection.readyState === 1) {
      const setting = await GitHubBillingSettingModel.findOne({ key });
      if (setting) {
        return setting.value;
      }
    }
    return defaultValue || process.env[key];
  } catch (error) {
    logger.error(`获取配置 ${key} 失败:`, error);
    return defaultValue || process.env[key];
  }
}

/**
 * 设置配置值到数据库
 */
export async function setConfigValue(key: string, value: string): Promise<void> {
  try {
    if (mongoose.connection.readyState === 1) {
      await GitHubBillingSettingModel.findOneAndUpdate({ key }, { value, updatedAt: new Date() }, { upsert: true });
    }
  } catch (error) {
    logger.error(`设置配置 ${key} 失败:`, error);
    throw error;
  }
}

/**
 * 传统格式响应结构校验：至少包含一个可识别的数值计费字段才算合法账单对象。
 */
export function isLegacyBillingResponse(data: unknown): boolean {
  if (!data || typeof data !== "object") return false;
  const record = data as Record<string, unknown>;
  const numericFields = [
    "total_usage",
    "billable_usage",
    "billable_amount",
    "total_discount_amount",
    "included_usage",
    "total_paid_minutes_used",
  ] as const;
  return numericFields.some((field) => typeof record[field] === "number");
}

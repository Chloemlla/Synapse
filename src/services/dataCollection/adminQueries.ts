import logger from "../../utils/logger";
import { mongoose } from "../infra/mongoService";
import { DataCollectionModel, type FilterQuery } from "./typesAndConstants";

export interface AdminQueryDeps {
  isMongoReady: () => boolean;
  recordError: (message: string, error: any) => void;
}

export async function listRecords(
  params: {
    page?: number;
    limit?: number;
    userId?: string;
    action?: string;
    start?: string;
    end?: string;
    sort?: "desc" | "asc";
    riskLevel?: string;
    category?: string;
  },
  deps: AdminQueryDeps,
): Promise<{ items: any[]; total: number; page: number; limit: number; executionTime: number }> {
  const startTime = Date.now();

  if (!deps.isMongoReady()) {
    throw new Error("MongoDB 未连接");
  }

  const Model = DataCollectionModel;
  const {
    page: _page = 1,
    limit: _limit = 20,
    userId,
    action,
    start,
    end,
    sort = "desc",
    riskLevel,
    category,
  } = params || {};

  // 安全分页参数
  const safePage = Number.isFinite(_page as number) ? Math.max(1, Math.floor(_page as number)) : 1;
  const safeLimitRaw = Number.isFinite(_limit as number) ? Math.max(1, Math.floor(_limit as number)) : 20;
  const safeLimit = Math.min(100, safeLimitRaw); // 限制最大每页100

  // 防止过大的skip值（可能导致性能问题）
  const skip = (safePage - 1) * safeLimit;
  if (skip > 10000) {
    throw new Error("页码过大，请使用更小的页码或使用时间范围过滤");
  }

  const query: FilterQuery<any> = {};

  // 仅允许字符串等值匹配，避免NoSQL注入
  if (typeof userId === "string" && userId.trim().length > 0) {
    // 验证userId格式
    if (!/^[a-zA-Z0-9_\-:@.]{1,128}$/.test(userId)) {
      throw new Error("无效的 userId 格式");
    }
    query.userId = userId.trim();
  }

  if (typeof action === "string" && action.trim().length > 0) {
    // 验证action格式
    if (!/^[a-zA-Z0-9_\-:.]{1,128}$/.test(action)) {
      throw new Error("无效的 action 格式");
    }
    query.action = action.trim();
  }

  // riskLevel 过滤
  if (typeof riskLevel === "string" && riskLevel.trim().length > 0) {
    const validRiskLevels = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];
    const upperRiskLevel = riskLevel.trim().toUpperCase();
    if (validRiskLevels.includes(upperRiskLevel)) {
      query.riskLevel = upperRiskLevel;
    }
  }

  // category 过滤
  if (typeof category === "string" && category.trim().length > 0) {
    query.category = category.trim();
  }

  // timestamp 过滤（ISO 字符串）；只接受有效日期
  const isValidISO = (s?: string) => {
    if (!s || typeof s !== "string") return false;
    const timestamp = Date.parse(s);
    return !Number.isNaN(timestamp) && timestamp > 0;
  };

  if (isValidISO(start) || isValidISO(end)) {
    query.timestamp = {} as any;
    if (isValidISO(start)) {
      (query.timestamp as any).$gte = new Date(start as string).toISOString();
    }
    if (isValidISO(end)) {
      (query.timestamp as any).$lte = new Date(end as string).toISOString();
    }
  }

  try {
    // 使用Promise.all并发执行count和find，提升性能
    const [total, items] = await Promise.all([
      Model.countDocuments(query).maxTimeMS(5000), // 5秒超时
      Model.find(query)
        .sort({ timestamp: sort === "asc" ? 1 : -1 })
        .skip(skip)
        .limit(safeLimit)
        .select("-encryptedRaw") // 默认不返回加密原始数据
        .lean()
        .maxTimeMS(10000), // 10秒超时
    ]);

    const executionTime = Date.now() - startTime;

    logger.debug("[DataCollection] List query completed", {
      query,
      total,
      returned: items.length,
      executionTime,
    });

    return { items, total, page: safePage, limit: safeLimit, executionTime };
  } catch (error) {
    logger.error("[DataCollection] List query failed:", error);
    deps.recordError("List query failed", error);
    throw error;
  }
}

export async function getRecordById(id: string, deps: AdminQueryDeps): Promise<any | null> {
  if (!deps.isMongoReady()) {
    throw new Error("MongoDB 未连接");
  }

  // 验证ObjectId格式
  if (!id || typeof id !== "string" || !mongoose.Types.ObjectId.isValid(id)) {
    logger.warn("[DataCollection] Invalid ObjectId format", { id });
    return null;
  }

  try {
    const Model = DataCollectionModel;
    const result = await Model.findById(id)
      .select("-encryptedRaw") // 默认不返回加密原始数据
      .lean()
      .maxTimeMS(5000); // 5秒超时

    return result;
  } catch (error) {
    logger.error("[DataCollection] getById failed:", error);
    deps.recordError("getById failed", error);
    throw error;
  }
}

export async function deleteRecordById(
  id: string,
  deps: AdminQueryDeps,
): Promise<{ deleted: boolean; executionTime: number }> {
  const startTime = Date.now();

  if (!deps.isMongoReady()) {
    throw new Error("MongoDB 未连接");
  }

  // 验证ObjectId格式
  if (!id || typeof id !== "string" || !mongoose.Types.ObjectId.isValid(id)) {
    logger.warn("[DataCollection] Invalid ObjectId format for deletion", { id });
    return { deleted: false, executionTime: Date.now() - startTime };
  }

  try {
    const Model = DataCollectionModel;
    const res = await Model.deleteOne({
      _id: new mongoose.Types.ObjectId(id),
    }).maxTimeMS(5000); // 5秒超时

    const executionTime = Date.now() - startTime;
    const deleted = (res.deletedCount || 0) > 0;

    if (deleted) {
      logger.info("[DataCollection] Record deleted", { id, executionTime });
    }

    return { deleted, executionTime };
  } catch (error) {
    logger.error("[DataCollection] deleteById failed:", error);
    deps.recordError("deleteById failed", error);
    throw error;
  }
}

export async function deleteRecordsBatch(
  ids: string[],
  deps: AdminQueryDeps,
): Promise<{ deletedCount: number; executionTime: number; errors: string[] }> {
  const startTime = Date.now();

  if (!deps.isMongoReady()) {
    throw new Error("MongoDB 未连接");
  }

  // 验证输入
  if (!Array.isArray(ids) || ids.length === 0) {
    return { deletedCount: 0, executionTime: Date.now() - startTime, errors: ["No valid IDs provided"] };
  }

  // 限制批量删除数量
  if (ids.length > 1000) {
    throw new Error("批量删除数量不能超过1000个");
  }

  const errors: string[] = [];

  // 验证并过滤有效的ObjectId
  const validIds = ids
    .filter((x) => {
      if (typeof x !== "string") {
        errors.push(`Invalid ID type: ${typeof x}`);
        return false;
      }
      if (!mongoose.Types.ObjectId.isValid(x)) {
        errors.push(`Invalid ObjectId format: ${x}`);
        return false;
      }
      return true;
    })
    .map((x) => new mongoose.Types.ObjectId(x as string));

  if (validIds.length === 0) {
    return { deletedCount: 0, executionTime: Date.now() - startTime, errors };
  }

  try {
    const Model = DataCollectionModel;
    const res = await Model.deleteMany({
      _id: { $in: validIds },
    }).maxTimeMS(30000); // 30秒超时

    const executionTime = Date.now() - startTime;
    const deletedCount = res.deletedCount || 0;

    logger.info("[DataCollection] Batch delete completed", {
      requested: ids.length,
      valid: validIds.length,
      deleted: deletedCount,
      executionTime,
    });

    return { deletedCount, executionTime, errors };
  } catch (error) {
    logger.error("[DataCollection] deleteBatch failed:", error);
    deps.recordError("deleteBatch failed", error);
    throw error;
  }
}

// 删除全部数据收集记录（管理员）
export async function deleteAllRecords(
  deps: AdminQueryDeps,
): Promise<{ deletedCount: number; executionTime: number }> {
  const startTime = Date.now();

  if (!deps.isMongoReady()) {
    throw new Error("MongoDB 未连接");
  }

  try {
    const Model = DataCollectionModel;

    // 先获取文档数量
    const before = await Model.estimatedDocumentCount().maxTimeMS(5000);

    // 执行删除操作（带超时）
    const ret = await Model.deleteMany({}).maxTimeMS(60000); // 60秒超时

    const deletedCount = typeof ret?.deletedCount === "number" ? ret.deletedCount : 0;
    const executionTime = Date.now() - startTime;

    logger.warn("[DataCollection] deleteAll completed", {
      before,
      deletedCount,
      executionTime,
    });

    return { deletedCount, executionTime };
  } catch (error) {
    logger.error("[DataCollection] deleteAll failed:", error);
    deps.recordError("deleteAll failed", error);
    throw error;
  }
}

// Action 版本：封装确认校验与响应体
export async function deleteAllRecordsAction(
  payload: { confirm?: boolean },
  deleteAllFn: () => Promise<{ deletedCount: number; executionTime: number }>,
): Promise<{ statusCode: number; body: any }> {
  if (!payload?.confirm) {
    return { statusCode: 400, body: { success: false, message: "confirm required" } };
  }

  try {
    const { deletedCount, executionTime } = await deleteAllFn();
    return {
      statusCode: 200,
      body: { success: true, deletedCount, executionTime },
    };
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    return {
      statusCode: 500,
      body: { success: false, message: "Failed to delete all records", error: errorMsg },
    };
  }
}

export async function getCollectionStats(deps: AdminQueryDeps) {
  if (!deps.isMongoReady()) {
    throw new Error("MongoDB 未连接");
  }

  const startTime = Date.now();

  try {
    const Model = DataCollectionModel;

    // 使用Promise.all并发执行多个聚合查询
    const [total, byAction, byRiskLevel, byCategory, last7days, duplicateCount] = await Promise.all([
      // 总文档数
      Model.estimatedDocumentCount().maxTimeMS(5000),

      // 按action分组统计
      Model.aggregate([
        { $group: { _id: "$action", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 50 }, // 限制返回前50个
      ])
        .option({ maxTimeMS: 10000 })
        .exec(),

      // 按风险等级分组统计
      Model.aggregate([{ $group: { _id: "$riskLevel", count: { $sum: 1 } } }, { $sort: { count: -1 } }])
        .option({ maxTimeMS: 10000 })
        .exec(),

      // 按类别分组统计
      Model.aggregate([
        { $match: { category: { $exists: true, $ne: null } } },
        { $group: { _id: "$category", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 20 }, // 限制返回前20个
      ])
        .option({ maxTimeMS: 10000 })
        .exec(),

      // 最近7天的时间序列统计
      (async () => {
        const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
        return Model.aggregate([
          { $match: { timestamp: { $gte: sevenDaysAgo } } },
          { $addFields: { tsDate: { $toDate: "$timestamp" } } },
          {
            $group: {
              _id: { $dateToString: { format: "%Y-%m-%d", date: "$tsDate" } },
              count: { $sum: 1 },
            },
          },
          { $sort: { _id: 1 } },
        ])
          .option({ maxTimeMS: 10000 })
          .exec();
      })(),

      // 重复记录统计
      Model.countDocuments({ duplicate: true }).maxTimeMS(5000),
    ]);

    const executionTime = Date.now() - startTime;

    logger.debug("[DataCollection] Stats query completed", {
      total,
      executionTime,
    });

    return {
      total,
      byAction,
      byRiskLevel,
      byCategory,
      last7days,
      duplicateCount,
      executionTime,
      collectionDate: new Date().toISOString(),
    };
  } catch (error) {
    logger.error("[DataCollection] getStats failed:", error);
    deps.recordError("getStats failed", error);
    throw error;
  }
}

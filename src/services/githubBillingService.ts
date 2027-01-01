import axios, { type AxiosRequestConfig } from "axios";
import logger from "../utils/logger";
import {
  type AggregatedBillingData,
  type GitHubBillingDiscountResponse,
  type GitHubBillingNewResponse,
  type GitHubBillingUsage,
  isLegacyBillingResponse,
  logApiActivity,
  type MultiCurlConfig,
  type ParsedCurlCommand,
  processDiscountData,
  processUsageArrayData,
} from "./githubBilling/typesAndHelpers";
import {
  deleteConfig as deleteConfigHelper,
  getAllMultiConfigs as getAllMultiConfigsHelper,
  getSavedCurlConfig as getSavedCurlConfigHelper,
  parseCurlCommand as parseCurlCommandHelper,
  saveCurlConfig as saveCurlConfigHelper,
} from "./githubBilling/curlConfig";
import {
  cacheBillingData as cacheBillingDataHelper,
  calculateIntelligentTTL as calculateIntelligentTTLHelper,
  clearCache as clearCacheHelper,
  clearExpiredCache as clearExpiredCacheHelper,
  enforceCacheLimit as enforceCacheLimitHelper,
  getCachedBillingData as getCachedBillingDataHelper,
  getCachedCustomerIds as getCachedCustomerIdsHelper,
  getCachedCustomersDetails as getCachedCustomersDetailsHelper,
  getCachePerformanceMetrics as getCachePerformanceMetricsHelper,
  recordCacheMetrics as recordCacheMetricsHelper,
  warmupLocks,
} from "./githubBilling/billingCache";

export class GitHubBillingService {
  /**
   * 解析 curl 命令
   */
  static parseCurlCommand(curlCommand: string): ParsedCurlCommand {
    return parseCurlCommandHelper(curlCommand);
  }

  /**
   * 保存解析的 curl 命令配置到 MongoDB（支持多配置）
   */
  static async saveCurlConfig(
    curlCommand: string,
    configKey: "config1" | "config2" | "config3" = "config1",
  ): Promise<ParsedCurlCommand> {
    return saveCurlConfigHelper(curlCommand, configKey, GitHubBillingService.parseCurlCommand);
  }

  /**
   * 获取保存的 curl 配置（从 MongoDB）
   */
  static async getSavedCurlConfig(
    configKey: "config1" | "config2" | "config3" = "config1",
  ): Promise<ParsedCurlCommand | null> {
    return getSavedCurlConfigHelper(configKey);
  }

  /**
   * 从缓存获取 GitHub Billing 数据（智能缓存策略）
   */
  static async getCachedBillingData(customerId: string, config?: ParsedCurlCommand): Promise<GitHubBillingUsage | null> {
    return getCachedBillingDataHelper(customerId, config, (id, cfg) => GitHubBillingService.warmupCache(id, cfg));
  }

  /**
   * 缓存预热 - 异步刷新即将过期的缓存
   *
   * 修复：预热必须绕过缓存直连上游，否则 fetchBillingData 会命中同一份未过期缓存
   * 并原样返回，导致"用旧数据续新 TTL"无限陈旧；同时加去重锁防扇出。
   */
  static async warmupCache(customerId: string, sourceConfig?: ParsedCurlCommand): Promise<void> {
    const lockKey = customerId || "default";
    const inFlight = warmupLocks.get(lockKey);
    if (inFlight) {
      await inFlight;
      return;
    }

    const task = (async () => {
      logger.info(`开始预热缓存 (客户ID: ${customerId})`);

      let config = sourceConfig;
      if (!config) {
        for (const configKey of ["config1", "config2", "config3"] as const) {
          const candidate = await GitHubBillingService.getSavedCurlConfig(configKey);
          if (candidate && (candidate.customerId || "default") === (customerId || "default")) {
            config = candidate;
            break;
          }
        }
      }
      if (!config) {
        throw new Error("未找到保存的配置");
      }

      // 绕过缓存直连上游取真数据。
      const targetCustomerId = config.customerId || "default";
      if (targetCustomerId !== (customerId || "default")) throw new Error("缓存客户与预热配置不匹配");
      const freshData = await GitHubBillingService.fetchSingleConfigData(config, true);

      const intelligentTTL = await GitHubBillingService.calculateIntelligentTTL(targetCustomerId);
      await GitHubBillingService.cacheBillingData(targetCustomerId, freshData, intelligentTTL);

      logger.info(`缓存预热完成 (客户ID: ${targetCustomerId}), TTL: ${intelligentTTL}分钟`);
    })().finally(() => {
      warmupLocks.delete(lockKey);
    });

    warmupLocks.set(lockKey, task);
    try {
      await task;
    } catch (error) {
      logger.error(`缓存预热失败 (客户ID: ${customerId}):`, error);
      throw error;
    }
  }

  /**
   * 计算智能TTL - 基于访问模式调整缓存时间
   */
  static async calculateIntelligentTTL(customerId: string): Promise<number> {
    return calculateIntelligentTTLHelper(customerId);
  }

  /**
   * 缓存大小限制和LRU淘汰
   */
  static async enforceCacheLimit(): Promise<void> {
    return enforceCacheLimitHelper();
  }

  /**
   * 缓存 GitHub Billing 数据（增强版）
   */
  static async cacheBillingData(customerId: string, data: GitHubBillingUsage, ttlMinutes: number = 60): Promise<void> {
    return cacheBillingDataHelper(customerId, data, ttlMinutes);
  }

  /**
   * 获取缓存性能统计
   */
  static async getCachePerformanceMetrics(): Promise<{
    totalEntries: number;
    hitRate: number;
    avgAccessCount: number;
    cacheSize: number;
    expiredEntries: number;
    topAccessedEntries: Array<{ customerId: string; accessCount: number }>;
  }> {
    return getCachePerformanceMetricsHelper();
  }

  /**
   * 记录缓存命中/未命中
   */
  static async recordCacheMetrics(customerId: string, hit: boolean): Promise<void> {
    return recordCacheMetricsHelper(customerId, hit);
  }

  /**
   * 请求 GitHub Billing 数据
   * @param bypassCache 为 true 时跳过缓存直连上游（供预热使用）
   */
  static async fetchBillingData(bypassCache = false): Promise<GitHubBillingUsage> {
    const startTime = Date.now();
    const config = await GitHubBillingService.getSavedCurlConfig();
    if (!config) {
      throw new Error("未找到保存的 curl 配置，请先调用 saveCurlConfig 方法");
    }

    const targetCustomerId = config.customerId || "default";

    logger.info(`[GitHub Billing API] 开始获取数据 - 客户ID: ${targetCustomerId}, 时间: ${new Date().toISOString()}`);

    // 检查缓存（如果有客户ID的话）；预热/强制刷新时绕过缓存。
    const cached =
      !bypassCache && config.customerId ? await GitHubBillingService.getCachedBillingData(targetCustomerId, config) : null;
    if (cached) {
      await GitHubBillingService.recordCacheMetrics(targetCustomerId, true);
      const duration = Date.now() - startTime;

      // 日志写入内部已吞掉异常且无下游依赖，不阻塞响应
      logApiActivity({
        customerId: targetCustomerId,
        action: "cache_hit",
        duration: duration,
        success: true,
        dataSize: JSON.stringify(cached).length,
      }).catch(() => undefined);

      logger.info(`[GitHub Billing API] 缓存命中 - 客户ID: ${targetCustomerId}, 耗时: ${duration}ms`);
      return cached;
    }

    // 记录缓存未命中
    await GitHubBillingService.recordCacheMetrics(targetCustomerId, false);
    logApiActivity({
      customerId: targetCustomerId,
      action: "cache_miss",
      success: true,
    }).catch(() => undefined);

    logger.info(`[GitHub Billing API] 缓存未命中，发起API请求 - 客户ID: ${targetCustomerId}`);

    // 使用配置中的 URL，不做任何修改
    const requestUrl = config.url;

    // 构建请求配置
    const requestConfig: AxiosRequestConfig = {
      method: config.method as any,
      url: requestUrl,
      headers: {
        ...config.headers,
        Cookie: config.cookies,
      },
      timeout: 30000,
      validateStatus: (status) => status < 500, // 允许 4xx 状态码
    };

    try {
      const apiStartTime = Date.now();
      logger.info(`[GitHub Billing API] 发起HTTP请求 - 客户ID: ${targetCustomerId}`);
      logger.info(`[GitHub Billing API] 请求配置:`, {
        method: requestConfig.method,
        url: requestConfig.url,
        headers: Object.keys(requestConfig.headers || {}),
        timeout: requestConfig.timeout,
      });

      const response = await axios(requestConfig);
      const apiDuration = Date.now() - apiStartTime;

      if (response.status !== 200) {
        logger.error(`[GitHub Billing API] 请求失败 - 状态码: ${response.status}`, {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
          data: response.data,
          customerId: targetCustomerId,
          duration: apiDuration,
        });
        throw new Error(`GitHub API 返回错误状态码: ${response.status} - ${response.statusText}`);
      }

      let billingData: GitHubBillingUsage;

      // 检查数据格式并相应处理
      if (response.data?.usage && Array.isArray(response.data.usage)) {
        logger.info("检测到新的usage数组格式数据，开始处理");
        const usageResponse = response.data as GitHubBillingNewResponse;
        billingData = processUsageArrayData(usageResponse, targetCustomerId);
      } else if (response.data?.discounts && Array.isArray(response.data.discounts)) {
        logger.info("检测到折扣格式数据，开始处理");
        const discountResponse = response.data as GitHubBillingDiscountResponse;
        billingData = processDiscountData(discountResponse, targetCustomerId);
      } else {
        // 传统格式：运行时结构校验，防止 HTML/垃圾被 as 断言后盲转成账单对象。
        if (!isLegacyBillingResponse(response.data)) {
          logger.error(`[GitHub Billing API] 响应缺少计费字段 - 客户ID: ${targetCustomerId}`);
          throw new Error("GitHub API 返回的数据格式无法识别或缺少计费字段");
        }
        // 传统格式处理
        logger.info("使用传统格式处理数据");
        billingData = response.data as GitHubBillingUsage;

        // 如果有客户ID，添加到数据中
        if (targetCustomerId && targetCustomerId !== "default") {
          (billingData as any).customerId = targetCustomerId;
        }
      }

      const dataSize = JSON.stringify(billingData).length;

      // 记录成功的API请求到数据库
      logApiActivity({
        customerId: targetCustomerId,
        action: "fetch",
        duration: apiDuration,
        success: true,
        dataSize: dataSize,
        requestUrl: requestUrl,
        statusCode: response.status,
      }).catch(() => undefined);

      logger.info(
        `[GitHub Billing API] 请求成功 - 客户ID: ${targetCustomerId}, API耗时: ${apiDuration}ms, 数据大小: ${dataSize} bytes`,
      );

      // 缓存数据（仅当有有效的客户ID时）
      if (config.customerId) {
        await GitHubBillingService.cacheBillingData(targetCustomerId, billingData);
      } else {
        logger.info(`[GitHub Billing API] 跳过缓存，因为没有客户ID - 使用折扣格式`);
      }

      const totalDuration = Date.now() - startTime;
      logger.info(`[GitHub Billing API] 完成数据获取和缓存 - 客户ID: ${targetCustomerId}, 总耗时: ${totalDuration}ms`);

      return billingData;
    } catch (error) {
      const errorDuration = Date.now() - startTime;

      // 记录错误到数据库
      await logApiActivity({
        customerId: targetCustomerId,
        action: "error",
        duration: errorDuration,
        success: false,
        errorMessage: error instanceof Error ? error.message : "未知错误",
        requestUrl: requestUrl,
        statusCode: axios.isAxiosError(error) ? error.response?.status : undefined,
      });

      logger.error(`[GitHub Billing API] 请求失败 - 客户ID: ${targetCustomerId}, 耗时: ${errorDuration}ms`);

      if (axios.isAxiosError(error)) {
        logger.error(`[GitHub Billing API] Axios错误详情:`, {
          message: error.message,
          code: error.code,
          status: error.response?.status,
          statusText: error.response?.statusText,
          responseData: error.response?.data,
          requestUrl: error.config?.url,
          requestMethod: error.config?.method,
          customerId: targetCustomerId,
          duration: errorDuration,
        });

        if (error.response?.status === 503) {
          throw new Error("GitHub API 服务暂时不可用 (503)，请稍后重试");
        } else if (error.response?.status === 401) {
          throw new Error("GitHub API 认证失败 (401)，请检查 Cookie 或 Token 是否有效");
        } else if (error.response?.status === 403) {
          throw new Error("GitHub API 访问被拒绝 (403)，可能是权限不足或请求频率过高");
        } else if (error.response?.status === 429) {
          throw new Error("GitHub API 请求频率限制 (429)，请稍后重试");
        }
      }

      logger.error("请求 GitHub Billing 数据失败:", error);
      throw new Error(`请求 GitHub Billing 数据失败: ${error instanceof Error ? error.message : "未知错误"}`);
    }
  }

  /**
   * 清除指定客户的缓存
   */
  static async clearCache(customerId: string): Promise<void> {
    return clearCacheHelper(customerId);
  }

  /**
   * 清除所有过期缓存
   */
  static async clearExpiredCache(): Promise<void> {
    return clearExpiredCacheHelper();
  }

  /**
   * 获取所有缓存的客户ID列表
   */
  static async getCachedCustomerIds(): Promise<string[]> {
    return getCachedCustomerIdsHelper();
  }

  /**
   * 获取所有缓存的客户详细信息
   */
  static async getCachedCustomersDetails(): Promise<
    Array<{
      customerId: string;
      lastFetched: string;
      billableAmount: number;
    }>
  > {
    return getCachedCustomersDetailsHelper();
  }

  /**
   * 获取所有多配置 curl 命令（从 MongoDB）
   */
  static async getAllMultiConfigs(): Promise<MultiCurlConfig | null> {
    return getAllMultiConfigsHelper();
  }

  /**
   * 删除指定的配置
   */
  static async deleteConfig(configKey: "config1" | "config2" | "config3"): Promise<void> {
    return deleteConfigHelper(configKey);
  }

  /**
   * 获取聚合的 GitHub 计费数据
   */
  static async fetchAggregatedBillingData(forceRefresh: boolean = false): Promise<AggregatedBillingData> {
    const multiConfig = await GitHubBillingService.getAllMultiConfigs();
    if (!multiConfig) {
      throw new Error("未找到保存的 curl 配置");
    }

    const results: AggregatedBillingData = {
      totalBillableAmount: 0,
      totalDiscountAmount: 0,
      configCount: 0,
      configs: {},
      aggregatedRepoBreakdown: {},
      aggregatedOrgBreakdown: {},
      aggregatedDailyBreakdown: {},
      timestamp: new Date().toISOString(),
    };

    // 并发获取所有配置的数据
    const fetchPromises: Promise<void>[] = [];

    for (const configKey of ["config1", "config2", "config3"] as const) {
      const config = multiConfig[configKey];
      if (config) {
        fetchPromises.push(
          GitHubBillingService.fetchSingleConfigData(config, forceRefresh)
            .then((data) => {
              results.configs[configKey] = data;
              results.configCount++;

              // 聚合数据
              results.totalBillableAmount += data.billable_amount || 0;
              results.totalDiscountAmount += data.total_discount_amount || 0;

              // 聚合仓库分布
              if (data.repo_breakdown) {
                Object.entries(data.repo_breakdown).forEach(([repo, amount]) => {
                  results.aggregatedRepoBreakdown[repo] = (results.aggregatedRepoBreakdown[repo] || 0) + amount;
                });
              }

              // 聚合组织分布
              if (data.org_breakdown) {
                Object.entries(data.org_breakdown).forEach(([org, amount]) => {
                  results.aggregatedOrgBreakdown[org] = (results.aggregatedOrgBreakdown[org] || 0) + amount;
                });
              }

              // 聚合日期分布
              if (data.daily_breakdown) {
                Object.entries(data.daily_breakdown).forEach(([date, amount]) => {
                  results.aggregatedDailyBreakdown[date] = (results.aggregatedDailyBreakdown[date] || 0) + amount;
                });
              }
            })
            .catch((error) => {
              logger.error(`获取 ${configKey} 数据失败:`, error);
              // 继续处理其他配置
            }),
        );
      }
    }

    await Promise.all(fetchPromises);

    if (results.configCount === 0) {
      throw new Error("所有配置都获取数据失败");
    }

    logger.info(`成功聚合 ${results.configCount} 个配置的数据`);
    return results;
  }

  /**
   * 获取单个配置的 GitHub 计费数据
   */
  private static async fetchSingleConfigData(
    config: ParsedCurlCommand,
    forceRefresh: boolean = false,
  ): Promise<GitHubBillingUsage> {
    const targetCustomerId = config.customerId || "default";
    const cached =
      !forceRefresh && config.customerId ? await GitHubBillingService.getCachedBillingData(targetCustomerId, config) : null;

    // 如果不强制刷新且有缓存，返回缓存数据
    if (!forceRefresh && cached) {
      logger.info(`使用缓存数据: ${targetCustomerId}`);
      return cached;
    }

    const startTime = Date.now();

    try {
      logger.info(`开始获取 GitHub 计费数据: ${config.url}`);

      const response = await axios({
        method: config.method as any,
        url: config.url,
        headers: {
          ...config.headers,
          // 补发 Cookie（curl 解析时 cookie 单独存放，不在 headers 里），
          // 否则聚合抓取必然未鉴权（401 或跳转登录页返回 HTML）。
          Cookie: config.cookies,
        },
        timeout: 30000,
        validateStatus: (status) => status >= 200 && status < 300,
      });

      const apiDuration = Date.now() - startTime;

      if (response.status !== 200) {
        await logApiActivity({
          action: "fetch",
          success: false,
          statusCode: response.status,
          customerId: targetCustomerId,
          duration: apiDuration,
        });
        throw new Error(`GitHub API 返回错误状态码: ${response.status} - ${response.statusText}`);
      }

      // 显式校验 content-type 为 JSON，避免把登录页 HTML 当账单缓存。
      const contentType = String(response.headers?.["content-type"] || "").toLowerCase();
      if (contentType && !contentType.includes("json")) {
        await logApiActivity({
          action: "fetch",
          success: false,
          statusCode: response.status,
          customerId: targetCustomerId,
          duration: apiDuration,
          errorMessage: `非 JSON 响应 (content-type: ${contentType})`,
        });
        throw new Error(`GitHub API 返回非 JSON 响应 (content-type: ${contentType})`);
      }

      let billingData: GitHubBillingUsage;

      // 检查数据格式并相应处理
      if (response.data?.usage && Array.isArray(response.data.usage)) {
        logger.info("检测到新的usage数组格式数据，开始处理");
        const usageResponse = response.data as GitHubBillingNewResponse;
        billingData = processUsageArrayData(usageResponse, targetCustomerId);
      } else if (response.data?.discounts && Array.isArray(response.data.discounts)) {
        logger.info("检测到折扣格式数据，开始处理");
        const discountResponse = response.data as GitHubBillingDiscountResponse;
        billingData = processDiscountData(discountResponse, targetCustomerId);
      } else {
        // 传统格式：运行时结构校验，防止 HTML/垃圾被 as 断言后盲转成账单对象。
        if (!isLegacyBillingResponse(response.data)) {
          await logApiActivity({
            action: "fetch",
            success: false,
            statusCode: response.status,
            customerId: targetCustomerId,
            duration: apiDuration,
            errorMessage: "响应数据缺少计费字段",
          });
          throw new Error("GitHub API 返回的数据格式无法识别或缺少计费字段");
        }
        logger.info("使用传统格式处理数据");
        billingData = response.data as GitHubBillingUsage;

        // 如果有客户ID，添加到数据中
        if (targetCustomerId && targetCustomerId !== "default") {
          (billingData as any).customerId = targetCustomerId;
        }
      }

      const dataSize = JSON.stringify(billingData).length;

      // 记录成功的API请求到数据库
      await logApiActivity({
        customerId: targetCustomerId,
        action: "fetch",
        duration: apiDuration,
        success: true,
        statusCode: response.status,
        dataSize: dataSize,
      });

      // 仅在有有效customerId时缓存数据
      if (config.customerId) {
        await GitHubBillingService.cacheBillingData(targetCustomerId, billingData);
      }

      logger.info(`成功获取计费数据: ${targetCustomerId}, 数据大小: ${dataSize} 字节`);
      return billingData;
    } catch (error) {
      const apiDuration = Date.now() - startTime;

      await logApiActivity({
        customerId: targetCustomerId,
        action: "fetch",
        duration: apiDuration,
        success: false,
        errorMessage: error instanceof Error ? error.message : String(error),
      });

      logger.error(`获取计费数据失败: ${targetCustomerId}`, error);
      throw error;
    }
  }
}

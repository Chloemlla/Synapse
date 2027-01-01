import mongoose from "mongoose";
import logger from "../../utils/logger";
import {
  getConfigValue,
  type GitHubBillingMultiConfigDoc,
  GitHubBillingMultiConfigModel,
  GitHubBillingSettingModel,
  type MultiCurlConfig,
  type ParsedCurlCommand,
  setConfigValue,
} from "./typesAndHelpers";

/**
 * 解析 curl 命令
 */
export function parseCurlCommand(curlCommand: string): ParsedCurlCommand {
  const result: ParsedCurlCommand = {
    url: "",
    method: "GET",
    headers: {},
    cookies: "",
  };

  // 提取 URL - 使用安全的解析方法避免ReDoS
  const urlPattern = /'([^']+)'/g;
  let urlMatch;
  let foundValidUrl = false;

  while ((urlMatch = urlPattern.exec(curlCommand)) !== null) {
    const url = urlMatch[1];

    // 安全的 URL 验证：检查主机名是否为 github.com 或其子域名
    try {
      const parsedUrl = new URL(url);
      const hostname = parsedUrl.hostname.toLowerCase();

      // 只允许 github.com 和其官方子域名
      if (hostname === "github.com" || hostname.endsWith(".github.com")) {
        result.url = url;
        foundValidUrl = true;

        // 提取 customer_id
        const customerIdMatch = url.match(/customer_id=(\d+)/);
        if (customerIdMatch) {
          result.customerId = customerIdMatch[1];
        }
        break;
      }
    } catch (_error) {}
  }

  if (!foundValidUrl) {
    throw new Error("curl 命令中未找到有效的 GitHub URL");
  }

  // 提取方法
  const methodMatch = curlCommand.match(/-X\s+(\w+)/);
  if (methodMatch) {
    result.method = methodMatch[1];
  }

  // 提取所有 headers - 使用安全的解析方法避免ReDoS
  const headerPattern = /-H\s+'([^']+)'/g;
  let headerMatch;
  while ((headerMatch = headerPattern.exec(curlCommand)) !== null) {
    const headerValue = headerMatch[1];
    const colonIndex = headerValue.indexOf(":");

    if (colonIndex > 0) {
      const key = headerValue.substring(0, colonIndex).trim();
      const value = headerValue.substring(colonIndex + 1).trim();

      if (key.toLowerCase() === "cookie") {
        result.cookies = value;
      } else {
        result.headers[key] = value;
      }
    }
  }

  // customer_id 现在是可选的，因为新的折扣格式可能不需要它
  if (!result.customerId) {
    logger.warn("curl 命令中未找到 customer_id 参数，将使用默认值或跳过客户ID验证");
  }

  // 验证必要的 headers 是否存在
  if (Object.keys(result.headers).length === 0 && !result.cookies) {
    throw new Error("curl 命令中未找到认证信息（headers 或 cookies）");
  }

  return result;
}

/**
 * 保存解析的 curl 命令配置到 MongoDB（支持多配置）
 */
export async function saveCurlConfig(
  curlCommand: string,
  configKey: "config1" | "config2" | "config3" = "config1",
  parseFn: (cmd: string) => ParsedCurlCommand = parseCurlCommand,
): Promise<ParsedCurlCommand> {
  const parsed = parseFn(curlCommand);

  try {
    if (mongoose.connection.readyState === 1) {
      // 保存到多配置集合
      const configDoc: Partial<GitHubBillingMultiConfigDoc> = {
        configKey,
        url: parsed.url,
        method: parsed.method,
        headers: parsed.headers,
        cookies: parsed.cookies,
        customerId: parsed.customerId,
        headersCount: Object.keys(parsed.headers).length,
        hasCookies: Boolean(parsed.cookies),
        updatedAt: new Date(),
      };

      await GitHubBillingMultiConfigModel.findOneAndUpdate({ configKey }, configDoc, {
        upsert: true,
        returnDocument: "after",
      });

      // 如果是 config1，同时保存到原有的单配置位置（向后兼容）
      if (configKey === "config1") {
        await setConfigValue("GITHUB_BILLING_URL", parsed.url);
        await setConfigValue("GITHUB_BILLING_METHOD", parsed.method);
        await setConfigValue("GITHUB_BILLING_HEADERS", JSON.stringify(parsed.headers));
        await setConfigValue("GITHUB_BILLING_COOKIES", parsed.cookies);

        if (parsed.customerId) {
          await setConfigValue("GITHUB_BILLING_CUSTOMER_ID", parsed.customerId);
        }
      }

      logger.info(`成功保存 GitHub Billing curl 配置 ${configKey} 到 MongoDB`);
    } else {
      throw new Error("MongoDB 连接未就绪");
    }
  } catch (error) {
    logger.error(`保存 GitHub Billing curl 配置 ${configKey} 失败:`, error);
    throw error;
  }

  return parsed;
}

/**
 * 获取保存的 curl 配置（从 MongoDB）
 */
export async function getSavedCurlConfig(
  configKey: "config1" | "config2" | "config3" = "config1",
): Promise<ParsedCurlCommand | null> {
  try {
    if (mongoose.connection.readyState === 1) {
      // 首先尝试从多配置集合获取
      const multiConfig = await GitHubBillingMultiConfigModel.findOne({ configKey });
      if (multiConfig) {
        return {
          url: multiConfig.url,
          method: multiConfig.method,
          headers: multiConfig.headers,
          cookies: multiConfig.cookies,
          customerId: multiConfig.customerId,
        };
      }
    }

    // 如果是 config1 且多配置中没有找到，回退到原有的单配置方式（向后兼容）
    if (configKey === "config1") {
      const url = await getConfigValue("GITHUB_BILLING_URL");
      if (!url) {
        return null;
      }

      const method = await getConfigValue("GITHUB_BILLING_METHOD", "GET");
      const headersStr = await getConfigValue("GITHUB_BILLING_HEADERS", "{}");
      const cookies = await getConfigValue("GITHUB_BILLING_COOKIES", "");
      const customerId = await getConfigValue("GITHUB_BILLING_CUSTOMER_ID");

      let parsedHeaders: Record<string, string> = {};
      try {
        parsedHeaders = JSON.parse(headersStr!);
      } catch (error) {
        logger.error("解析保存的 headers 失败:", error);
        throw new Error("保存的配置格式错误，请重新保存 curl 命令");
      }

      return {
        url,
        method: method!,
        headers: parsedHeaders,
        cookies: cookies!,
        customerId,
      };
    }

    return null;
  } catch (error) {
    logger.error(`获取保存的 curl 配置 ${configKey} 失败:`, error);
    if (error instanceof Error && error.message.includes("未找到保存的 curl 配置")) {
      throw error;
    }
    throw new Error(`获取配置失败: ${error instanceof Error ? error.message : "未知错误"}`);
  }
}

/**
 * 获取所有多配置 curl 命令（从 MongoDB）
 */
export async function getAllMultiConfigs(): Promise<MultiCurlConfig | null> {
  try {
    if (mongoose.connection.readyState !== 1) {
      logger.warn("MongoDB 连接未就绪，无法获取多配置");
      return null;
    }

    const configs = await GitHubBillingMultiConfigModel.find({});
    if (configs.length === 0) {
      return null;
    }

    const multiConfig: MultiCurlConfig = {
      lastUpdated: new Date(),
    };

    configs.forEach((config) => {
      multiConfig[config.configKey] = {
        url: config.url,
        method: config.method,
        headers: config.headers,
        cookies: config.cookies,
        customerId: config.customerId,
      };

      // 使用最新的更新时间
      if (config.updatedAt > multiConfig.lastUpdated) {
        multiConfig.lastUpdated = config.updatedAt;
      }
    });

    logger.info(`成功获取 ${configs.length} 个多配置`);
    return multiConfig;
  } catch (error) {
    logger.error("获取多配置失败:", error);
    return null;
  }
}

/**
 * 删除指定的配置
 */
export async function deleteConfig(configKey: "config1" | "config2" | "config3"): Promise<void> {
  try {
    if (mongoose.connection.readyState !== 1) {
      throw new Error("MongoDB 连接未就绪");
    }

    // soft-delete-exempt: ephemeral cache or admin config key cleanup
    const result = await GitHubBillingMultiConfigModel.deleteOne({ configKey });

    if (result.deletedCount === 0) {
      throw new Error(`配置 ${configKey} 不存在`);
    }

    // 如果删除的是 config1，同时清理原有的单配置数据（向后兼容）
    if (configKey === "config1") {
      // soft-delete-exempt: ephemeral cache or admin config key cleanup
      await GitHubBillingSettingModel.deleteMany({
        key: {
          $in: [
            "GITHUB_BILLING_URL",
            "GITHUB_BILLING_METHOD",
            "GITHUB_BILLING_HEADERS",
            "GITHUB_BILLING_COOKIES",
            "GITHUB_BILLING_CUSTOMER_ID",
          ],
        },
      });
    }

    logger.info(`成功删除配置 ${configKey}`);
  } catch (error) {
    logger.error(`删除配置 ${configKey} 失败:`, error);
    throw error;
  }
}

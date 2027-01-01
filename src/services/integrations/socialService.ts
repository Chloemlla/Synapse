import axios from "axios";
import logger from "../../utils/logger";
import { describeNetworkError } from "../infra/networkService";

export interface SocialResponse {
  success: boolean;
  data?: any;
  error?: string;
}

export class SocialService {
  // G7-48: shared upstream base URL, overridable via env.
  private static readonly BASE_URL = (process.env.XXAPI_BASE_URL || "https://v2.xxapi.cn/api").replace(/\/+$/, "");

  /**
   * 微博热搜
   * @returns 微博当前热搜榜单
   */
  public static async weiboHot(): Promise<SocialResponse> {
    try {
      logger.info("开始获取微博热搜");

      const response = await axios.get(`${SocialService.BASE_URL}/weibohot`, {
        timeout: 10000, // 10秒超时
        maxContentLength: 2 * 1024 * 1024,
      });

      logger.info("微博热搜获取完成", { status: response.status });

      return {
        success: true,
        data: response.data,
      };
    } catch (error) {
      logger.error("微博热搜获取失败", { error: describeNetworkError(error) });

      if (axios.isAxiosError(error)) {
        if (error.response) {
          return {
            success: false,
            error: `微博热搜获取失败: ${error.response.status} - ${error.response.data?.message || "服务器错误"}`,
          };
        } else if (error.request) {
          return {
            success: false,
            error: "社交媒体服务无响应，请稍后重试",
          };
        }
      }

      return {
        success: false,
        error: error instanceof Error ? error.message : "未知错误",
      };
    }
  }

  /**
   * 百度热搜
   * @returns 百度热搜数据
   */
  public static async baiduHot(): Promise<SocialResponse> {
    try {
      logger.info("开始获取百度热搜");

      const response = await axios.get(`${SocialService.BASE_URL}/baiduhot`, {
        timeout: 10000, // 10秒超时
        maxContentLength: 2 * 1024 * 1024,
      });

      logger.info("百度热搜获取完成", { status: response.status });

      return {
        success: true,
        data: response.data,
      };
    } catch (error) {
      logger.error("百度热搜获取失败", { error: describeNetworkError(error) });

      if (axios.isAxiosError(error)) {
        if (error.response) {
          return {
            success: false,
            error: `百度热搜获取失败: ${error.response.status} - ${error.response.data?.message || "服务器错误"}`,
          };
        } else if (error.request) {
          return {
            success: false,
            error: "社交媒体服务无响应，请稍后重试",
          };
        }
      }

      return {
        success: false,
        error: error instanceof Error ? error.message : "未知错误",
      };
    }
  }
}

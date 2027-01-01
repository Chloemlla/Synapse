import logger from "../../utils/logger";
import { redisService } from "../infra/redisService";

/**
 * 访问控制类配置的共享缓存层（页面可见性 / 普通管理员页面授权）。
 *
 * 为什么要有这一层：这两份配置在**每个已登录请求**上都会参与判定（导航、深链守卫、
 * 接口侧 `enforceSitePageAccess`、管理端 `requireAdminScope`），只靠进程内缓存的话，
 * 多实例部署时每台机器都要各自回源一次 Mongo；把结果放进 Redis 后同一次配置只回源一次。
 *
 * 分层与失效：
 *  - 进程内缓存 15 秒（各服务自己的那份）→ Redis 30 分钟 → Mongo；
 *  - **写入时两层一起清**：清进程内 + `DEL` 共享 key。其它实例最迟在进程内缓存过期后
 *    （≤15 秒）读到「Redis 里没有」而回源，所以跨实例生效时间仍是十几秒，而不是 30 分钟；
 *  - Redis 不可用或内容损坏时一律回落 Mongo：缓存是可重建数据，不能成为可用性单点。
 */

export const ACCESS_CONFIG_REDIS_TTL_MS = 30 * 60 * 1000;

/** 与 `redisService` 的约定一致：缓存类 key 用 `cache:<域>:<标识>` 命名空间。 */
export const PAGE_ACCESS_CONFIG_CACHE_KEY = "cache:page-access:config:v1";
export const ADMIN_SCOPE_CONFIG_CACHE_KEY = "cache:admin-scope:plain-pages:v1";

/** 读共享缓存；未命中、Redis 不可用或反序列化失败都返回 null（调用方回源）。 */
export async function readSharedConfig<T>(key: string): Promise<T | null> {
  let raw: string | null = null;
  try {
    raw = await redisService.getKey(key);
  } catch (error) {
    // redisService 自己的 getKey 已经吞过一次异常；测试替身与将来的实现都可能直接抛，
    // 这里再兜一层：缓存读失败只能是「未命中」，绝不能把权限判定打成 500。
    logger.warn("[AccessCache] 读取共享缓存失败，按未命中处理", {
      key,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as T;
    // 存进去的是对象；数组/标量说明这个 key 被别的写入方占用了，按未命中处理。
    // 数组也要排除：`typeof []` 是 "object"，直接放行会让调用方读到半个配置。
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed;
  } catch (error) {
    logger.warn("[AccessCache] 共享缓存内容无法解析，按未命中处理", {
      key,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/** 写共享缓存（30 分钟 TTL）。写失败不影响主流程。 */
export async function writeSharedConfig(key: string, value: unknown): Promise<void> {
  try {
    await redisService.setKey(key, JSON.stringify(value), ACCESS_CONFIG_REDIS_TTL_MS);
  } catch (error) {
    logger.warn("[AccessCache] 写共享缓存失败", {
      key,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/** 删共享缓存（配置变更后调用）。失败时只记录：进程内缓存已清，最坏等 TTL 过期。 */
export async function invalidateSharedConfig(key: string): Promise<void> {
  try {
    await redisService.deleteKeys([key]);
  } catch (error) {
    logger.warn("[AccessCache] 清理共享缓存失败", {
      key,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

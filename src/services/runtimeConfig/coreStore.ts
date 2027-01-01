import {
  buildRuntimeConfigDefaults,
  cloneRuntimeConfigDefaults,
  type RuntimeConfigDefaults,
} from "../../config/runtimeConfigDefaults";
import { type RuntimeConfigKey, RuntimeConfigModel } from "../../models/runtimeConfigModel";
import logger from "../../utils/logger";
import { mongoose } from "../infra/mongoService";
import {
  FALLBACK_BASE_URL,
  FALLBACK_FRONTEND_URL,
  HOT_CONFIG_CACHE_TTL_MS,
  RUNTIME_CONFIG_KEY_TO_PROP,
  SECURITY_CONFIG_CACHE_TTL_MS,
  SECURITY_CONFIG_KEYS,
} from "./typesAndConstants";

let runtimeConfigDefaults: RuntimeConfigDefaults = buildRuntimeConfigDefaults({
  baseUrl: FALLBACK_BASE_URL,
  frontendBaseUrl: FALLBACK_FRONTEND_URL,
  jwtSecret: "",
  adminPassword: "",
  serverStatusPassword: "",
  publicShortUrlEnabled: false,
  publicShortUrlPassword: "",
  generationCode: "",
  email: {
    enabled: false,
    resendDomain: "chloemlla.com",
    resendApiKey: "",
    quotaTotal: 100,
    outemailEnabled: false,
    outemailDomain: "chloemlla.com",
    outemailApiKey: "",
    outemailCode: "",
    outemailQuotaTotal: 100,
  },
});

let runtimeConfigCache: RuntimeConfigDefaults = cloneRuntimeConfigDefaults(runtimeConfigDefaults);
const loadedKeys = new Set<RuntimeConfigKey>();
let initialized = false;
let bilibiliExtensionMigrationChecked = false;
let bilibiliExtensionWriteRevision = 0;

const hotConfigCacheExpiry = new Map<RuntimeConfigKey, number>();

// G5-03: 周期刷新定时器——多实例部署下每个实例每 ~10s 重载一次 DB 配置，
// 让 getCachedConfig() 在所有实例上收敛到最新值（替代 Redis pub/sub 失效通道）。
let periodicRefreshTimer: NodeJS.Timeout | null = null;
const PERIODIC_REFRESH_INTERVAL_MS = 10_000;

export function getDefaults(): RuntimeConfigDefaults {
  return runtimeConfigDefaults;
}

export function setDefaults(next: RuntimeConfigDefaults): void {
  runtimeConfigDefaults = next;
}

export function getCache(): RuntimeConfigDefaults {
  return runtimeConfigCache;
}

export function setCache(next: RuntimeConfigDefaults): void {
  runtimeConfigCache = next;
}

export function getLoadedKeys(): Set<RuntimeConfigKey> {
  return loadedKeys;
}

export function markLoadedKey(key: RuntimeConfigKey): void {
  loadedKeys.add(key);
}

export function deleteLoadedKey(key: RuntimeConfigKey): void {
  loadedKeys.delete(key);
}

export function clearLoadedKeys(): void {
  loadedKeys.clear();
}

export function isInitialized(): boolean {
  return initialized;
}

export function setInitialized(value: boolean): void {
  initialized = value;
}

export function getBilibiliExtensionMigrationChecked(): boolean {
  return bilibiliExtensionMigrationChecked;
}

export function setBilibiliExtensionMigrationChecked(value: boolean): void {
  bilibiliExtensionMigrationChecked = value;
}

export function getBilibiliExtensionWriteRevision(): number {
  return bilibiliExtensionWriteRevision;
}

export function incrementBilibiliExtensionWriteRevision(): void {
  bilibiliExtensionWriteRevision += 1;
}

export function hotCacheTtlMs(key: RuntimeConfigKey): number {
  return SECURITY_CONFIG_KEYS.has(key) ? SECURITY_CONFIG_CACHE_TTL_MS : HOT_CONFIG_CACHE_TTL_MS;
}

export function isHotCacheFresh(key: RuntimeConfigKey): boolean {
  const expiresAt = hotConfigCacheExpiry.get(key);
  return expiresAt !== undefined && expiresAt > Date.now();
}

export function markHotCacheFresh(key: RuntimeConfigKey): void {
  hotConfigCacheExpiry.set(key, Date.now() + hotCacheTtlMs(key));
}

export function invalidateHotCache(key: RuntimeConfigKey): void {
  hotConfigCacheExpiry.delete(key);
}

export function clearHotCacheExpiry(): void {
  hotConfigCacheExpiry.clear();
}

export function getCacheValueForKey(key: RuntimeConfigKey): Record<string, unknown> {
  const prop = RUNTIME_CONFIG_KEY_TO_PROP[key];
  if (!prop) {
    // 未映射的 key（CDICT_DONATION）当前没有 getter 与缓存属性，视为空存储值。
    return {};
  }
  return runtimeConfigCache[prop] as unknown as Record<string, unknown>;
}

export async function readRuntimeConfigDoc(
  key: RuntimeConfigKey,
  options: {
    fallbackOnError?: () => { value: Record<string, unknown>; updatedAt?: Date } | null;
  } = {},
): Promise<{ value: Record<string, unknown>; updatedAt?: Date } | null> {
  // G5-02: Mongo 不可用 ≠ key 未配置。返回当前缓存值，避免 getter 落到 defaults 并写回缓存，
  // 那会把签名强制/IP 风控/管理口令等安全开关静默重置成默认值。
  if (mongoose.connection.readyState !== 1) {
    return { value: getCacheValueForKey(key) };
  }

  try {
    const doc = await RuntimeConfigModel.findOne({ key }).lean().exec();
    if (!doc?.value || typeof doc.value !== "object") return null;

    return {
      value: doc.value as Record<string, unknown>,
      updatedAt: doc.updatedAt,
    };
  } catch (error) {
    logger.warn("[RuntimeConfig] Failed to read runtime configuration", {
      configKey: key,
      error: error instanceof Error ? error.message : String(error),
      fallback: options.fallbackOnError ? "cache-or-defaults" : "none",
    });
    // G5-02: 读库抛错（抖动/超时）同样视为不可用，返回缓存，绝不落 defaults。
    return { value: getCacheValueForKey(key) };
  }
}

/**
 * G5-13: 带版本校验的写入（compare-and-swap）。
 * 以读到的 updatedAt 作为条件，两个管理员并发保存同一 key 时后写者匹配失败返回 409 语义的错误，
 * 避免"读-改-整体覆盖"互相吞更新（密钥类字段被覆盖回旧值尤其危险）。
 */
export async function writeRuntimeConfigDoc(
  key: RuntimeConfigKey,
  nextValue: Record<string, unknown>,
  expectedUpdatedAt?: Date,
): Promise<{ updatedAt: Date }> {
  const now = new Date();
  const filter: Record<string, unknown> = { key };
  const hasVersion = expectedUpdatedAt !== undefined;
  if (hasVersion) filter.updatedAt = expectedUpdatedAt;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = await RuntimeConfigModel.findOneAndUpdate(filter as any, { value: nextValue, updatedAt: now }, {
    upsert: !hasVersion,
    returnDocument: "after",
  }).exec();

  if (!result) {
    throw new Error("配置已被其他管理员修改，请刷新后重试");
  }
  return { updatedAt: now };
}

export function ensurePeriodicRefresh(onRefresh: () => Promise<void>): void {
  if (periodicRefreshTimer) return;
  periodicRefreshTimer = setInterval(() => {
    if (mongoose.connection.readyState === 1) {
      // force=true: 已初始化后仍强制重载，否则 initialize(false) 会因 initialized 短路不生效。
      onRefresh().catch((error) => {
        logger.warn("[RuntimeConfig] 周期刷新失败", {
          error: error instanceof Error ? error.message : String(error),
        });
      });
    }
  }, PERIODIC_REFRESH_INTERVAL_MS);
  periodicRefreshTimer.unref?.();
}

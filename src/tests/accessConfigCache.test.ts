import { beforeEach, describe, expect, it, jest } from "@jest/globals";

/**
 * 访问控制类配置的共享缓存层（Redis）。
 *
 * 钉三件事，都是「缓存坏了不能把权限判定带坏」的前提：
 *  1. 写入带 30 分钟 TTL；
 *  2. 非对象内容（标量 / 数组 / 坏 JSON）一律按未命中处理，绝不当成配置返回；
 *  3. Redis 抛错时读返回 null、写与删都吞掉 —— 缓存是可重建数据，不能成为可用性单点。
 */
jest.mock("../services/infra/redisService", () => ({
  redisService: {
    getKey: jest.fn(),
    setKey: jest.fn(),
    deleteKeys: jest.fn(),
  },
}));

jest.mock("../utils/logger", () => ({
  __esModule: true,
  default: { warn: jest.fn(), info: jest.fn(), error: jest.fn() },
}));

import { redisService } from "../services/infra/redisService";
import {
  ACCESS_CONFIG_REDIS_TTL_MS,
  PAGE_ACCESS_CONFIG_CACHE_KEY,
  invalidateSharedConfig,
  readSharedConfig,
  writeSharedConfig,
} from "../services/admin/accessConfigCache";

const mockRedis = redisService as unknown as {
  getKey: jest.Mock<Promise<string | null>, [string]>;
  setKey: jest.Mock<Promise<boolean>, [string, string, number?]>;
  deleteKeys: jest.Mock<Promise<number>, [string[]]>;
};

describe("访问控制配置的共享缓存", () => {
  beforeEach(() => {
    mockRedis.getKey.mockReset();
    mockRedis.setKey.mockReset().mockResolvedValue(true);
    mockRedis.deleteKeys.mockReset().mockResolvedValue(1);
  });

  it("写入带 30 分钟 TTL", async () => {
    await writeSharedConfig(PAGE_ACCESS_CONFIG_CACHE_KEY, { disabled: [] });
    expect(mockRedis.setKey).toHaveBeenCalledTimes(1);
    const [key, raw, ttl] = mockRedis.setKey.mock.calls[0];
    expect(key).toBe("cache:page-access:config:v1");
    expect(JSON.parse(raw)).toEqual({ disabled: [] });
    expect(ttl).toBe(ACCESS_CONFIG_REDIS_TTL_MS);
    expect(ACCESS_CONFIG_REDIS_TTL_MS).toBe(30 * 60 * 1000);
  });

  it("命中时返回对象", async () => {
    mockRedis.getKey.mockResolvedValue(JSON.stringify({ disabled: ["tts"], rolePages: { user: [], admin: [] } }));
    await expect(readSharedConfig(PAGE_ACCESS_CONFIG_CACHE_KEY)).resolves.toEqual({
      disabled: ["tts"],
      rolePages: { user: [], admin: [] },
    });
  });

  it.each([
    ["坏 JSON", "{not json"],
    ["标量", '"just-a-string"'],
    ["数组", "[1,2,3]"],
    ["null", "null"],
  ])("%s 按未命中处理（不会把配置读成半个对象）", async (_label, raw) => {
    mockRedis.getKey.mockResolvedValue(raw);
    await expect(readSharedConfig(PAGE_ACCESS_CONFIG_CACHE_KEY)).resolves.toBeNull();
  });

  it("未命中（键不存在）返回 null", async () => {
    mockRedis.getKey.mockResolvedValue(null);
    await expect(readSharedConfig(PAGE_ACCESS_CONFIG_CACHE_KEY)).resolves.toBeNull();
  });

  it("Redis 抛错时读返回 null、写与删都不抛", async () => {
    mockRedis.getKey.mockRejectedValue(new Error("boom"));
    mockRedis.setKey.mockRejectedValue(new Error("boom"));
    mockRedis.deleteKeys.mockRejectedValue(new Error("boom"));

    await expect(readSharedConfig(PAGE_ACCESS_CONFIG_CACHE_KEY)).resolves.toBeNull();
    await expect(writeSharedConfig(PAGE_ACCESS_CONFIG_CACHE_KEY, { disabled: [] })).resolves.toBeUndefined();
    await expect(invalidateSharedConfig(PAGE_ACCESS_CONFIG_CACHE_KEY)).resolves.toBeUndefined();
  });

  it("失效用的是删 key，而不是写空值（写空值会被当成命中）", async () => {
    await invalidateSharedConfig(PAGE_ACCESS_CONFIG_CACHE_KEY);
    expect(mockRedis.deleteKeys).toHaveBeenCalledWith([PAGE_ACCESS_CONFIG_CACHE_KEY]);
    expect(mockRedis.setKey).not.toHaveBeenCalled();
  });
});

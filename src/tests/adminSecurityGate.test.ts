import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import type { NextFunction, Request, Response } from "express";
import { requireAdminSecuritySession } from "../middleware/adminSecurityGate";
import { requireSecuritySession } from "../utils/securitySession";

/**
 * 管理端统一安全会话门禁（RC-32 / RC-41 收口）的契约。
 *
 * 三条纪律：
 * - 默认拒绝：除下面三类放行项，任何方法/路径都必须落到 `requireSecuritySession`；
 * - 放行项必须有理由：OPTIONS 是浏览器预检、`/user/profile*` 是自助资料（其中 verify 是建立会话的入口）、
 *   `verify-access` 与 `admin-scope/me` 是「确认自己是不是管理员」的自检；
 * - 路径按 `baseUrl + path` 判定：门禁挂在 `/api/admin` 上，直接写 `req.path` 会漏掉前缀。
 */
jest.mock("../utils/securitySession", () => ({
  requireSecuritySession: jest.fn(),
}));

const mockRequireSecuritySession = requireSecuritySession as jest.MockedFunction<typeof requireSecuritySession>;

type TestResponse = Response & { statusCode: number };

function makeReq(options: { method?: string; path?: string; baseUrl?: string }): Request {
  return {
    method: options.method ?? "GET",
    path: options.path ?? "/envs",
    baseUrl: options.baseUrl ?? "/api/admin",
    headers: {},
    body: {},
    user: { id: "u-1", role: "superadmin" },
  } as unknown as Request;
}

function makeRes(): TestResponse {
  const res: any = { statusCode: 200, payload: undefined };
  res.status = (code: number) => {
    res.statusCode = code;
    return res;
  };
  // 门禁把 403 透传时会链式调用 res.status(403).json({...})，替身必须提供 json。
  res.json = (payload: unknown) => {
    res.payload = payload;
    return res;
  };
  return res as TestResponse;
}

describe("requireAdminSecuritySession", () => {
  beforeEach(() => {
    mockRequireSecuritySession.mockReset();
    // 默认替身：会话缺失 —— 门禁应当把请求交给它并把 403 透传出去。
    mockRequireSecuritySession.mockImplementation(async (_req, res: Response) => {
      res.status(403).json({ error: "安全会话无效或已过期，请先建立安全会话" });
    });
  });

  it("普通管理端点交给安全会话校验（默认拒绝）", async () => {
    const next = jest.fn() as unknown as NextFunction;
    const res = makeRes();
    await requireAdminSecuritySession(makeReq({ path: "/envs" }), res, next);
    expect(mockRequireSecuritySession).toHaveBeenCalledTimes(1);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
  });

  it("OPTIONS 预检直接放行（浏览器预检不带自定义头）", async () => {
    const next = jest.fn() as unknown as NextFunction;
    await requireAdminSecuritySession(makeReq({ method: "OPTIONS", path: "/envs" }), makeRes(), next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(mockRequireSecuritySession).not.toHaveBeenCalled();
  });

  it.each([
    "/user/profile",
    "/user/profile/verify",
    "/user/avatar",
    "/user/fingerprint/status",
    "/verify-access",
    "/admin-scope/me",
  ])("放行不需要业务会话的入口：%s", async (path) => {
    const next = jest.fn() as unknown as NextFunction;
    await requireAdminSecuritySession(makeReq({ path }), makeRes(), next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(mockRequireSecuritySession).not.toHaveBeenCalled();
  });

  it("前缀放行不越界：/user/profiles 不是自助端点", async () => {
    const next = jest.fn() as unknown as NextFunction;
    const res = makeRes();
    await requireAdminSecuritySession(makeReq({ path: "/user/profiles" }), res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
  });

  it("路径按 baseUrl + path 组合判定（挂载前缀不能丢）", async () => {
    const next = jest.fn() as unknown as NextFunction;
    // 只给 path 不给 baseUrl 时，门禁看到的是 `/envs`，仍然属于管理面。
    await requireAdminSecuritySession(makeReq({ path: "/envs", baseUrl: "" }), makeRes(), next);
    expect(mockRequireSecuritySession).toHaveBeenCalledTimes(1);
    expect(next).not.toHaveBeenCalled();
  });

  it("写方法同样受管（POST/DELETE 不会因为方法不同被放行）", async () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      mockRequireSecuritySession.mockClear();
      const next = jest.fn() as unknown as NextFunction;
      await requireAdminSecuritySession(makeReq({ method, path: "/envs" }), makeRes(), next);
      expect(mockRequireSecuritySession).toHaveBeenCalledTimes(1);
      expect(next).not.toHaveBeenCalled();
    }
  });
});

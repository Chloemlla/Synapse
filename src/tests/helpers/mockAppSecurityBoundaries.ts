import type { NextFunction, Request, RequestHandler, Response } from "express";

const mockPassThrough = (_req: Request, _res: Response, next: NextFunction): void => next();
const mockMiddlewareGroup = new Proxy(mockPassThrough, {
  get: () => mockPassThrough,
});

/**
 * 每个 limiter 必须拥有**自己的函数身份**。
 *
 * 原先这里对所有 `*Limiter` 导出都返回同一个 mockPassThrough。而
 * src/routes/routeModules/knownMiddleware.ts 的 knownMountLimiters 是 `Map<函数引用, 名字>`，
 * 身份全同 ⇒ 40 条注册塌成同一个键、只剩最后插入的那个名字赢，于是治理校验把任意
 * limiter 都读成 "ttsLimiter"，同一次校验里两条自相矛盾的消息一起出现：
 *   middleware-consistency-violation: has rate limiter "ttsLimiter" ... not declared in rateLimitPolicy.limiters
 *   rate-limit-not-found: declares rateLimitPolicy.mode="mount" with limiter "adminLimiter" but it is not found ...
 * assertRouteGovernance() 是 throw 的 ⇒ 十几个路由套件在 import 阶段整组阵亡。
 * 替身要保持的正是「可区分」：按名字缓存，一个名字一个函数。
 */
const mockLimiterStubs = new Map<string, RequestHandler>();

function mockLimiterStub(name: string): RequestHandler {
  let handler = mockLimiterStubs.get(name);
  if (!handler) {
    handler = (_req: Request, _res: Response, next: NextFunction): void => next();
    Object.defineProperty(handler, "name", { value: name });
    mockLimiterStubs.set(name, handler);
  }
  return handler;
}

// express-rate-limit 的 default/rateLimit 每次调用都给新身份：真实代码里一个 limiter
// 一次调用，身份若再共用，上面的 Map 会重蹈覆辙。
let mockRateLimitCalls = 0;
function mockFreshLimiter(): RequestHandler {
  mockRateLimitCalls += 1;
  return mockLimiterStub(`rateLimit#${mockRateLimitCalls}`);
}

jest.mock("../../middleware/ipCheck", () => ({
  ipCheckMiddleware: mockPassThrough,
}));

jest.mock("../../middleware/tamperProtection", () => ({
  tamperProtectionMiddleware: mockPassThrough,
}));

/**
 * 封禁检查同样直通。
 *
 * ipBanCheck 在 Redis 与 Mongo 都问不到时是 fail-closed 的 503（G1-06），
 * 而整 app 级套件（import ../app）没有 Mongo ⇒ 每个请求都被它拦在 503，
 * CI 日志里「封禁状态查询不可用，拒绝请求（fail-closed）」单次跑出 33 行。
 * 这些套件的职责不是封禁语义（logRoutes 验上传与取回、totp-login 验登录流程），
 * 所以把封禁中间件直通；真要验封禁的套件请显式 jest.unmock 自己接管。
 * 保留 requireActual 列：warmupBanCache / isIPBannedFromCache 等会被其他模块引用。
 */
jest.mock("../../middleware/ipBanCheck", () => ({
  // 只给 app 真正导入的三个名字（securityPipeline 用 ipBanCheckWithRateLimit、wsService 用
  // isIPBannedFromCache、turnstile/ipBan 用 clearIPBanCache）。
  // 不能用 jest.requireActual 兑：真模块会顺带拖进 securityPolicy → routes/index → 整棵路由树，
  // 在 jest 的模块表里形成新的 CJS 循环，表现为 barrel 里的值在求值时刻还是 undefined
  // （authController 套件就是因此报 "Cannot read properties of undefined (reading 'register')"）。
  ipBanCheckWithRateLimit: [mockPassThrough],
  ipBanCheckMiddleware: mockPassThrough,
  isIPBannedFromCache: () => ({ banned: false }),
  clearIPBanCache: jest.fn(),
}));

jest.mock("../../middleware/routeLimiters", () =>
  new Proxy(
    {
      __esModule: true,
      createLimiter: (opts?: { name?: string }) => mockLimiterStub(opts?.name || "createdLimiter"),
      createBurstConcurrencyGuard: (opts: { name: string }) => mockLimiterStub(opts.name),
      getRateLimitMetricsSnapshot: () => ({
        total429Hits: 0,
        byLimiter: {},
        byCategory: {},
        hotIps: [],
        hotRoutes: [],
      }),
    },
    {
      get(target, property, receiver) {
        if (Reflect.has(target, property)) {
          return Reflect.get(target, property, receiver);
        }
        return typeof property === "string" && (property.endsWith("Limiter") || property.endsWith("Guard"))
          ? mockLimiterStub(property)
          : undefined;
      },
    },
  ),
);

jest.mock("../../middleware/rateLimiter", () =>
  new Proxy(
    {
      __esModule: true,
      createLimiter: (opts?: { name?: string }) => mockLimiterStub(opts?.name || "createdLimiter"),
      resourceLimiter: mockMiddlewareGroup,
    },
    {
      get(target, property, receiver) {
        if (Reflect.has(target, property)) {
          return Reflect.get(target, property, receiver);
        }
        return typeof property === "string" && (property.endsWith("Limiter") || property.endsWith("Guard"))
          ? mockLimiterStub(property)
          : undefined;
      },
    },
  ),
);

jest.mock("express-rate-limit", () => ({
  __esModule: true,
  default: () => mockFreshLimiter(),
  rateLimit: () => mockFreshLimiter(),
}));

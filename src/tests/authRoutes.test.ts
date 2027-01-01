import type { NextFunction, Request, Response } from "express";

const mockNoopHandler = (_req: Request, _res: Response, next?: NextFunction) => next?.();

jest.mock("../controllers/authController", () => ({
  AuthController: {
    register: jest.fn(mockNoopHandler),
    login: jest.fn(mockNoopHandler),
    getAuthProvidersPublicConfig: jest.fn(mockNoopHandler),
    getGoogleAuthConfig: jest.fn(mockNoopHandler),
    googleAuth: jest.fn(mockNoopHandler),
    googleBindSession: jest.fn(mockNoopHandler),
    googleBind: jest.fn(mockNoopHandler),
    getProviderBindSession: jest.fn(mockNoopHandler),
    confirmProviderBind: jest.fn(mockNoopHandler),
    getCurrentUser: jest.fn(mockNoopHandler),
    listSessions: jest.fn(mockNoopHandler),
    revokeSessionDevice: jest.fn(mockNoopHandler),
    establishSession: jest.fn(mockNoopHandler),
    passkeyVerify: jest.fn(mockNoopHandler),
    verifyEmailLink: jest.fn(mockNoopHandler),
    verifyEmail: jest.fn(mockNoopHandler),
    sendVerifyEmail: jest.fn(mockNoopHandler),
    forgotPassword: jest.fn(mockNoopHandler),
    validateResetToken: jest.fn(mockNoopHandler),
    // 账号安全中心（da80d741）新增的控制器方法：替身漏一个导出，路由注册时就会抛
    // 「argument handler must be a function」，整套件以「看起来像业务坏了」的方式挂掉。
    getSecuritySummary: jest.fn(mockNoopHandler),
    resetPasswordLink: jest.fn(mockNoopHandler),
    resetPassword: jest.fn(mockNoopHandler),
  },
}));

jest.mock("../controllers/auth/linuxDoAuthController", () => ({
  LinuxDoAuthController: {
    getConfig: jest.fn(mockNoopHandler),
    start: jest.fn(mockNoopHandler),
    callbackGet: jest.fn(mockNoopHandler),
    callback: jest.fn(mockNoopHandler),
    exchangeTicket: jest.fn(mockNoopHandler),
  },
}));

jest.mock("../controllers/auth/mobileLoginController", () => ({
  MobileLoginController: {
    createChallenge: jest.fn(mockNoopHandler),
    scanChallenge: jest.fn(mockNoopHandler),
    confirmChallenge: jest.fn(mockNoopHandler),
    pollChallenge: jest.fn(mockNoopHandler),
    issueClientToken: jest.fn(mockNoopHandler),
    exchangeClientToken: jest.fn(mockNoopHandler),
    rotateClientToken: jest.fn(mockNoopHandler),
    revokeClientToken: jest.fn(mockNoopHandler),
    createIntegrityChallenge: jest.fn(mockNoopHandler),
  },
}));

jest.mock("../middleware/authValidation", () => ({
  validateAuthInput: jest.fn(mockNoopHandler),
}));

jest.mock("../middleware/authenticateToken", () => ({
  authenticateToken: jest.fn(mockNoopHandler),
}));

jest.mock("../middleware/userDataLogger", () => ({
  logUserData: jest.fn(mockNoopHandler),
}));

const { shouldSkipLinuxDoCallbackRateLimit } = require("../routes/authRoutes") as typeof import("../routes/authRoutes.js");

function makeRequest(method: string, query: Request["query"]): Request {
  return { method, query } as Request;
}

describe("authRoutes", () => {
  describe("shouldSkipLinuxDoCallbackRateLimit", () => {
    it("skips provider error and completion-parameter GET callbacks", () => {
      expect(shouldSkipLinuxDoCallbackRateLimit(makeRequest("GET", { error: "access_denied" }))).toBe(true);
      expect(shouldSkipLinuxDoCallbackRateLimit(makeRequest("GET", { error: ["access_denied"] }))).toBe(true);
      expect(shouldSkipLinuxDoCallbackRateLimit(makeRequest("GET", { ticket: "relay-ticket" }))).toBe(true);
      expect(shouldSkipLinuxDoCallbackRateLimit(makeRequest("GET", { sessionToken: "bind-session" }))).toBe(true);
      expect(shouldSkipLinuxDoCallbackRateLimit(makeRequest("GET", { status: "bound" }))).toBe(true);
      expect(shouldSkipLinuxDoCallbackRateLimit(makeRequest("GET", { code: "code", state: "state" }))).toBe(false);
      expect(shouldSkipLinuxDoCallbackRateLimit(makeRequest("POST", { error: "access_denied" }))).toBe(false);
      expect(shouldSkipLinuxDoCallbackRateLimit(makeRequest("GET", { error: "   " }))).toBe(false);
    });
  });
});

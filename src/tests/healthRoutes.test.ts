const request = require("supertest");
const express = require("express");

jest.mock("../config/startupDiagnostics", () => ({
  getStartupDiagnosticsReport: jest.fn(() => ({
    summary: { requiredFailures: 0, optionalFailures: 1, total: 3 },
    dependencies: [
      { name: "mongo", required: true, status: "ok" },
      { name: "redis", required: false, status: "missing" },
    ],
  })),
}));

jest.mock("../services/infra/mongoService", () => {
  // 只替掉 isConnected，mongoose 本体必须用真的：config.ts → runtimeConfigModel 在模块加载时
  // 就要 new mongoose.Schema(...)，原先把整个模块替成 { isConnected } 后 Schema 是 undefined，
  // 套件在 import 阶段就死（"Cannot read properties of undefined (reading 'Schema')"）。
  const actual = jest.requireActual("../services/infra/mongoService");
  return { ...actual, isConnected: jest.fn(() => true) };
});

jest.mock("../middleware/routeLimiters", () => ({
  createLimiter: jest.fn(() => (_req, _res, next) => next()),
  adminLimiter: (_req, _res, next) => next(),
}));

jest.mock("../services/ws/wsService", () => ({
  wsService: {
    getConnectionCount: jest.fn(() => 7),
  },
}));

jest.mock("../services/config/configurationNoticeService", () => ({
  notifyAdminsForFrontendVisit: jest.fn().mockResolvedValue({ notified: true, issueCount: 1 }),
}));

jest.mock("../tts/tts.readiness", () => ({
  getTtsProviderCapabilityReadiness: jest.fn().mockResolvedValue([
    {
      name: "openai",
      required: false,
      status: "ready",
      message: "OpenAI TTS 已配置",
      active: true,
      configured: true,
    },
    {
      name: "fish",
      required: false,
      status: "skipped",
      message: "Fish Audio TTS 未启用",
      active: false,
      configured: false,
    },
    {
      name: "edge",
      required: false,
      status: "skipped",
      message: "微软内置语音未启用",
      active: false,
      configured: true,
    },
  ]),
}));

jest.mock("../middleware/authenticateToken", () => ({
  authenticateToken: (req, _res, next) => {
    req.user = req.headers["x-test-role"]
      ? { role: req.headers["x-test-role"] }
      : undefined;
    next();
  },
}));

const healthRoutesModule = require("../routes/healthRoutes");
const healthRoutes = healthRoutesModule.default || healthRoutesModule;
const { notifyAdminsForFrontendVisit } = require("../services/config/configurationNoticeService");

describe("healthRoutes disclosure boundary", () => {
  const app = express();
  app.use("/health", healthRoutes);

  it("returns a minimal public health payload", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: "ok",
      mongo: "connected",
      timestamp: expect.any(String),
    });
    expect(res.body.uptime).toBeUndefined();
    expect(res.body.wsConnections).toBeUndefined();
    expect(res.body.startupReadiness).toBeUndefined();
    expect(res.body.dependencies).toBeUndefined();
  });

  it("accepts the frontend visit signal without exposing configuration details", async () => {
    const res = await request(app).post("/health/frontend-visit");

    expect(res.status).toBe(202);
    expect(res.body).toEqual({ accepted: true });
    expect(notifyAdminsForFrontendVisit).toHaveBeenCalledTimes(1);
  });

  it("rejects detailed diagnostics for non-admin callers", async () => {
    const res = await request(app).get("/health/details");
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("需要管理员权限");
  });

  it("returns detailed diagnostics for admin callers", async () => {
    const res = await request(app).get("/health/details").set("x-test-role", "admin");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.wsConnections).toBe(7);
    expect(res.body.startupReadiness).toEqual({
      requiredFailures: 0,
      optionalFailures: 1,
      total: 3,
    });
    expect(Array.isArray(res.body.dependencies)).toBe(true);
    expect(res.body.dependencies).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "openai", active: true, configured: true, required: false }),
        expect.objectContaining({ name: "fish", active: false, configured: false, required: false }),
        expect.objectContaining({ name: "edge", active: false, configured: true, required: false }),
      ]),
    );
    expect(JSON.stringify(res.body)).not.toContain("fish-secret");
  });
});

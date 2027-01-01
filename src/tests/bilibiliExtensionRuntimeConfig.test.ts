import { generateKeyPairSync } from "node:crypto";
import express, { type NextFunction, type Request, type Response } from "express";
import request from "supertest";
import {
  extensionOriginFromPublicKey,
  LEGACY_BILIBILI_EXTENSION_ENV,
  resolveExtensionConfig,
} from "../services/bilibili/bilibiliExtensionBundle";

const mockFind = jest.fn();
const mockWrite = jest.fn();
const mockConnection = { readyState: 1 };

jest.mock("../services/infra/mongoService", () => ({ mongoose: { connection: mockConnection } }));
jest.mock("../models/runtimeConfigModel", () => ({
  RuntimeConfigModel: {
    find: (...args: unknown[]) => mockFind(...args),
    findOneAndUpdate: (...args: unknown[]) => mockWrite(...args),
  },
}));
jest.mock("../utils/logger", () => ({ __esModule: true, default: { info: jest.fn(), warn: jest.fn() } }));
jest.mock("../middleware/auditLog", () => ({ auditLog: () => (_req: Request, _res: Response, next: NextFunction) => next() }));
jest.mock("../middleware/auth", () => ({
  authenticateSuperAdmin: (req: Request, res: Response, next: NextFunction) => {
    if (req.get("x-test-role") === "superadmin") next();
    else res.status(403).end();
  },
}));

const { publicKey: der } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "der" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});
const legacy = { publicKey: der.toString("base64"), clientId: "syn_client_example", baseUrl: "https://app.example.com" };
const origin = extensionOriginFromPublicKey(legacy.publicKey)!;
const envKeys = Object.values(LEGACY_BILIBILI_EXTENSION_ENV);
const previousEnv = envKeys.map((key) => process.env[key]);
const settingPath = "/api/admin/bilibili-extension/setting";
type Stored = { key: "BILIBILI_EXTENSION"; value: Record<string, unknown>; updatedAt: Date };
let stored: Stored | null;

const query = <T>(exec: () => Promise<T>) => ({ lean: () => ({ exec }) });

function loadRuntime() {
  let runtime!: typeof import("../services/runtimeConfig/runtimeConfigService");
  let cors!: typeof import("../middleware/corsMiddleware");
  let admin!: typeof import("../routes/admin/bilibiliExtensionConfig");
  jest.isolateModules(() => {
    runtime = require("../services/runtimeConfig/runtimeConfigService");
    cors = require("../middleware/corsMiddleware");
    admin = require("../routes/admin/bilibiliExtensionConfig");
  });
  return { Runtime: runtime.RuntimeConfigService, cors, setupRouter: admin.default };
}

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate"] });
  stored = null;
  mockConnection.readyState = 1;
  for (const key of envKeys) delete process.env[key];
  mockFind.mockImplementation(() => query(async () => stored ? [structuredClone(stored)] : []));
  mockWrite.mockImplementation(({ key }, update) => query(async () => {
    if (!stored && update.$setOnInsert) stored = { key, ...structuredClone(update.$setOnInsert) };
    if (update.$set) {
      const value = { ...stored?.value };
      for (const [path, field] of Object.entries(update.$set)) {
        if (path.startsWith("value.")) value[path.slice(6)] = field;
      }
      stored = { key, value, updatedAt: update.$set.updatedAt };
    }
    return structuredClone(stored);
  }));
});

afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
  for (const [index, key] of envKeys.entries()) {
    if (previousEnv[index] === undefined) delete process.env[key];
    else process.env[key] = previousEnv[index];
  }
});

function seedEnv() {
  process.env[LEGACY_BILIBILI_EXTENSION_ENV.publicKey] = legacy.publicKey;
  process.env[LEGACY_BILIBILI_EXTENSION_ENV.clientId] = legacy.clientId;
  process.env[LEGACY_BILIBILI_EXTENSION_ENV.baseUrl] = legacy.baseUrl;
}

it("migrates the original identity and keeps CORS and package configuration after restart", async () => {
  seedEnv();
  const { Runtime, cors } = loadRuntime();
  expect(cors.isOriginAllowed(origin)).toBe(false); // process.env is not a runtime authorization source
  await Runtime.initialize();
  expect(mockFind.mock.calls[0][0].key.$in).toContain("BILIBILI_EXTENSION");
  expect(mockWrite).toHaveBeenCalledWith(
    { key: "BILIBILI_EXTENSION" },
    { $setOnInsert: { value: legacy, updatedAt: expect.any(Date) } },
    expect.objectContaining({ upsert: true }),
  );
  expect(stored?.value).toEqual(legacy);
  expect(resolveExtensionConfig(Runtime.getCachedConfig().bilibiliExtension, "")).toEqual(legacy);

  for (const key of envKeys) delete process.env[key];
  const restarted = loadRuntime();
  await restarted.Runtime.initialize();
  expect(mockWrite).toHaveBeenCalledTimes(1);
  const app = express();
  app.use(restarted.cors.globalCors);
  app.post("/api/oauth/token", (_req, res) => res.status(204).end());
  await request(app).options("/api/oauth/token")
    .set("Origin", origin).set("Access-Control-Request-Method", "POST")
    .expect(200).expect("Access-Control-Allow-Origin", origin);
  await request(app).post("/api/oauth/token").set("Origin", origin)
    .expect(204).expect("Access-Control-Allow-Origin", origin);
  await request(app).post("/api/oauth/token")
    .set("Origin", "chrome-extension://abcdefghijklmnopabcdefghijklmnop").expect(500);
});

it("hot-applies partial updates and never resurrects a cleared client on restart", async () => {
  seedEnv();
  const { Runtime, cors, setupRouter } = loadRuntime();
  await Runtime.initialize();
  const app = express();
  app.use(express.json());
  app.use("/api/admin", setupRouter);
  await request(app).get(settingPath).expect(403);
  await request(app).post(settingPath).send({ clientId: "" }).expect(403);
  await request(app).post(settingPath).set("x-test-role", "superadmin").set("Origin", "https://other.example.com")
    .send({ clientId: "" }).expect(403);
  await request(app).post(settingPath).set("x-test-role", "superadmin").send({ baseUrl: "" })
    .expect(200, { success: true, setting: { configured: { publicKey: true, clientId: true, baseUrl: false } } });
  expect(stored?.value).toEqual({ ...legacy, baseUrl: "" });
  expect(resolveExtensionConfig(Runtime.getCachedConfig().bilibiliExtension, "https://default.example.com").baseUrl)
    .toBe("https://default.example.com");
  await request(app).post(settingPath).set("x-test-role", "superadmin").send({ clientId: "" }).expect(200);
  expect(cors.isOriginAllowed(origin)).toBe(false);
  const restarted = loadRuntime();
  await restarted.Runtime.initialize();
  expect(restarted.cors.isOriginAllowed(origin)).toBe(false);
  expect(restarted.Runtime.getBilibiliExtensionSetting().configured.clientId).toBe(false);
  expect(() => resolveExtensionConfig(restarted.Runtime.getCachedConfig().bilibiliExtension, legacy.baseUrl))
    .toThrow(/尚未配置/);
  expect(mockWrite).toHaveBeenCalledTimes(3);
});

it("rejects invalid values or unavailable storage without updating live settings", async () => {
  const { Runtime, cors } = loadRuntime();
  await Runtime.initialize();
  expect(Runtime.getBilibiliExtensionSetting().configured).toEqual({ publicKey: false, clientId: false, baseUrl: false });
  await expect(Runtime.setBilibiliExtensionSetting({ publicKey: "A".repeat(120) })).rejects.toThrow(/DER/);
  await expect(Runtime.setBilibiliExtensionSetting({ baseUrl: "file:///tmp" })).rejects.toThrow(/HTTP/);
  await expect(Runtime.setBilibiliExtensionSetting({ extra: true })).rejects.toThrow(/只允许/);
  mockConnection.readyState = 0;
  await expect(Runtime.setBilibiliExtensionSetting(legacy)).rejects.toThrow(/MongoDB/);
  expect(mockWrite).not.toHaveBeenCalled();
  expect(cors.isOriginAllowed(origin)).toBe(false);
});

it("keeps a locally saved value when a periodic reload returns an older snapshot", async () => {
  seedEnv();
  const { Runtime, cors } = loadRuntime();
  await Runtime.initialize();
  const snapshot = structuredClone(stored!);
  let finish!: (docs: Stored[]) => void;
  mockFind.mockReturnValueOnce(query(() => new Promise<Stored[]>((resolve) => { finish = resolve; })));
  const reload = Runtime.initialize(true);
  await Runtime.setBilibiliExtensionSetting({ publicKey: "" });
  finish([snapshot]);
  await reload;
  expect(cors.isOriginAllowed(origin)).toBe(false);
  expect(Runtime.getBilibiliExtensionSetting().configured.publicKey).toBe(false);
});

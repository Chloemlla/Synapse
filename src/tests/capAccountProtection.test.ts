import crypto from "node:crypto";
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import type { User } from "../utils/userStorageTypes";

const mockAxiosPost = jest.fn<(...args: any[]) => Promise<any>>();
const mockIsAxiosError = jest.fn((err: any) => Boolean(err?.isAxiosError));

jest.mock("axios", () => ({
  __esModule: true,
  default: {
    post: mockAxiosPost,
    isAxiosError: mockIsAxiosError,
  },
}));

const mockGetCapAccountProtectionConfig = jest.fn<() => Promise<any>>();
jest.mock("../services/runtimeConfig/runtimeConfigService", () => ({
  RuntimeConfigService: {
    getCapAccountProtectionConfig: mockGetCapAccountProtectionConfig,
  },
}));

const mockGetCapConfig = jest.fn<() => Promise<any>>();
jest.mock("../services/turnstile/cap", () => ({
  getCapConfig: mockGetCapConfig,
}));

jest.mock("../services/turnstile/trace", () => ({
  generateUniqueTraceId: jest.fn(() => "trace-test-1"),
  persistTurnstileTrace: jest.fn(async () => undefined),
}));

jest.mock("../services/turnstile/risk", () => ({
  assessClientRisk: jest.fn(() => ({ riskLevel: "low", riskScore: 0, riskReasons: [] })),
  recordVerificationOutcome: jest.fn(),
}));

jest.mock("../services/infra/sharedStateStore", () => ({
  sharedStateStore: {
    get: jest.fn(async () => null),
    set: jest.fn(async () => true),
    delete: jest.fn(async () => true),
    claim: jest.fn(async () => true),
  },
}));

jest.mock("../services/email/emailSender", () => ({
  sendEmail: jest.fn(async () => ({ success: true })),
}));

const {
  buildUserCapAccountPayload,
  reportCapAccountAttempt,
  resolveCapAccountRuntimeConfig,
  trustCapAccountSession,
  verifyCapStepup,
  verifyCapTokenWithAccount,
} = require("../services/capAccountProtection/capAccountClient") as typeof import("../services/capAccountProtection/capAccountClient");
const {
  buildCapSyncAccountRecord,
  syncCapAccountsBatch,
} = require("../services/capAccountProtection/capAccountSyncService") as typeof import("../services/capAccountProtection/capAccountSyncService");
const {
  verifyCapPanelSignature,
} = require("../services/capAccountProtection/capPanelSignature") as typeof import("../services/capAccountProtection/capPanelSignature");
const {
  evaluateCapSensitiveChange,
} = require("../services/capAccountProtection/capSensitiveActionGuard") as typeof import("../services/capAccountProtection/capSensitiveActionGuard");

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: "user-123",
    username: "alice",
    email: "alice@example.com",
    passwordHash: "$2b$10$secret",
    role: "user",
    dailyUsage: 0,
    lastUsageDate: "2027-01-01",
    createdAt: "2026-01-01T00:00:00.000Z",
    lastLoginAt: "2026-12-31T00:00:00.000Z",
    totpEnabled: true,
    passkeyEnabled: true,
    passkeyCredentials: [
      {
        id: "pk-1",
        name: "Phone",
        credentialID: "cred-1",
        credentialPublicKey: "pub-1",
        counter: 1,
        createdAt: "2026-02-01T00:00:00.000Z",
      },
    ],
    backupCodes: ["hash-1"],
    ...overrides,
  };
}

describe("capAccountClient", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetCapAccountProtectionConfig.mockResolvedValue({
      enabled: true,
      siteKey: "abcdef1234",
      secretKey: "rc-secret",
      apiEndpoint: "https://cap.example.com",
      panelSecret: "",
    });
    mockGetCapConfig.mockResolvedValue({
      enabled: true,
      siteKey: "0123456789",
      secretKey: "legacy-secret",
      apiEndpoint: "https://legacy.example.com",
    });
  });

  it("prefers RuntimeConfigService values and falls back to legacy cap_settings when empty", async () => {
    const primary = await resolveCapAccountRuntimeConfig();
    expect(primary).toEqual({
      enabled: true,
      siteKey: "abcdef1234",
      secretKey: "rc-secret",
      apiEndpoint: "https://cap.example.com",
      panelSecret: null,
    });

    mockGetCapAccountProtectionConfig.mockResolvedValueOnce({
      enabled: true,
      siteKey: "",
      secretKey: "",
      apiEndpoint: "",
      panelSecret: "panel-sec",
    });
    const fallback = await resolveCapAccountRuntimeConfig();
    expect(fallback).toEqual({
      enabled: true,
      siteKey: "0123456789",
      secretKey: "legacy-secret",
      apiEndpoint: "https://legacy.example.com",
      panelSecret: "panel-sec",
    });
  });

  it("builds account payload with enrolled factors for existing users and omits fields for unknown users", () => {
    const user = makeUser();
    const existing = buildUserCapAccountPayload(user, {
      event: "login",
      identifier: "alice@example.com",
      method: "password",
    });
    expect(existing).toEqual({
      event: "login",
      identifier: "alice@example.com",
      method: "password",
      id: "user-123",
      lastActive: "2026-12-31T00:00:00.000Z",
      createdAt: "2026-01-01T00:00:00.000Z",
      factors: ["passkey", "totp", "recovery_codes", "email"],
    });
    expect(existing).not.toHaveProperty("password");
    expect(existing).not.toHaveProperty("passwordHash");
    expect(existing).not.toHaveProperty("device");

    const unknown = buildUserCapAccountPayload(null, {
      event: "login",
      identifier: "nobody@example.com",
      method: "password",
    });
    expect(unknown).toEqual({
      event: "login",
      identifier: "nobody@example.com",
      method: "password",
    });
  });

  it("sends remoteip and account object to /siteverify and handles success: false", async () => {
    mockAxiosPost.mockResolvedValueOnce({
      data: { success: true, account: { verdict: "allow" } },
    });
    const ok = await verifyCapTokenWithAccount("cap-token-value-123456", {
      remoteIp: "203.0.113.5",
      account: { event: "login", identifier: "alice@example.com", method: "password" },
    });
    expect(ok).toEqual({ success: true, account: { verdict: "allow" } });
    expect(mockAxiosPost).toHaveBeenCalledWith(
      "https://cap.example.com/abcdef1234/siteverify",
      {
        secret: "rc-secret",
        response: "cap-token-value-123456",
        remoteip: "203.0.113.5",
        account: { event: "login", identifier: "alice@example.com", method: "password" },
      },
      expect.objectContaining({ headers: { "Content-Type": "application/json" } }),
    );

    mockAxiosPost.mockResolvedValueOnce({
      data: { success: false, error: "invalid_token" },
    });
    const fail = await verifyCapTokenWithAccount("cap-token-bad-123456", {
      remoteIp: "203.0.113.5",
    });
    expect(fail.success).toBe(false);
  });

  it("reports attempt outcomes to /report", async () => {
    mockAxiosPost.mockResolvedValueOnce({
      data: { account: { verdict: "challenge", stepup: { id: "st-1", channel: "email", code: "123456" } } },
    });
    const result = await reportCapAccountAttempt({
      response: "cap-token-1",
      status: "succeeded",
    });
    expect(result?.verdict).toBe("challenge");
    expect(mockAxiosPost).toHaveBeenCalledWith(
      "https://cap.example.com/abcdef1234/report",
      { secret: "rc-secret", response: "cap-token-1", status: "succeeded" },
      expect.any(Object),
    );

    mockAxiosPost.mockResolvedValueOnce({ data: {} });
    await reportCapAccountAttempt({
      response: "cap-token-2",
      status: "failed",
      reason: "bad_password",
    });
    expect(mockAxiosPost).toHaveBeenLastCalledWith(
      "https://cap.example.com/abcdef1234/report",
      { secret: "rc-secret", response: "cap-token-2", status: "failed", reason: "bad_password" },
      expect.any(Object),
    );
  });

  it("verifies step-up codes and propagates wrong_code/attemptsLeft and other_browser", async () => {
    mockAxiosPost.mockRejectedValueOnce({
      isAxiosError: true,
      response: { data: { success: false, error: "wrong_code", attemptsLeft: 2 } },
    });
    const wrong = await verifyCapStepup({ id: "st-1", code: "000000", account: { id: "user-123" } });
    expect(wrong).toEqual({ success: false, error: "wrong_code", attemptsLeft: 2 });

    mockAxiosPost.mockResolvedValueOnce({
      data: { success: false, error: "other_browser" },
    });
    const other = await verifyCapStepup({ link: "link-token" });
    expect(other).toEqual({ success: false, error: "other_browser" });
  });

  it("sends /trust with the verified factor", async () => {
    mockAxiosPost.mockResolvedValueOnce({ data: { success: true } });
    const ok = await trustCapAccountSession({ response: "cap-token-3", factor: "totp" });
    expect(ok).toBe(true);
    expect(mockAxiosPost).toHaveBeenCalledWith(
      "https://cap.example.com/abcdef1234/trust",
      { secret: "rc-secret", response: "cap-token-3", factor: "totp" },
      expect.any(Object),
    );
  });
});

describe("capAccountSyncService", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetCapAccountProtectionConfig.mockResolvedValue({
      enabled: true,
      siteKey: "abcdef1234",
      secretKey: "rc-secret",
      apiEndpoint: "https://cap.example.com",
      panelSecret: "",
    });
  });

  it("builds sync record without passwords and includes all aliases and https avatar only", () => {
    const record = buildCapSyncAccountRecord(
      makeUser({ avatarUrl: "https://cdn.example.com/a.png", riskTier: "watch", authProvider: "google" }),
    );
    expect(record).toEqual({
      id: "user-123",
      emails: ["alice@example.com"],
      usernames: ["alice"],
      phones: [],
      label: "alice@example.com",
      name: "alice",
      avatar: "https://cdn.example.com/a.png",
      lastActive: "2026-12-31T00:00:00.000Z",
      createdAt: "2026-01-01T00:00:00.000Z",
      factors: ["passkey", "totp", "recovery_codes", "email"],
      traits: {
        role: "user",
        status: "active",
        riskTier: "watch",
        provider: "google",
      },
    });
    expect(record).not.toHaveProperty("password");
    expect(record).not.toHaveProperty("passwordHash");

    const httpAvatar = buildCapSyncAccountRecord(makeUser({ avatarUrl: "http://insecure.example.com/a.png" }));
    expect(httpAvatar.avatar).toBeUndefined();
  });

  it("sends /accounts/sync batches and surfaces rejected items", async () => {
    mockAxiosPost.mockResolvedValueOnce({ data: { failed: [{ index: 1, error: "bad_email" }] } });
    const result = await syncCapAccountsBatch([
      buildCapSyncAccountRecord(makeUser()),
      { id: "user-456", deleted: true },
    ]);
    expect(result).toEqual({
      ok: false,
      synced: 1,
      failed: [{ index: 1, error: "bad_email" }],
    });
    expect(mockAxiosPost).toHaveBeenCalledWith(
      "https://cap.example.com/abcdef1234/accounts/sync",
      expect.objectContaining({ secret: "rc-secret" }),
      expect.any(Object),
    );
  });
});

describe("verifyCapPanelSignature", () => {
  const secret = "panel-hmac-secret";
  const body = Buffer.from('{"user":{"id":"u1"}}', "utf8");

  function sign(raw: Buffer, ts: number, key = secret) {
    const mac = crypto.createHmac("sha256", key).update(`${ts}.${raw.toString("utf8")}`).digest("hex");
    return `t=${ts},v1=${mac}`;
  }

  it("accepts a valid fresh signature", () => {
    const now = 1_800_000_000;
    expect(verifyCapPanelSignature(body, sign(body, now), secret, now)).toEqual({ ok: true });
  });

  it("rejects expired, tampered, and missing signatures", () => {
    const now = 1_800_000_000;
    expect(verifyCapPanelSignature(body, sign(body, now - 301), secret, now).ok).toBe(false);
    expect(verifyCapPanelSignature(Buffer.from('{"user":{"id":"u2"}}', "utf8"), sign(body, now), secret, now).ok).toBe(false);
    expect(verifyCapPanelSignature(body, undefined, secret, now).ok).toBe(false);
  });
});

describe("evaluateCapSensitiveChange", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetCapAccountProtectionConfig.mockResolvedValue({
      enabled: true,
      siteKey: "abcdef1234",
      secretKey: "rc-secret",
      apiEndpoint: "https://cap.example.com",
      panelSecret: "",
    });
  });

  function fakeReq(body: Record<string, unknown>) {
    return { body, headers: { "user-agent": "jest" }, ip: "203.0.113.1", socket: { remoteAddress: "203.0.113.1" } } as any;
  }

  it("treats only verdict=allow with proven=true as proven", async () => {
    mockAxiosPost.mockResolvedValueOnce({ data: { success: true, account: { verdict: "allow" } } });
    const plainAllow = await evaluateCapSensitiveChange({
      req: fakeReq({ captchaToken: "tok-123456", captchaProvider: "trycap" }),
      user: makeUser(),
      event: "email_change",
    });
    expect(plainAllow).toEqual({ allowed: true, proven: false });

    mockAxiosPost.mockResolvedValueOnce({ data: { success: true, account: { verdict: "allow", proven: true } } });
    const provenAllow = await evaluateCapSensitiveChange({
      req: fakeReq({ captchaToken: "tok-123456", captchaProvider: "trycap" }),
      user: makeUser(),
      event: "email_change",
    });
    expect(provenAllow).toEqual({ allowed: true, proven: true });
  });

  it("denies when Cap returns verdict=deny", async () => {
    mockAxiosPost.mockResolvedValueOnce({ data: { success: true, account: { verdict: "deny" } } });
    const denied = await evaluateCapSensitiveChange({
      req: fakeReq({ captchaToken: "tok-123456", captchaProvider: "trycap" }),
      user: makeUser(),
      event: "password_change",
    });
    expect(denied.allowed).toBe(false);
    expect(denied.status).toBe(403);
  });
});

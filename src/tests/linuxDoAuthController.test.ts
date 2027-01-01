import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import type { Request, Response } from "express";
import { LinuxDoAuthController } from "../controllers/auth/linuxDoAuthController";
import {
  completeLinuxDoAuthorization,
  getLinuxDoConfigSummary,
  getLinuxDoErrorRedirect,
} from "../services/auth/linuxDoAuthService";
import { getClientIP } from "../utils/ipUtils";

jest.mock("../services/auth/linuxDoAuthService", () => ({
  completeLinuxDoAuthorization: jest.fn(),
  consumeLinuxDoLoginTicket: jest.fn(),
  createLinuxDoAuthorizationUrl: jest.fn(),
  getLinuxDoConfigSummary: jest.fn(),
  getLinuxDoErrorRedirect: jest.fn(
    (message: string) => `https://frontend.example/auth/linuxdo/callback?error=${encodeURIComponent(message)}`,
  ),
  isLinuxDoAuthEnabled: jest.fn(),
  resolveLinuxDoFrontendCallbackUrl: jest.fn(() => "https://frontend.example/auth/linuxdo/callback"),
  buildLinuxDoFrontendRedirect: jest.fn((params: Record<string, string | undefined> = {}) => {
    const url = new URL("https://frontend.example/auth/linuxdo/callback");
    for (const [key, value] of Object.entries(params)) {
      if (typeof value === "string" && value.trim()) {
        url.searchParams.set(key, value);
      }
    }
    return url.toString();
  }),
}));

jest.mock("../services/auth/providerBindSessionService", () => ({
  buildProviderBindPageRedirect: jest.fn(
    (_frontendCallbackUrl: string, sessionToken: string) =>
      `https://frontend.example/auth/provider/bind?sessionToken=${encodeURIComponent(sessionToken)}`,
  ),
}));

jest.mock("../utils/ipUtils", () => ({
  getClientIP: jest.fn(),
}));

jest.mock("../services/auth/authSessionService", () => ({
  getAuthSessionMetadata: jest.fn((_req: Request, overrides: Record<string, unknown> = {}) => ({
    ...overrides,
    clientType: "web",
    deviceName: "test-device",
    platform: "Web",
    userAgent: "test-agent",
  })),
  touchAuthSession: jest.fn().mockResolvedValue(undefined),
}));

describe("LinuxDoAuthController", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (getClientIP as jest.Mock).mockReturnValue("203.0.113.10");
    (getLinuxDoConfigSummary as jest.Mock).mockReturnValue({
      frontendCallbackUrl: "https://frontend.example/auth/linuxdo/callback",
    });
  });

  it("uses POST form data for OAuth callback completion", async () => {
    const redirect = jest.fn();
    (completeLinuxDoAuthorization as jest.Mock).mockResolvedValue({
      redirectUrl: "https://frontend.example/auth/linuxdo/callback?ticket=test",
    });

    const req = {
      body: {
        code: "code-from-body",
        state: "state-from-body",
      },
      query: {
        code: "code-from-query",
        state: "state-from-query",
      },
    } as unknown as Request;
    const res = { redirect } as unknown as Response;

    await LinuxDoAuthController.callback(req, res);

    expect(completeLinuxDoAuthorization).toHaveBeenCalledWith({
      code: "code-from-body",
      state: "state-from-body",
      clientIp: "203.0.113.10",
      sessionMetadata: expect.objectContaining({ ipAddress: "203.0.113.10", clientType: "web" }),
    });
    expect(redirect).toHaveBeenCalledWith(302, "https://frontend.example/auth/linuxdo/callback?ticket=test");
  });

  it("rejects GET callbacks without code/state with an explicit error redirect", async () => {
    const redirect = jest.fn();
    const req = {} as Request;
    const res = { redirect } as unknown as Response;

    await LinuxDoAuthController.callbackGet(req, res);

    expect(getLinuxDoErrorRedirect).toHaveBeenCalledWith("缺少 Linux.do 授权码或登录状态");
    expect(redirect).toHaveBeenCalledWith(
      302,
      "https://frontend.example/auth/linuxdo/callback?error=%E7%BC%BA%E5%B0%91%20Linux.do%20%E6%8E%88%E6%9D%83%E7%A0%81%E6%88%96%E7%99%BB%E5%BD%95%E7%8A%B6%E6%80%81",
    );
  });

  it("redirects GET callback provider errors to the frontend callback page", async () => {
    const redirect = jest.fn();
    const req = {
      query: {
        error: "access_denied",
      },
    } as unknown as Request;
    const res = { redirect } as unknown as Response;

    await LinuxDoAuthController.callbackGet(req, res);

    expect(completeLinuxDoAuthorization).not.toHaveBeenCalled();
    expect(getLinuxDoErrorRedirect).toHaveBeenCalledWith("access_denied");
    expect(redirect).toHaveBeenCalledWith(
      302,
      "https://frontend.example/auth/linuxdo/callback?error=access_denied",
    );
  });

  it("completes GET callbacks with query code and state before redirecting to the frontend callback page", async () => {
    const redirect = jest.fn();
    (completeLinuxDoAuthorization as jest.Mock).mockResolvedValue({
      redirectUrl: "https://frontend.example/auth/linuxdo/callback?ticket=test",
    });

    const req = {
      query: {
        code: "code-from-query",
        state: "state-from-query",
      },
    } as unknown as Request;
    const res = { redirect } as unknown as Response;

    await LinuxDoAuthController.callbackGet(req, res);

    expect(completeLinuxDoAuthorization).toHaveBeenCalledWith({
      code: "code-from-query",
      state: "state-from-query",
      clientIp: "203.0.113.10",
      sessionMetadata: expect.objectContaining({ ipAddress: "203.0.113.10", clientType: "web" }),
    });
    expect(redirect).toHaveBeenCalledWith(302, "https://frontend.example/auth/linuxdo/callback?ticket=test");
  });

  it("bounces completion query params from the backend callback onto the SPA path", async () => {
    const redirect = jest.fn();
    const req = {
      query: {
        ticket: "relay-ticket",
        intent: "login",
      },
    } as unknown as Request;
    const res = { redirect } as unknown as Response;

    await LinuxDoAuthController.callbackGet(req, res);

    expect(completeLinuxDoAuthorization).not.toHaveBeenCalled();
    expect(redirect).toHaveBeenCalledWith(
      302,
      "https://frontend.example/auth/linuxdo/callback?ticket=relay-ticket&intent=login",
    );
  });
});

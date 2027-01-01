import { NexaiAuthController } from "../controllers/nexai/nexaiAuthController";
import { NexaiUserModel } from "../models/nexaiUserModel";
import { NexaiAuthService } from "../services/nexai/nexaiAuthService";
import { getPublicBaseUrl } from "../controllers/auth/oauthController";
import { generateAdminUserUpdatedEmailHtml } from "../templates/emailTemplates";
import { updateCDK } from "../controllers/store/cdkController";
import { CDKService } from "../services/store/cdkService";

jest.mock("../config/config", () => ({ config: {} }));
jest.mock("../models/nexaiUserModel", () => ({ NexaiUserModel: { findOne: jest.fn() } }));
jest.mock("../services/nexai/nexaiAuthService", () => ({ NexaiAuthService: { verifyPasskeyAuthentication: jest.fn() } }));
jest.mock("../services/auth/oauthService", () => ({}));
jest.mock("../services/auth/oidcService", () => ({}));
jest.mock("../services/auth/authSessionService", () => ({}));
jest.mock("../services/store/cdkService", () => {
  const instance = { updateCDK: jest.fn() };
  return { CDKService: { getInstance: () => instance } };
});
jest.mock("../utils/ipUtils", () => ({ getClientIP: () => "203.0.113.4" }));
jest.mock("../utils/logger", () => ({ __esModule: true, default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

function response() {
  const res: any = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  return res;
}

describe("controller authentication contracts", () => {
  beforeEach(() => jest.clearAllMocks());

  it("keeps the same error text for unknown users and unknown passkey credentials", async () => {
    const req: any = { body: { identifier: "someone", response: {} } };
    (NexaiUserModel.findOne as jest.Mock).mockReturnValue({ lean: jest.fn().mockResolvedValue(null) });
    const missing = response();
    await NexaiAuthController.verifyPasskeyAuthentication(req, missing);

    (NexaiUserModel.findOne as jest.Mock).mockReturnValue({ lean: jest.fn().mockResolvedValue({ id: "someone" }) });
    // 2883a7f6 的产品决定：未知凭据保留服务层的 400 + unknown_credential，
    // 前端靠这个稳定 code 走「去注册通行密钥」分支；用户不存在仍是 401 且不带 code。
    // 两条路径的**文案**必须一致，差别只在状态码与稳定 code 上。
    (NexaiAuthService.verifyPasskeyAuthentication as jest.Mock).mockRejectedValue(
      Object.assign(new Error("挑战不存在，请重试"), { statusCode: 400, code: "unknown_credential" }),
    );
    const invalid = response();
    await NexaiAuthController.verifyPasskeyAuthentication(req, invalid);

    expect(missing.status).toHaveBeenCalledWith(401);
    expect(invalid.status).toHaveBeenCalledWith(400);
    expect(missing.json).toHaveBeenCalledWith({ success: false, error: "Passkey 登录失败" });
    expect(invalid.json).toHaveBeenCalledWith({ success: false, error: "Passkey 登录失败", code: "unknown_credential" });
    expect((missing.json.mock.calls[0][0] as { error: string }).error)
      .toBe((invalid.json.mock.calls[0][0] as { error: string }).error);
  });

  it("requires a configured production issuer independent of the Host header", () => {
    const original = { NODE_ENV: process.env.NODE_ENV, BASE_URL: process.env.BASE_URL, FRONTEND_URL: process.env.FRONTEND_URL };
    try {
      process.env.NODE_ENV = "production";
      delete process.env.BASE_URL;
      delete process.env.FRONTEND_URL;
      const req: any = { protocol: "https", get: () => "attacker.invalid" };
      expect(() => getPublicBaseUrl(req)).toThrow("OAuth issuer is not configured");
      process.env.BASE_URL = "https://trusted.example/";
      expect(getPublicBaseUrl(req)).toBe("https://trusted.example");
    } finally {
      for (const [key, value] of Object.entries(original)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it("sends a password change notice without rendering password values", () => {
    const html = generateAdminUserUpdatedEmailHtml("user", "2026-10-07", "admin", [
      { field: "password", oldValue: "old-secret", newValue: "new-secret" },
    ], true);
    expect(html).toContain("你的密码已被管理员重置");
    expect(html).not.toContain("old-secret");
    expect(html).not.toContain("new-secret");
  });

  it("distinguishes clearing CDK expiration from leaving it unchanged", async () => {
    const service = CDKService.getInstance();
    (service.updateCDK as jest.Mock).mockResolvedValue({ id: "cdk" });
    const cleared = response();
    await updateCDK({ params: { id: "cdk" }, body: { expiresAt: null } } as any, cleared);
    expect(service.updateCDK).toHaveBeenLastCalledWith("cdk", { expiresAt: null });
    expect(cleared.json).toHaveBeenCalledWith({ id: "cdk" });
    await updateCDK({ params: { id: "cdk" }, body: {} } as any, response());
    expect(service.updateCDK).toHaveBeenLastCalledWith("cdk", {});
  });
});

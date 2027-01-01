import express from "express";
import jwt from "jsonwebtoken";
import request from "supertest";
import { config } from "../config/config";
import totpRoutes from "../routes/totpRoutes";
import { createProfileVerificationSession } from "../services/auth/profileUpdateVerificationService";
import { UserStorage } from "../utils/userStorage";

// 创建测试应用
const app = express();
app.use(express.json());
app.use("/api/totp", totpRoutes);

// 模拟用户数据
const mockUser = {
  id: "test-user-id",
  username: "testuser",
  email: "test@example.com",
  role: "user",
  dailyUsage: 0,
  lastUsageDate: new Date().toISOString(),
  createdAt: new Date().toISOString(),
  totpEnabled: true,
  totpSecret: "JBSWY3DPEHPK3PXP",
  backupCodes: ["ABC12345", "DEF67890", "GHI11111", "JKL22222", "MNO33333"],
};

// 生成测试用的JWT token
const generateTestToken = (userId: string) => {
  return jwt.sign({ userId }, config.jwtSecret, { expiresIn: "1h" });
};

// 模拟 UserStorage：G2-22 后备份码读取走 getUserSecretsById（totpController.ts:671），
// 局部替身只给 getUserById 的话 controller 里就是 `is not a function` → catch → 500。
// 鉴权链走 getUserById，两个都要有。
jest.mock("../utils/userStorage", () => ({
  UserStorage: {
    getUserById: jest.fn(),
    getUserSecretsById: jest.fn(),
  },
}));

// 认证链上的会话服务也得替掉：authenticateToken 会走 assertActiveAuthSession/touchAuthSession，
// 真实现要查库（本套件并没有起 Mongo），报错后被中间件的外层 catch 成 401，
// 于是所有 “应该成功获取…” 的用例都只能看到 401。其他路由类套件早已这么做。
jest.mock("../services/auth/authSessionService", () => ({
  ...jest.requireActual("../services/auth/authSessionService"),
  assertActiveAuthSession: jest.fn().mockResolvedValue({ userAgent: "test-agent" }),
  touchAuthSession: jest.fn().mockResolvedValue(undefined),
}));

describe("备用恢复码功能测试", () => {
  // 双因素配置类接口现在统一要求「安全会话」（routes/totpRoutes.ts 里的 requireTwoFactorConfigSession）。
  // 用 TOTP 方式建会话等价于「用户已通过 TOTP 验证」，守卫无需回查账号已配置的因素；
  // GET 请求没有 body，令牌只能走 x-verification-token 请求头。
  const securitySessionHeader = (userId = "test-user-id") => ({
    "x-verification-token": createProfileVerificationSession(userId, "totp").token,
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe("GET /api/totp/backup-codes", () => {
    it("应该成功获取用户的备用恢复码", async () => {
      // 模拟用户存在且已启用TOTP
      (UserStorage.getUserById as jest.Mock).mockResolvedValue(mockUser);
      (UserStorage.getUserSecretsById as jest.Mock).mockResolvedValue(mockUser);

      const token = generateTestToken("test-user-id");

      const response = await request(app)
        .get("/api/totp/backup-codes")
        .set("Authorization", `Bearer ${token}`)
        .set(securitySessionHeader())
        .expect(200);

      // G2-22 同步收紧了契约：备份码只在生成那一次回显，查询接口永远只报剩余数
      // （totpController.ts:691-695）。断言跟上现行契约，并继续钉住「不回显明文」。
      expect(response.body).toEqual({
        backupCodes: [],
        remainingCount: 5,
        message: "备用恢复码仅在生成时显示一次，请通过重新生成获取新的恢复码",
      });
    });

    it("应该拒绝未授权的请求", async () => {
      const response = await request(app).get("/api/totp/backup-codes").expect(401);

      expect(response.body).toEqual({
        error: "未授权",
      });
    });

    it("应该拒绝TOTP未启用的用户", async () => {
      const userWithoutTOTP = { ...mockUser, totpEnabled: false };
      (UserStorage.getUserById as jest.Mock).mockResolvedValue(userWithoutTOTP);
      (UserStorage.getUserSecretsById as jest.Mock).mockResolvedValue(userWithoutTOTP);

      const token = generateTestToken("test-user-id");

      const response = await request(app)
        .get("/api/totp/backup-codes")
        .set("Authorization", `Bearer ${token}`)
        .set(securitySessionHeader())
        .expect(400);

      expect(response.body).toEqual({
        error: "TOTP未启用",
      });
    });

    it("应该处理没有备用恢复码的情况", async () => {
      const userWithoutBackupCodes = { ...mockUser, backupCodes: [] };
      (UserStorage.getUserById as jest.Mock).mockResolvedValue(userWithoutBackupCodes);
      (UserStorage.getUserSecretsById as jest.Mock).mockResolvedValue(userWithoutBackupCodes);

      const token = generateTestToken("test-user-id");

      const response = await request(app)
        .get("/api/totp/backup-codes")
        .set("Authorization", `Bearer ${token}`)
        .set(securitySessionHeader())
        .expect(404);

      expect(response.body).toEqual({
        error: "没有可用的备用恢复码",
      });
    });

    it("应该处理用户不存在的情况", async () => {
      (UserStorage.getUserById as jest.Mock).mockResolvedValue(null);

      const token = generateTestToken("non-existent-user");

      const response = await request(app)
        .get("/api/totp/backup-codes")
        .set("Authorization", `Bearer ${token}`)
        .expect(403);

      expect(response.body).toEqual({
        error: "无效的Token",
      });
    });

    it("没有安全会话时拒绝访问", async () => {
      (UserStorage.getUserById as jest.Mock).mockResolvedValue(mockUser);
      (UserStorage.getUserSecretsById as jest.Mock).mockResolvedValue(mockUser);

      const token = generateTestToken("test-user-id");

      const response = await request(app)
        .get("/api/totp/backup-codes")
        .set("Authorization", `Bearer ${token}`)
        .expect(403);

      expect(response.body.code).toBe("SECURITY_SESSION_REQUIRED");
    });

    it("已启用TOTP的账号不接受密码建立的会话", async () => {
      (UserStorage.getUserById as jest.Mock).mockResolvedValue(mockUser);
      (UserStorage.getUserSecretsById as jest.Mock).mockResolvedValue(mockUser);

      const token = generateTestToken("test-user-id");
      const legacyMethodSession = createProfileVerificationSession("test-user-id", "password").token;

      const response = await request(app)
        .get("/api/totp/backup-codes")
        .set("Authorization", `Bearer ${token}`)
        .set("x-verification-token", legacyMethodSession)
        .expect(403);

      expect(response.body.code).toBe("TWO_FACTOR_SESSION_REQUIRED");
    });
  });
});

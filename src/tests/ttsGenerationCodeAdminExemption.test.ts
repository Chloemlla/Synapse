/**
 * 回归测试：生成码闸门的管理员豁免。
 *
 * 前端承诺「管理员账号无需填写生成码」，但管线里 validateGenerationCode 对所有
 * 非 API Key 调用一律校验，管理员照样吃 403 TTS_INVALID_GENERATION_CODE。
 * 这里钉住豁免口径（与 validatePolicyConsent 一致）：会话身份是管理员/超管时不校验生成码，
 * 普通用户与匿名调用仍然必须有正确生成码。
 */

/**
 * mongoService 的替身：只需要「不真连库 + 看起来已连接」，不需要一份假 mongoose。
 *
 * 以前这里手写了一个只带 connection/Schema/models/model 的 object，而导入链上的
 * model 文件会在 import 期读 `mongoose.Schema.Types.Mixed`、调 `schema.index(...)`，
 * 手写替身永远少几个成员 → 套件在 import 阶段就死。改成 Proxy 包真 mongoose，
 * 只抹掉 connection.readyState。
 */
jest.mock("../services/infra/mongoService", () => {
  // 真 mongoose + 只干掉两件小事：不连库（connectMongo 空实现）、把 readyState 抹成 1。
  // 但 model() 必须继续拦下：真 model() 会走 Model.compile → connection.collection(...)，
  // 没有真连接时直接 TypeError: connection.collection is not a function。
  // Schema / Types / 索引定义这些用真的：model 文件在 import 期就要它们。
  const actual = jest.requireActual("../services/infra/mongoService");
  const fakeConnection = { readyState: 1 };
  const chainable = (): any => {
    const fn: any = () => chainable();
    fn.then = (onFulfilled?: unknown, onRejected?: unknown) =>
      Promise.resolve(null).then(onFulfilled as never, onRejected as never);
    fn.catch = (onRejected?: unknown) => Promise.resolve(null).catch(onRejected as never);
    fn.finally = (cb?: unknown) => Promise.resolve(null).finally(cb as never);
    return new Proxy(fn, {
      apply: () => chainable(),
      get: (target, prop) => {
        if (prop === "then" || prop === "catch" || prop === "finally") return target[prop];
        return chainable();
      },
    });
  };
  const mongooseStub = new Proxy(actual.mongoose as object, {
    get: (target, prop) => {
      if (prop === "model") return () => chainable();
      if (prop === "models") return {};
      if (prop === "connection") return fakeConnection;
      return Reflect.get(target, prop as string | symbol, target);
    },
  });
  return {
    ...actual,
    connectMongo: jest.fn(async () => undefined),
    mongoose: mongooseStub,
  };
});

jest.mock("../services/audit/auditLogService", () => ({
  AuditLogService: { log: jest.fn(async () => undefined) },
}));

jest.mock("../services/risk/contentFilterService", () => ({
  ContentFilterService: {
    shouldSkipDetection: () => true,
    detectProhibitedContent: jest.fn(),
  },
}));

jest.mock("../services/policy/policyConsentService", () => ({
  CURRENT_POLICY_VERSION: "test-policy-version",
  hasValidPolicyConsent: jest.fn(async () => true),
  shouldRequireTtsPolicyConsent: () => false,
}));

jest.mock("../services/turnstile/turnstileService", () => ({
  TurnstileService: {
    isEnabled: async () => false,
    verifyToken: async () => true,
    // 人机验证现在走三家共用的请求侧闸门（getCaptchaRequestPolicy + verifyCaptchaChallenge），
    // 该用例只关心生成码闸门，这里统一按「不需要人机验证」处理。
    getCaptchaRequestPolicy: async () => ({ required: false, enabledProviders: [] }),
    verifyCaptchaChallenge: async () => true,
  },
}));

jest.mock("../tts/tts.settings", () => ({
  ttsSettingsStore: { getGenerationCode: async () => null },
}));

jest.mock("../tts/tts.history", () => ({ generationHistoryStore: {} }));

jest.mock("../tts/tts.service", () => ({
  TtsService: class {
    public resolveOutputFormat(format: string): string {
      return format;
    }
    public resolveSpeed(speed: unknown): number {
      return typeof speed === "number" ? speed : 1;
    }
    public async resolveProviderExecution(model: string, voice: string) {
      return { providerId: "openai", model, voice };
    }
    public generateContentHashCandidates(): string[] {
      return ["hash-candidate"];
    }
    public async findExistingFile(): Promise<string | null> {
      return null;
    }
    public buildAudioUrl(fileName: string): string {
      return `https://chloemlla.com/api/tts/assets/${fileName}`;
    }
  },
}));

const { TtsSubmissionPipeline } = require("../tts/tts.pipeline") as typeof import("../tts/tts.pipeline");

const EXPECTED_CODE = "configured-generation-code";

function buildPipeline() {
  const settingsStore = { getGenerationCode: async () => EXPECTED_CODE };
  const historyStore = {
    findDuplicateForUser: async () => null,
  };
  const snapshot = { user: null, remainingToday: 5, reservedToday: 0, consumedToday: 0 };
  const ledger = {
    getUsageSnapshot: async () => snapshot,
    reserve: async () => ({ success: true, snapshot }),
  };
  return new TtsSubmissionPipeline(
    settingsStore as never,
    historyStore as never,
    ledger as never,
  );
}

function contextFor(role: string | null, overrides: Record<string, unknown> = {}) {
  const currentUser = role ? { id: "user-1", username: "tester", role } : null;
  return {
    input: {
      text: "测试文本",
      model: "gpt-4o-mini-tts",
      voice: "alloy",
      outputFormat: "mp3",
      output_format: "mp3",
      speed: 1,
      fingerprint: "fingerprint-1",
      generationCode: "",
      cfToken: "",
    },
    ip: "203.0.113.7",
    currentUser,
    taskId: "task-1",
    authenticatedByApiKey: false,
    ...overrides,
  };
}

describe("TTS 生成码闸门的管理员豁免", () => {
  it("普通用户不带生成码仍然被拦下", async () => {
    await expect(
      buildPipeline().validateAndBuild(contextFor("user") as never),
    ).rejects.toMatchObject({ code: "TTS_INVALID_GENERATION_CODE" });
  });

  it("匿名调用不带生成码仍然被拦下", async () => {
    await expect(
      buildPipeline().validateAndBuild(contextFor(null) as never),
    ).rejects.toMatchObject({ code: "TTS_INVALID_GENERATION_CODE" });
  });

  it("匿名调用即使带对生成码也会被登录闸门拦下", async () => {
    // 生成码校验在前、登录闸门在后：不带码的匿名调用依旧报生成码无效（上一条），
    // 带对码的也无法绕过「TTS 仅登录可用」。
    const context = contextFor(null);
    context.input.generationCode = EXPECTED_CODE;
    await expect(
      buildPipeline().validateAndBuild(context as never),
    ).rejects.toMatchObject({ code: "TTS_AUTH_REQUIRED", statusCode: 401 });
  });

  it("管理员与超管不带生成码即可提交", async () => {
    for (const role of ["admin", "superadmin"]) {
      const result = await buildPipeline().validateAndBuild(contextFor(role) as never);
      expect(result.isAdmin).toBe(true);
      expect(result.usageSummary.isAdmin).toBe(true);
    }
  });

  it("管理员填了错误生成码也不受生成码校验影响", async () => {
    const context = contextFor("admin");
    context.input.generationCode = "wrong-code";
    await expect(
      buildPipeline().validateAndBuild(context as never),
    ).resolves.toMatchObject({ isAdmin: true });
  });

  it("普通用户带正确生成码可以继续", async () => {
    const context = contextFor("user");
    context.input.generationCode = EXPECTED_CODE;
    const result = await buildPipeline().validateAndBuild(context as never);
    expect(result.isAdmin).toBe(false);
  });

  it("API Key 调用本来就不走生成码校验", async () => {
    // API Key 凭证同样解析出用户身份，登录闸门照常放行。
    const context = contextFor("user", { authenticatedByApiKey: true });
    await expect(buildPipeline().validateAndBuild(context as never)).resolves.toBeTruthy();
  });

  it("没有用户身份的 API Key 调用同样被登录闸门拦下", async () => {
    const context = contextFor(null, { authenticatedByApiKey: true });
    await expect(
      buildPipeline().validateAndBuild(context as never),
    ).rejects.toMatchObject({ code: "TTS_AUTH_REQUIRED", statusCode: 401 });
  });
});

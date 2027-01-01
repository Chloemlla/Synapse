jest.mock("../models/ecoEnchantsModel", () => ({
  EcoEnchantsActivationModel: {
    findOne: jest.fn(),
    countDocuments: jest.fn(),
    create: jest.fn(),
    updateMany: jest.fn(),
  },
  EcoEnchantsAuditLogModel: {
    create: jest.fn(),
  },
  EcoEnchantsIdempotencyRecordModel: {
    findOne: jest.fn(),
    create: jest.fn(),
  },
  EcoEnchantsLicenseModel: {
    findOne: jest.fn(),
    findOneAndUpdate: jest.fn(),
    create: jest.fn(),
    find: jest.fn(),
  },
  EcoEnchantsPlanModel: {
    findOne: jest.fn(),
    create: jest.fn(),
  },
  EcoEnchantsProductModel: {
    findOne: jest.fn(),
    create: jest.fn(),
    findOneAndUpdate: jest.fn(),
  },
  EcoEnchantsReleaseBuildModel: {
    findOne: jest.fn(),
    create: jest.fn(),
    find: jest.fn(),
  },
  EcoEnchantsRiskEventModel: {
    create: jest.fn(),
  },
  EcoEnchantsTelemetryEventModel: {
    create: jest.fn(),
    bulkWrite: jest.fn(),
  },
  EcoEnchantsWebhookEventModel: {
    findOne: jest.fn(),
    create: jest.fn(),
  },
}));

import {
  EcoEnchantsActivationModel,
  EcoEnchantsAuditLogModel,
  EcoEnchantsIdempotencyRecordModel,
  EcoEnchantsLicenseModel,
  EcoEnchantsPlanModel,
  EcoEnchantsProductModel,
  EcoEnchantsReleaseBuildModel,
  EcoEnchantsRiskEventModel,
  EcoEnchantsTelemetryEventModel,
} from "../models/ecoEnchantsModel";
import {
  EcoEnchantsService,
  type LicenseVerifyRequest,
  verifyEcoEnchantsRuntimeActivationToken,
} from "../services/ecoEnchants/ecoEnchantsService";

const mockedLicenseModel = EcoEnchantsLicenseModel as jest.Mocked<typeof EcoEnchantsLicenseModel>;
const mockedActivationModel = EcoEnchantsActivationModel as jest.Mocked<typeof EcoEnchantsActivationModel>;
const mockedPlanModel = EcoEnchantsPlanModel as jest.Mocked<typeof EcoEnchantsPlanModel>;
const mockedProductModel = EcoEnchantsProductModel as jest.Mocked<typeof EcoEnchantsProductModel>;
const mockedReleaseBuildModel = EcoEnchantsReleaseBuildModel as jest.Mocked<typeof EcoEnchantsReleaseBuildModel>;
const mockedAuditLogModel = EcoEnchantsAuditLogModel as jest.Mocked<typeof EcoEnchantsAuditLogModel>;

/**
 * G7-30 之后配额统计走事务：`countDocuments(filter).session(session).exec()`。
 * 单用 mockResolvedValue(number) 会让 .session 不存在 ⇒
 * "TypeError: countDocuments(...).session is not a function"（套件里的四个用例全挂在这）。
 * 这个替身同时支持「直接 await」与「继续链式」，断言语义不变。
 */
function countQuery(value: number) {
  const query: any = {
    session: () => query,
    exec: () => Promise.resolve(value),
    then: (onFulfilled?: unknown, onRejected?: unknown) =>
      Promise.resolve(value).then(onFulfilled as never, onRejected as never),
  };
  return query;
}
const mockedRiskEventModel = EcoEnchantsRiskEventModel as jest.Mocked<typeof EcoEnchantsRiskEventModel>;
const mockedTelemetryEventModel = EcoEnchantsTelemetryEventModel as jest.Mocked<typeof EcoEnchantsTelemetryEventModel>;
const mockedIdempotencyModel = EcoEnchantsIdempotencyRecordModel as jest.Mocked<
  typeof EcoEnchantsIdempotencyRecordModel
>;

const baseVerifyRequest: LicenseVerifyRequest = {
  productId: "ecoenchants",
  licenseKey: "ECOE-AAAA-BBBB-CCCC",
  installationId: "install-1",
  server: {
    platform: "Paper",
    platformVersion: "1.21.11-R0.1-SNAPSHOT",
    minecraftVersion: "1.21.11",
    onlineMode: true,
    javaVersion: "21.0.7",
  },
  plugin: {
    version: "13.0.0",
    channel: "stable",
    buildFingerprint: `sha256:${"a".repeat(64)}`,
  },
};

function createLicense(overrides: Record<string, unknown> = {}) {
  return {
    licenseId: "lic_test",
    productId: "ecoenchants",
    customerId: "customer-1",
    planId: "pro",
    status: "valid",
    maxActivations: 3,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    keyLast4: "CCCC",
    save: jest.fn(),
    ...overrides,
  } as any;
}

describe("EcoEnchantsService.verifyLicense", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.ECOENCHANTS_ALLOW_DEVELOPMENT_BUILDS;
    mockedAuditLogModel.create.mockResolvedValue({} as any);
    mockedRiskEventModel.create.mockResolvedValue({} as any);
  });

  it("returns valid and refreshes an existing activation when the build fingerprint is official", async () => {
    const license = createLicense();
    const activation = {
      activationId: "act_test",
      licenseId: "lic_test",
      installationIdHash: "hash",
      status: "active",
      save: jest.fn().mockResolvedValue(undefined),
    } as any;

    mockedLicenseModel.findOne.mockResolvedValue(license);
    mockedReleaseBuildModel.findOne.mockResolvedValue({ buildId: "build_test" } as any);
    mockedActivationModel.findOne.mockResolvedValue(activation);
    mockedActivationModel.countDocuments.mockReturnValue(countQuery(1));

    const result = await EcoEnchantsService.verifyLicense(baseVerifyRequest, {
      requestId: "req_test",
      ip: "127.0.0.1",
    });

    expect(result.status).toBe("valid");
    expect(result.activation?.activationId).toBe("act_test");
    expect((result as any).activationId).toBe("act_test");
    expect((result as any).activationToken).toEqual(expect.any(String));
    expect((result as any).activationTokenExpiresAt).toEqual(expect.any(String));
    expect(verifyEcoEnchantsRuntimeActivationToken((result as any).activationToken)).toMatchObject({
      productId: "ecoenchants",
      licenseId: "lic_test",
      activationId: "act_test",
      scope: "runtime.telemetry",
    });
    expect(activation.save).toHaveBeenCalledTimes(1);
    expect(mockedReleaseBuildModel.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        productId: "ecoenchants",
        version: "13.0.0",
        channel: "stable",
        sha256: "a".repeat(64),
      }),
    );
  });

  it("allows trial licenses and creates an activation without storing forbidden player data", async () => {
    const createdActivation = {
      activationId: "act_created",
      licenseId: "lic_test",
      installationIdHash: "hash",
      status: "active",
      lastSeenAt: new Date("2026-06-05T08:00:00Z"),
    } as any;
    mockedLicenseModel.findOne.mockResolvedValue(createLicense({ status: "trial" }));
    mockedActivationModel.findOne.mockResolvedValue(null);
    mockedActivationModel.countDocuments.mockReturnValue(countQuery(0));
    // 生产侧是数组式 create（create([doc], session ? { session } : undefined) 后取 docs[0]），
    // 替身必须回数组：回单对象会让 docs[0] 是 undefined，服务把“没拿到文档”当成配额满，
    // 于是报 activation_limit_exceeded（假失败）。
    mockedActivationModel.create.mockResolvedValue([createdActivation] as never);

    const result = await EcoEnchantsService.verifyLicense(
      {
        ...baseVerifyRequest,
        playerUuid: "00000000-0000-0000-0000-000000000000",
        playerIp: "203.0.113.10",
        chat: ["private-message"],
        economy: { balance: 1000 },
        inventory: ["diamond"],
        coordinates: { x: 1, y: 2, z: 3 },
        permissionGroups: ["admin"],
        worldHashes: ["abc123"],
        plugin: { version: "13.0.0", channel: "stable" },
      } as LicenseVerifyRequest,
      { requestId: "req_test" },
    );

    expect(result.status).toBe("trial");
    expect(mockedActivationModel.create).toHaveBeenCalledTimes(1);
    const createdPayload = mockedActivationModel.create.mock.calls[0][0] as Record<string, unknown>;
    expect(JSON.stringify(createdPayload)).not.toMatch(
      /playerUuid|playerIp|chat|economy|inventory|coordinates|permissionGroups|worldHashes/,
    );
  });

  it("returns tampered before activation when the build fingerprint is not whitelisted", async () => {
    mockedLicenseModel.findOne.mockResolvedValue(createLicense());
    mockedReleaseBuildModel.findOne.mockResolvedValue(null);

    const result = await EcoEnchantsService.verifyLicense(baseVerifyRequest, {
      requestId: "req_test",
    });

    expect(result.status).toBe("tampered");
    expect(mockedRiskEventModel.create).toHaveBeenCalledWith(expect.objectContaining({ type: "build_fingerprint_mismatch" }));
    expect(mockedActivationModel.findOne).not.toHaveBeenCalled();
  });

  it.each([
    ["expired", createLicense({ expiresAt: new Date(Date.now() - 60 * 1000) })],
    ["suspended", createLicense({ status: "suspended" })],
    ["revoked", createLicense({ status: "revoked" })],
  ])("returns %s without activating the installation", async (expectedStatus, license) => {
    mockedLicenseModel.findOne.mockResolvedValue(license);

    const result = await EcoEnchantsService.verifyLicense(
      {
        ...baseVerifyRequest,
        plugin: { version: "13.0.0", channel: "stable" },
      },
      { requestId: "req_test" },
    );

    expect(result.status).toBe(expectedStatus);
    expect(mockedActivationModel.findOne).not.toHaveBeenCalled();
    expect(mockedActivationModel.create).not.toHaveBeenCalled();
  });

  it("returns invalid when the license key hash is not found", async () => {
    mockedLicenseModel.findOne.mockResolvedValue(null);

    const result = await EcoEnchantsService.verifyLicense(baseVerifyRequest, { requestId: "req_test" });

    expect(result.status).toBe("invalid");
    expect(mockedActivationModel.findOne).not.toHaveBeenCalled();
  });

  it("returns activation_limit_exceeded when no activation seat remains", async () => {
    mockedLicenseModel.findOne.mockResolvedValue(createLicense({ maxActivations: 1 }));
    mockedActivationModel.findOne.mockResolvedValue(null);
    mockedActivationModel.countDocuments.mockReturnValue(countQuery(1));

    const result = await EcoEnchantsService.verifyLicense(
      {
        ...baseVerifyRequest,
        plugin: { version: "13.0.0", channel: "stable" },
      },
      { requestId: "req_test" },
    );

    expect(result.status).toBe("activation_limit_exceeded");
    expect(mockedActivationModel.create).not.toHaveBeenCalled();
  });
});

describe("EcoEnchantsService.reportRuntimeTelemetryEvents", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedAuditLogModel.create.mockResolvedValue({} as any);
    mockedRiskEventModel.create.mockResolvedValue({} as any);
  });

  it("accepts new events, counts duplicates, and reports invalid events without failing the batch", async () => {
    const license = createLicense();
    const activation = {
      activationId: "act_test",
      licenseId: "lic_test",
      installationIdHash: "hash",
      status: "active",
      save: jest.fn().mockResolvedValue(undefined),
    } as any;

    mockedLicenseModel.findOne.mockResolvedValue(license);
    mockedReleaseBuildModel.findOne.mockResolvedValue({ buildId: "build_test" } as any);
    mockedActivationModel.findOne.mockResolvedValue(activation);
    mockedActivationModel.countDocuments.mockReturnValue(countQuery(1));
    mockedTelemetryEventModel.bulkWrite.mockResolvedValue({
      insertedCount: 1,
      upsertedCount: 0,
      writeErrors: [{ index: 1, code: 11000 }],
    } as any);

    const verifyResult = (await EcoEnchantsService.verifyLicense(baseVerifyRequest, {
      requestId: "req_verify",
    })) as any;

    const result = await EcoEnchantsService.reportRuntimeTelemetryEvents(
      {
        productId: "ecoenchants",
        installationId: "install-1",
        activationId: "act_test",
        plugin: { version: "13.0.0", channel: "stable" },
        server: { platform: "Paper", minecraftVersion: "1.21.11" },
        batch: { id: "batch-1", sequence: 1, eventCount: 3 },
        events: [
          {
            eventId: "evt_1",
            timestamp: "2026-06-06T08:00:00Z",
            category: "identity_anchor",
            payload: {},
          },
          {
            eventId: "evt_2",
            timestamp: "2026-06-06T08:00:01Z",
            category: "client_context",
            payload: { protocolVersion: 770 },
          },
          {
            eventId: "evt_bad",
            timestamp: "not-a-date",
            category: "client_context",
            payload: {},
          },
        ],
      },
      {
        authorization: `Bearer ${verifyResult.activationToken}`,
        idempotencyKey: "batch-id",
        productId: "ecoenchants",
        installationId: "install-1",
        pluginVersion: "13.0.0",
      },
      { requestId: "req_telemetry", actorType: "license" },
    );

    expect(result).toMatchObject({
      requestId: "req_telemetry",
      status: "accepted",
      acceptedEvents: 1,
      duplicateEvents: 1,
    });
    expect(result.rejectedEvents).toHaveLength(1);
    expect(result.rejectedEvents[0]).toMatchObject({
      eventId: "evt_bad",
      code: "invalid_timestamp",
    });
    expect(mockedTelemetryEventModel.bulkWrite).toHaveBeenCalledTimes(1);
    const [bulkOps, bulkOptions] = mockedTelemetryEventModel.bulkWrite.mock.calls[0] as [
      Array<{ insertOne: { document: Record<string, unknown> } }>,
      { ordered: boolean },
    ];
    expect(bulkOptions).toEqual({ ordered: false });
    expect(bulkOps).toHaveLength(2);
    const documents = bulkOps.map((op) => op.insertOne.document);
    expect(documents[0]).toMatchObject({
      productId: "ecoenchants",
      licenseId: "lic_test",
      activationId: "act_test",
      eventId: "evt_1",
      idempotencyKey: "batch-id",
    });
  });
});

describe("EcoEnchantsService.createProduct", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedAuditLogModel.create.mockResolvedValue({} as any);
  });

  it("maps duplicate product IDs to a conflict service error", async () => {
    mockedProductModel.create.mockRejectedValue({ code: 11000, keyValue: { productId: "ecoenchants" } });

    await expect(
      EcoEnchantsService.createProduct(
        {
          productId: "ecoenchants",
          name: "EcoEnchants",
        },
        { requestId: "req_test", actorType: "admin", actorId: "admin-1" },
      ),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "product_already_exists",
    });

    expect(mockedAuditLogModel.create).not.toHaveBeenCalled();
  });
});

describe("EcoEnchantsService.createPlan", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedAuditLogModel.create.mockResolvedValue({} as any);
  });

  it("maps duplicate plan IDs to a conflict service error", async () => {
    mockedPlanModel.create.mockRejectedValue({ code: 11000, keyValue: { planId: "pro" } });

    await expect(
      EcoEnchantsService.createPlan(
        {
          productId: "ecoenchants",
          planId: "pro",
          name: "Pro",
        },
        { requestId: "req_test", actorType: "admin", actorId: "admin-1" },
      ),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "plan_already_exists",
    });

    expect(mockedAuditLogModel.create).not.toHaveBeenCalled();
  });
});

describe("EcoEnchantsService.createLicense", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedAuditLogModel.create.mockResolvedValue({} as any);
  });

  it("stores only a keyed hash and last four characters for license keys", async () => {
    mockedPlanModel.findOne.mockResolvedValue({ planId: "pro", maxActivations: 3 } as any);
    mockedLicenseModel.create.mockImplementation(async (payload: any) => ({
      ...payload,
      createdAt: new Date("2026-06-05T08:00:00Z"),
      updatedAt: new Date("2026-06-05T08:00:00Z"),
    }));

    const result = await EcoEnchantsService.createLicense(
      {
        productId: "ecoenchants",
        customerId: "customer-1",
        planId: "pro",
        licenseKey: "ECOE-1111-2222-3333",
      },
      { requestId: "req_test", actorType: "admin", actorId: "admin-1" },
    );

    const createPayload = mockedLicenseModel.create.mock.calls[0][0] as Record<string, unknown>;
    expect(createPayload).not.toHaveProperty("licenseKey");
    expect(createPayload.keyHash).toMatch(/^[a-f0-9]{64}$/);
    expect(createPayload.keyLast4).toBe("3333");
    expect(result.license.key).toBe("****-****-****-3333");
    expect(result.licenseKey).toBe("ECOE-1111-2222-3333");
  });
});

describe("EcoEnchantsService.formatError", () => {
  it("maps duplicate key errors to a conflict response without treating them as unhandled", () => {
    const result = EcoEnchantsService.formatError({ code: 11000 }, "req_test");

    expect(result.statusCode).toBe(409);
    expect(result.body.error).toMatchObject({
      code: "duplicate_key",
      message: "A resource with the same unique identifier already exists.",
    });
  });
});

describe("EcoEnchantsService.withIdempotency", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("rejects a reused idempotency key with a different request body", async () => {
    // G7-16 之后是 claim-then-execute：先 create 抢注，只有撞到重复键（code 11000）
    // 才会进 findOne 去比对 bodyHash。替身不拒一下的话，代码会一直往前走，
    // 到 claimed.save()/deleteOne(claimed._id) 上抛 TypeError，把真正的 409 盖掉。
    // 拒法跟本文件里其他重复键用例（product/plan）保持同一写法。
    mockedIdempotencyModel.create.mockRejectedValue({ code: 11000 } as any);
    mockedIdempotencyModel.findOne.mockResolvedValue({
      bodyHash: "different",
      method: "POST",
      path: "/api/ecoenchants/v1/admin/licenses",
    } as any);

    await expect(
      EcoEnchantsService.withIdempotency(
        {
          scope: "admin.licenses.create",
          key: "idem-key",
          method: "POST",
          path: "/api/ecoenchants/v1/admin/licenses",
          body: { customerId: "customer-1" },
        },
        async () => ({ statusCode: 201, body: { requestId: "req_test" } }),
      ),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "idempotency_conflict",
    });
  });
});

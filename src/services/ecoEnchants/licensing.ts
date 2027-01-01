import {
  EcoEnchantsActivationModel,
  EcoEnchantsLicenseModel,
  EcoEnchantsReleaseBuildModel,
  type IEcoEnchantsActivation,
  type IEcoEnchantsLicense,
} from "../../models/ecoEnchantsModel";
import { createEcoEnchantsOpsActivationSession } from "./ecoEnchantsOpsTokens";
import { TransactionService } from "../store/transactionService";
import { uuidv4 } from "../../utils/uuid";
import {
  cleanString,
  createEcoEnchantsRuntimeActivationSession,
  ensureProductId,
  ensureRequiredText,
  getRuntimeLicenseStatus,
  hashInstallationId,
  hashLicenseKey,
  isAllowedRuntimeStatus,
  normalizeChannel,
  normalizeSha256,
  serviceError,
  toIsoOrNull,
  type EcoEnchantsRequestContext,
  type EcoEnchantsRuntimeStatus,
  type LicenseActivateRequest,
  type LicenseDeactivateRequest,
  type LicenseVerifyRequest,
} from "./validation";

export interface LicensingDeps {
  logAudit: (
    context: EcoEnchantsRequestContext,
    entry: {
      action: string;
      targetType?: string;
      targetId?: string;
      result: "success" | "failure";
      detail?: Record<string, unknown>;
    },
  ) => Promise<void>;
  recordRiskEvent: (event: {
    productId: string;
    licenseId?: string;
    activationId?: string;
    type: string;
    severity: "low" | "medium" | "high";
    message: string;
    detail?: Record<string, unknown>;
  }) => Promise<void>;
}

export async function ensureActivationOp(
  license: IEcoEnchantsLicense,
  installationId: string,
  request: LicenseVerifyRequest,
  now: Date,
): Promise<
  | { status: "active"; activation: IEcoEnchantsActivation }
  | { status: "denied"; responseStatus: EcoEnchantsRuntimeStatus; message: string }
> {
  const installationIdHash = hashInstallationId(installationId);
  const existing = await EcoEnchantsActivationModel.findOne({
    licenseId: license.licenseId,
    installationIdHash,
  });

  if (existing?.status === "revoked") {
    return {
      status: "denied",
      responseStatus: "revoked",
      message: "Activation was revoked.",
    };
  }

  const patch = {
    status: "active" as const,
    name: request.server?.name || existing?.name || undefined,
    pluginVersion: request.plugin?.version,
    pluginChannel: request.plugin?.channel,
    platform: request.server?.platform,
    platformVersion: request.server?.platformVersion,
    minecraftVersion: request.server?.minecraftVersion,
    onlineMode: request.server?.onlineMode,
    javaVersion: request.server?.javaVersion,
    serverName: request.server?.name,
    lastBuildFingerprint: request.plugin?.buildFingerprint,
    lastSeenAt: now,
    deactivatedAt: undefined,
  };

  if (existing && existing.status === "active") {
    Object.assign(existing, patch);
    await existing.save();
    return { status: "active", activation: existing };
  }

  if (existing && existing.status !== "active") {
    // Reactivating a previously deactivated activation does not increase the
    // active count, so no quota check is needed.
    Object.assign(existing, patch);
    await existing.save();
    return { status: "active", activation: existing };
  }

  // G7-30: count-then-create was racy — N simultaneous activations could all
  // read activeCount = max-1 and all insert, exceeding maxActivations. Wrap
  // the quota check and the insert in a transaction when supported.
  const created = await TransactionService.executeTransaction(async (session) => {
    const activeCount = await EcoEnchantsActivationModel.countDocuments({
      licenseId: license.licenseId,
      status: "active",
    })
      .session(session)
      .exec();
    if (activeCount >= license.maxActivations) return null;

    const docs = await EcoEnchantsActivationModel.create(
      [
        {
          activationId: `act_${uuidv4()}`,
          licenseId: license.licenseId,
          installationIdHash,
          ...patch,
          createdAt: now,
          updatedAt: now,
        },
      ],
      session ? { session } : undefined,
    );
    return docs[0];
  });

  if (!created) {
    return {
      status: "denied",
      responseStatus: "activation_limit_exceeded",
      message: "Activation limit exceeded.",
    };
  }
  return { status: "active", activation: created };
}

export async function verifyBuildFingerprintOp(
  productId: string,
  plugin: LicenseVerifyRequest["plugin"],
): Promise<"ok" | "tampered"> {
  const fingerprint = cleanString(plugin?.buildFingerprint);
  if (!fingerprint) return "ok";

  if (fingerprint === "development-directory") {
    return process.env.ECOENCHANTS_ALLOW_DEVELOPMENT_BUILDS === "true" ? "ok" : "tampered";
  }

  const sha256 = normalizeSha256(fingerprint);
  if (!sha256) return "tampered";

  const query: Record<string, unknown> = {
    productId,
    sha256,
    isActive: true,
  };
  const version = cleanString(plugin?.version);
  const channel = normalizeChannel(plugin?.channel);
  if (version) query.version = version;
  if (channel) query.channel = channel;

  const build = await EcoEnchantsReleaseBuildModel.findOne(query);
  return build ? "ok" : "tampered";
}

export async function verifyLicenseOp(
  request: LicenseVerifyRequest,
  context: EcoEnchantsRequestContext,
  deps: LicensingDeps,
) {
  const productId = ensureProductId(request.productId);
  const licenseKey = ensureRequiredText(request.licenseKey, "licenseKey", 128);
  const installationId = ensureRequiredText(request.installationId, "installationId", 128);
  const requestId = context.requestId;
  const now = new Date();

  const [licenseResult, buildResult] = await Promise.allSettled([
    EcoEnchantsLicenseModel.findOne({
      productId,
      keyHash: hashLicenseKey(licenseKey),
    }),
    verifyBuildFingerprintOp(productId, request.plugin),
  ]);
  if (licenseResult.status === "rejected") throw licenseResult.reason;
  const license = licenseResult.value;

  if (!license) {
    return {
      requestId,
      status: "invalid" as EcoEnchantsRuntimeStatus,
      message: "License key is invalid.",
    };
  }

  const runtimeStatus = getRuntimeLicenseStatus(license, now);
  if (!isAllowedRuntimeStatus(runtimeStatus)) {
    await deps.logAudit(
      { ...context, actorType: "license", actorId: license.licenseId },
      {
        action: "license.verify",
        targetType: "license",
        targetId: license.licenseId,
        result: "failure",
        detail: { status: runtimeStatus },
      },
    );
    return {
      requestId,
      status: runtimeStatus,
      message: "License is not allowed to run.",
    };
  }

  if (buildResult.status === "rejected") throw buildResult.reason;
  if (buildResult.value === "tampered") {
    await deps.recordRiskEvent({
      productId,
      licenseId: license.licenseId,
      type: "build_fingerprint_mismatch",
      severity: "high",
      message: "Build fingerprint does not match an official release.",
      detail: {
        version: request.plugin?.version,
        channel: request.plugin?.channel,
        buildFingerprint: request.plugin?.buildFingerprint,
      },
    });
    return {
      requestId,
      status: "tampered" as EcoEnchantsRuntimeStatus,
      message: "Build fingerprint does not match an official release.",
    };
  }

  const activationResult = await ensureActivationOp(license, installationId, request, now);
  if (activationResult.status !== "active") {
    await deps.logAudit(
      { ...context, actorType: "license", actorId: license.licenseId },
      {
        action: "license.verify",
        targetType: "license",
        targetId: license.licenseId,
        result: "failure",
        detail: { status: activationResult.responseStatus },
      },
    );
    return {
      requestId,
      status: activationResult.responseStatus,
      message: activationResult.message,
    };
  }

  await deps.logAudit(
    { ...context, actorType: "license", actorId: license.licenseId },
    {
      action: "license.verify",
      targetType: "license",
      targetId: license.licenseId,
      result: "success",
      detail: {
        activationId: activationResult.activation.activationId,
        pluginVersion: request.plugin?.version,
        channel: request.plugin?.channel,
      },
    },
  );

  const activationSession = createEcoEnchantsRuntimeActivationSession({
    productId,
    licenseId: license.licenseId,
    activationId: activationResult.activation.activationId,
    installationId,
  });

  return {
    requestId,
    status: runtimeStatus,
    activationId: activationResult.activation.activationId,
    activationToken: activationSession.token,
    activationTokenExpiresAt: activationSession.expiresAt.toISOString(),
    license: {
      licenseId: license.licenseId,
      plan: license.planId,
      expiresAt: toIsoOrNull(license.expiresAt),
      maxActivations: license.maxActivations,
    },
    activation: {
      activationId: activationResult.activation.activationId,
      lastSeenAt: toIsoOrNull(activationResult.activation.lastSeenAt),
    },
  };
}

export async function activateLicenseOp(
  request: LicenseActivateRequest,
  context: EcoEnchantsRequestContext,
  deps: Pick<LicensingDeps, "logAudit">,
) {
  const productId = ensureProductId(request.productId);
  const licenseKey = ensureRequiredText(request.licenseKey, "licenseKey", 128);
  const installationId = ensureRequiredText(request.installationId, "installationId", 128);
  const license = await EcoEnchantsLicenseModel.findOne({
    productId,
    keyHash: hashLicenseKey(licenseKey),
  });

  if (!license) {
    throw serviceError(401, "invalid_license_key", "License key is invalid.");
  }

  const runtimeStatus = getRuntimeLicenseStatus(license, new Date());
  if (!isAllowedRuntimeStatus(runtimeStatus)) {
    throw serviceError(403, runtimeStatus, "License is not allowed to activate.");
  }

  const activationResult = await ensureActivationOp(
    license,
    installationId,
    {
      productId,
      licenseKey,
      installationId,
      server: { name: request.instanceName },
    },
    new Date(),
  );

  if (activationResult.status !== "active") {
    throw serviceError(403, activationResult.responseStatus, activationResult.message || "Activation failed.");
  }

  await deps.logAudit(
    { ...context, actorType: "license", actorId: license.licenseId },
    {
      action: "license.activate",
      targetType: "activation",
      targetId: activationResult.activation.activationId,
      result: "success",
    },
  );

  const opsActivation = createEcoEnchantsOpsActivationSession({
    productId,
    licenseId: license.licenseId,
    activationId: activationResult.activation.activationId,
  });

  return {
    requestId: context.requestId,
    status: runtimeStatus,
    activationId: activationResult.activation.activationId,
    opsActivation: {
      token: opsActivation.token,
      keyId: opsActivation.keyId,
      expiresAt: opsActivation.expiresAt.toISOString(),
    },
  };
}

export async function deactivateLicenseOp(
  request: LicenseDeactivateRequest,
  context: EcoEnchantsRequestContext,
  deps: Pick<LicensingDeps, "logAudit">,
) {
  const productId = ensureProductId(request.productId);
  const licenseKey = ensureRequiredText(request.licenseKey, "licenseKey", 128);
  const installationId = ensureRequiredText(request.installationId, "installationId", 128);
  const license = await EcoEnchantsLicenseModel.findOne({
    productId,
    keyHash: hashLicenseKey(licenseKey),
  });

  if (!license) {
    throw serviceError(401, "invalid_license_key", "License key is invalid.");
  }

  const activation = await EcoEnchantsActivationModel.findOne({
    licenseId: license.licenseId,
    installationIdHash: hashInstallationId(installationId),
  });

  if (!activation) {
    throw serviceError(404, "activation_not_found", "Activation was not found.");
  }

  activation.status = "deactivated";
  activation.deactivatedAt = new Date();
  await activation.save();

  await deps.logAudit(
    { ...context, actorType: "license", actorId: license.licenseId },
    {
      action: "license.deactivate",
      targetType: "activation",
      targetId: activation.activationId,
      result: "success",
      detail: { reason: request.reason },
    },
  );

  return {
    requestId: context.requestId,
    deactivated: true,
    deactivatedAt: activation.deactivatedAt.toISOString(),
  };
}

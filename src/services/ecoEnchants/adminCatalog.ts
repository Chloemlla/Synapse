import {
  EcoEnchantsActivationModel,
  EcoEnchantsAuditLogModel,
  EcoEnchantsLicenseModel,
  type EcoEnchantsLicenseStatus,
  EcoEnchantsPlanModel,
  EcoEnchantsProductModel,
  EcoEnchantsReleaseBuildModel,
  EcoEnchantsRiskEventModel,
  type IEcoEnchantsActivation,
  type IEcoEnchantsLicense,
  type IEcoEnchantsPlan,
  type IEcoEnchantsProduct,
} from "../../models/ecoEnchantsModel";
import { uuidv4 } from "../../utils/uuid";
import {
  appendSignedDownloadParams,
  cleanString,
  ECO_ENCHANTS_PRODUCT_ID,
  ensureProductId,
  ensureRequiredText,
  generateLicenseKey,
  getActivationSummary,
  getLicenseSummary,
  hashLicenseKey,
  isDuplicateKeyError,
  keyLast4,
  maskLicenseKey,
  normalizeChannel,
  normalizeSha256,
  parseOptionalDate,
  serviceError,
  toIsoOrNull,
  type EcoEnchantsRequestContext,
} from "./validation";

export type AuditLogger = (
  context: EcoEnchantsRequestContext,
  entry: {
    action: string;
    targetType?: string;
    targetId?: string;
    result: "success" | "failure";
    detail?: Record<string, unknown>;
  },
) => Promise<void>;

export async function createProductOp(
  body: Record<string, unknown>,
  context: EcoEnchantsRequestContext,
  logAudit: AuditLogger,
) {
  const productId = ensureProductId(body.productId || ECO_ENCHANTS_PRODUCT_ID);
  let product: IEcoEnchantsProduct;
  try {
    product = await EcoEnchantsProductModel.create({
      productId,
      name: ensureRequiredText(body.name || "EcoEnchants", "name", 120),
      latestVersion: cleanString(body.latestVersion, "13.0.0"),
      minimumSupportedVersion: cleanString(body.minimumSupportedVersion, "12.5.0"),
      recommendedJava: Number(body.recommendedJava || 21),
      supportedPlatforms: Array.isArray(body.supportedPlatforms) ? body.supportedPlatforms.map(String) : ["Paper", "Folia"],
      notices: Array.isArray(body.notices) ? body.notices.map(String) : [],
      isActive: body.isActive === undefined ? true : Boolean(body.isActive),
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw serviceError(409, "product_already_exists", "Product already exists.");
    }
    throw error;
  }

  await logAudit(context, {
    action: "admin.product.create",
    targetType: "product",
    targetId: product.productId,
    result: "success",
  });

  return { product: product.toObject ? product.toObject() : product };
}

export async function updateProductOp(
  productId: string,
  body: Record<string, unknown>,
  context: EcoEnchantsRequestContext,
  logAudit: AuditLogger,
) {
  const normalizedProductId = ensureProductId(productId);
  const allowed: Record<string, unknown> = {};
  for (const key of [
    "name",
    "latestVersion",
    "minimumSupportedVersion",
    "recommendedJava",
    "supportedPlatforms",
    "notices",
    "isActive",
  ]) {
    if (body[key] !== undefined) allowed[key] = body[key];
  }

  const product = await EcoEnchantsProductModel.findOneAndUpdate(
    { productId: normalizedProductId },
    { $set: allowed },
    { returnDocument: "after" },
  );
  if (!product) throw serviceError(404, "product_not_found", "Product was not found.");

  await logAudit(context, {
    action: "admin.product.update",
    targetType: "product",
    targetId: normalizedProductId,
    result: "success",
    detail: { fields: Object.keys(allowed) },
  });

  return { product: product.toObject ? product.toObject() : product };
}

export async function createPlanOp(
  body: Record<string, unknown>,
  context: EcoEnchantsRequestContext,
  logAudit: AuditLogger,
) {
  const productId = ensureProductId(body.productId || ECO_ENCHANTS_PRODUCT_ID);
  const planId = ensureRequiredText(body.planId || `plan_${uuidv4()}`, "planId", 80);
  let plan: IEcoEnchantsPlan;
  try {
    plan = await EcoEnchantsPlanModel.create({
      planId,
      productId,
      name: ensureRequiredText(body.name, "name", 120),
      maxActivations: Math.max(1, Number(body.maxActivations || 1)),
      durationDays: body.durationDays === undefined ? undefined : Math.max(1, Number(body.durationDays)),
      priceCents: body.priceCents === undefined ? undefined : Math.max(0, Number(body.priceCents)),
      currency: cleanString(body.currency, "USD").toUpperCase(),
      features: Array.isArray(body.features) ? body.features.map(String) : [],
      isActive: body.isActive === undefined ? true : Boolean(body.isActive),
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw serviceError(409, "plan_already_exists", "Plan already exists.");
    }
    throw error;
  }

  await logAudit(context, {
    action: "admin.plan.create",
    targetType: "plan",
    targetId: plan.planId,
    result: "success",
  });

  return { plan: plan.toObject ? plan.toObject() : plan };
}

export async function createReleaseBuildOp(
  productId: string,
  body: Record<string, unknown>,
  context: EcoEnchantsRequestContext,
  logAudit: AuditLogger,
) {
  const normalizedProductId = ensureProductId(productId);
  const version = ensureRequiredText(body.version, "version", 80);
  const channel = normalizeChannel(body.channel);
  const sha256 = normalizeSha256(body.sha256);
  if (!sha256) throw serviceError(400, "invalid_sha256", "sha256 must be a hex SHA-256 digest.");

  const build = await EcoEnchantsReleaseBuildModel.create({
    buildId: `build_${uuidv4()}`,
    productId: normalizedProductId,
    version,
    channel,
    sha256,
    signature: ensureRequiredText(body.signature, "signature", 5000),
    fileName: cleanString(body.fileName, `EcoEnchants-${version}.jar`),
    downloadUrl: ensureRequiredText(body.downloadUrl, "downloadUrl", 2000),
    releasedAt: parseOptionalDate(body.releasedAt) || new Date(),
    isActive: body.isActive === undefined ? true : Boolean(body.isActive),
  });

  await logAudit(context, {
    action: "admin.release.create",
    targetType: "release_build",
    targetId: build.buildId,
    result: "success",
    detail: { version, channel, sha256 },
  });

  return { build: build.toObject ? build.toObject() : build };
}

export async function createLicenseOp(
  body: Record<string, unknown>,
  context: EcoEnchantsRequestContext,
  logAudit: AuditLogger,
) {
  const productId = ensureProductId(body.productId || ECO_ENCHANTS_PRODUCT_ID);
  const planId = ensureRequiredText(body.planId, "planId", 80);
  const plan = await EcoEnchantsPlanModel.findOne({ planId, productId });
  const licenseKey = typeof body.licenseKey === "string" && body.licenseKey.trim() ? body.licenseKey.trim() : generateLicenseKey();
  const maxActivations =
    body.maxActivations === undefined ? Number(plan?.maxActivations || 1) : Math.max(1, Number(body.maxActivations));
  const status = cleanString(body.status, "valid") as EcoEnchantsLicenseStatus;

  const license = await EcoEnchantsLicenseModel.create({
    licenseId: `lic_${uuidv4()}`,
    productId,
    customerId: ensureRequiredText(body.customerId, "customerId", 128),
    planId,
    keyHash: hashLicenseKey(licenseKey),
    keyLast4: keyLast4(licenseKey),
    status,
    maxActivations,
    expiresAt: parseOptionalDate(body.expiresAt),
    metadata: typeof body.metadata === "object" && body.metadata !== null ? body.metadata : undefined,
  });

  await logAudit(context, {
    action: "admin.license.create",
    targetType: "license",
    targetId: license.licenseId,
    result: "success",
    detail: { customerId: license.customerId, planId, status },
  });

  return {
    license: getLicenseSummary(license),
    licenseKey,
  };
}

export async function updateLicenseOp(
  licenseId: string,
  body: Record<string, unknown>,
  context: EcoEnchantsRequestContext,
  logAudit: AuditLogger,
) {
  const allowed: Record<string, unknown> = {};
  for (const key of ["status", "maxActivations", "expiresAt", "planId", "customerId", "metadata"]) {
    if (body[key] !== undefined) allowed[key] = key === "expiresAt" ? parseOptionalDate(body[key]) : body[key];
  }
  if (allowed.maxActivations !== undefined) {
    allowed.maxActivations = Math.max(1, Number(allowed.maxActivations));
  }

  const license = await EcoEnchantsLicenseModel.findOneAndUpdate({ licenseId }, { $set: allowed }, { returnDocument: "after" });
  if (!license) throw serviceError(404, "license_not_found", "License was not found.");

  await logAudit(context, {
    action: "admin.license.update",
    targetType: "license",
    targetId: licenseId,
    result: "success",
    detail: { fields: Object.keys(allowed) },
  });

  return { license: getLicenseSummary(license) };
}

export async function revokeLicenseOp(
  licenseId: string,
  context: EcoEnchantsRequestContext,
  logAudit: AuditLogger,
) {
  const license = await EcoEnchantsLicenseModel.findOneAndUpdate(
    { licenseId },
    { $set: { status: "revoked" } },
    { returnDocument: "after" },
  );
  if (!license) throw serviceError(404, "license_not_found", "License was not found.");

  await EcoEnchantsActivationModel.updateMany(
    { licenseId, status: "active" },
    { $set: { status: "revoked", revokedAt: new Date() } },
  );

  await logAudit(context, {
    action: "admin.license.revoke",
    targetType: "license",
    targetId: licenseId,
    result: "success",
  });

  return { revoked: true, license: getLicenseSummary(license) };
}

export async function listCustomerLicensesOp(customerId: string, requestId: string) {
  const licenses = await EcoEnchantsLicenseModel.find({ customerId, productId: ECO_ENCHANTS_PRODUCT_ID })
    .sort({ createdAt: -1 })
    .limit(200)
    .lean<IEcoEnchantsLicense[]>();
  return {
    requestId,
    licenses: licenses.map(getLicenseSummary),
  };
}

export async function getCustomerLicenseOp(customerId: string, licenseId: string, requestId: string) {
  const license = await EcoEnchantsLicenseModel.findOne({
    customerId,
    licenseId,
    productId: ECO_ENCHANTS_PRODUCT_ID,
  }).lean<IEcoEnchantsLicense | null>();
  if (!license) throw serviceError(404, "license_not_found", "License was not found.");
  const activations = await EcoEnchantsActivationModel.find({ licenseId })
    .sort({ lastSeenAt: -1 })
    .limit(200)
    .lean<IEcoEnchantsActivation[]>();
  return {
    requestId,
    license: getLicenseSummary(license),
    activations: activations.map(getActivationSummary),
  };
}

export async function revokeCustomerActivationOp(
  customerId: string,
  licenseId: string,
  activationId: string,
  context: EcoEnchantsRequestContext,
  logAudit: AuditLogger,
) {
  const license = await EcoEnchantsLicenseModel.findOne({ customerId, licenseId, productId: ECO_ENCHANTS_PRODUCT_ID });
  if (!license) throw serviceError(404, "license_not_found", "License was not found.");
  const activation = await EcoEnchantsActivationModel.findOneAndUpdate(
    { licenseId, activationId },
    { $set: { status: "deactivated", deactivatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!activation) throw serviceError(404, "activation_not_found", "Activation was not found.");

  await logAudit(context, {
    action: "customer.activation.revoke",
    targetType: "activation",
    targetId: activationId,
    result: "success",
  });

  return {
    requestId: context.requestId,
    revoked: true,
    activation: getActivationSummary(activation),
  };
}

export async function rotateCustomerLicenseKeyOp(
  customerId: string,
  licenseId: string,
  context: EcoEnchantsRequestContext,
  logAudit: AuditLogger,
) {
  const license = await EcoEnchantsLicenseModel.findOne({ customerId, licenseId, productId: ECO_ENCHANTS_PRODUCT_ID });
  if (!license) throw serviceError(404, "license_not_found", "License was not found.");

  const oldLast4 = license.keyLast4;
  const licenseKey = generateLicenseKey();
  license.keyHash = hashLicenseKey(licenseKey);
  license.keyLast4 = keyLast4(licenseKey);
  await license.save();

  await logAudit(context, {
    action: "customer.license.rotate_key",
    targetType: "license",
    targetId: licenseId,
    result: "success",
    detail: { oldLast4, newLast4: license.keyLast4 },
  });

  return {
    requestId: context.requestId,
    licenseId,
    licenseKey,
    key: maskLicenseKey(license.keyLast4),
    oldKey: maskLicenseKey(oldLast4),
  };
}

export async function listCustomerDownloadsOp(customerId: string, requestId: string) {
  const activeLicense = await EcoEnchantsLicenseModel.findOne({
    customerId,
    productId: ECO_ENCHANTS_PRODUCT_ID,
    status: { $in: ["valid", "trial"] },
    $or: [{ expiresAt: { $exists: false } }, { expiresAt: null }, { expiresAt: { $gt: new Date() } }],
  });
  if (!activeLicense) throw serviceError(403, "no_active_license", "No active EcoEnchants license was found.");

  const builds = await EcoEnchantsReleaseBuildModel.find({
    productId: ECO_ENCHANTS_PRODUCT_ID,
    isActive: true,
  })
    .sort({ releasedAt: -1 })
    .limit(200)
    .lean();

  return {
    requestId,
    downloads: builds.map((build) => ({
      productId: build.productId,
      version: build.version,
      channel: build.channel,
      fileName: build.fileName,
      sha256: build.sha256,
      signature: build.signature,
      releasedAt: toIsoOrNull(build.releasedAt),
    })),
  };
}

export async function getLatestDownloadOp(channel: string, requestId: string) {
  const normalizedChannel = normalizeChannel(channel);
  const build = await EcoEnchantsReleaseBuildModel.findOne({
    productId: ECO_ENCHANTS_PRODUCT_ID,
    channel: normalizedChannel,
    isActive: true,
  }).sort({ releasedAt: -1 });

  if (!build) throw serviceError(404, "download_not_found", "No downloadable build was found.");

  const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
  return {
    requestId,
    productId: build.productId,
    version: build.version,
    channel: build.channel,
    fileName: build.fileName,
    sha256: build.sha256,
    signature: build.signature,
    downloadUrl: appendSignedDownloadParams(build.downloadUrl, expiresAt, build),
    expiresAt: expiresAt.toISOString(),
  };
}

export async function listAdminAuditLogsOp(params: {
  requestId: string;
  page: number;
  pageSize: number;
  action?: string;
  actorType?: string;
  result?: string;
}) {
  const page = Math.max(1, params.page || 1);
  const pageSize = Math.min(100, Math.max(1, params.pageSize || 20));
  const filter: Record<string, unknown> = {};
  if (params.action) filter.action = params.action;
  if (params.actorType) filter.actorType = params.actorType;
  if (params.result) filter.result = params.result;

  const [logs, total] = await Promise.all([
    EcoEnchantsAuditLogModel.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    EcoEnchantsAuditLogModel.countDocuments(filter),
  ]);

  return { requestId: params.requestId, logs, total, page, pageSize };
}

export async function listAdminRiskEventsOp(params: {
  requestId: string;
  page: number;
  pageSize: number;
  status?: string;
  severity?: string;
  type?: string;
}) {
  const page = Math.max(1, params.page || 1);
  const pageSize = Math.min(100, Math.max(1, params.pageSize || 20));
  const filter: Record<string, unknown> = {};
  if (params.status) filter.status = params.status;
  if (params.severity) filter.severity = params.severity;
  if (params.type) filter.type = params.type;

  const [riskEvents, total] = await Promise.all([
    EcoEnchantsRiskEventModel.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    EcoEnchantsRiskEventModel.countDocuments(filter),
  ]);

  return { requestId: params.requestId, riskEvents, total, page, pageSize };
}

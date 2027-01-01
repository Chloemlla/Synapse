import {
  EcoEnchantsActivationModel,
  EcoEnchantsLicenseModel,
  EcoEnchantsRiskEventModel,
  EcoEnchantsTelemetryEventModel,
} from "../../models/ecoEnchantsModel";
import logger from "../../utils/logger";
import { uuidv4 } from "../../utils/uuid";
import {
  cleanString,
  EcoEnchantsServiceError,
  ensureProductId,
  ensureRequiredText,
  getBearerToken,
  getMaxTelemetryBatchSize,
  getRuntimeLicenseStatus,
  getTelemetrySensitiveRetentionUntil,
  hashInstallationId,
  isAllowedRuntimeStatus,
  isPlainObject,
  serviceError,
  validateTelemetryEvent,
  verifyEcoEnchantsRuntimeActivationToken,
  type EcoEnchantsRequestContext,
  type EcoEnchantsRuntimeActivationTokenPayload,
  type RuntimeTelemetryEventsRequest,
  type RuntimeTelemetryHeaders,
} from "./validation";

export async function recordRiskEventOp(event: {
  productId: string;
  licenseId?: string;
  activationId?: string;
  type: string;
  severity: "low" | "medium" | "high";
  message: string;
  detail?: Record<string, unknown>;
}): Promise<void> {
  try {
    await EcoEnchantsRiskEventModel.create({
      riskEventId: `risk_${uuidv4()}`,
      status: "open",
      createdAt: new Date(),
      ...event,
    });
  } catch (error) {
    logger.warn("[EcoEnchants] Failed to record risk event", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function reportRuntimeTelemetryEventsOp(
  request: RuntimeTelemetryEventsRequest,
  headers: RuntimeTelemetryHeaders,
  context: EcoEnchantsRequestContext,
) {
  if (!isPlainObject(request)) {
    throw serviceError(400, "invalid_telemetry_batch", "Telemetry request body must be a JSON object.");
  }

  const headerProductId = ensureProductId(headers.productId);
  const productId = ensureProductId(request.productId || headerProductId);
  if (productId !== headerProductId) {
    throw serviceError(400, "invalid_product_id", "Product ID header and body do not match.");
  }

  const headerInstallationId = ensureRequiredText(headers.installationId, "X-Eco-Installation-Id", 128);
  const installationId = ensureRequiredText(request.installationId || headerInstallationId, "installationId", 128);
  if (installationId !== headerInstallationId) {
    throw serviceError(400, "invalid_installation_id", "Installation ID header and body do not match.");
  }

  const pluginVersion = ensureRequiredText(headers.pluginVersion, "X-Eco-Plugin-Version", 80);
  const idempotencyKey = ensureRequiredText(headers.idempotencyKey, "Idempotency-Key", 200);
  if (!Array.isArray(request.events)) {
    throw serviceError(400, "invalid_telemetry_batch", "events must be an array.");
  }

  const maxBatchSize = getMaxTelemetryBatchSize();
  if (request.events.length > maxBatchSize) {
    throw serviceError(422, "telemetry_batch_too_large", `events must contain at most ${maxBatchSize} items.`);
  }

  let tokenPayload: EcoEnchantsRuntimeActivationTokenPayload;
  try {
    tokenPayload = verifyEcoEnchantsRuntimeActivationToken(getBearerToken(headers.authorization));
  } catch (error) {
    if (error instanceof EcoEnchantsServiceError) throw error;
    throw serviceError(401, "invalid_activation_token", "Activation token is missing, expired, or revoked.", 300);
  }

  const installationIdHash = hashInstallationId(installationId);
  const activationId = cleanString(request.activationId);
  if (
    tokenPayload.productId !== productId ||
    tokenPayload.installationIdHash !== installationIdHash ||
    (activationId && activationId !== tokenPayload.activationId)
  ) {
    throw serviceError(403, "invalid_activation_token", "Activation token is not valid for this telemetry batch.", 300);
  }

  const [license, activation] = await Promise.all([
    EcoEnchantsLicenseModel.findOne({
      productId,
      licenseId: tokenPayload.licenseId,
    }),
    EcoEnchantsActivationModel.findOne({
      activationId: tokenPayload.activationId,
      licenseId: tokenPayload.licenseId,
      installationIdHash,
      status: "active",
    }),
  ]);

  const runtimeStatus = license ? getRuntimeLicenseStatus(license, new Date()) : "invalid";
  if (!license || !isAllowedRuntimeStatus(runtimeStatus) || !activation) {
    throw serviceError(403, "invalid_activation_token", "Activation token is missing, expired, or revoked.", 300);
  }

  const plugin = isPlainObject(request.plugin) ? { ...request.plugin } : {};
  plugin.version = cleanString(plugin.version, pluginVersion) || pluginVersion;
  const server = isPlainObject(request.server) ? request.server : {};
  const batch = isPlainObject(request.batch) ? request.batch : {};
  const rejectedEvents: Array<{ eventId: string | null; code: string; message: string; index: number }> = [];
  const validEvents: Array<{
    eventId: string;
    timestamp: Date;
    category: string;
    payload: Record<string, unknown>;
  }> = [];

  request.events.forEach((event, index) => {
    const validated = validateTelemetryEvent(event, index);
    if (validated.ok) {
      validEvents.push(validated.event);
    } else {
      rejectedEvents.push(validated.rejected);
    }
  });

  let acceptedEvents = 0;
  let duplicateEvents = 0;
  const receivedAt = new Date();

  // 批量写入 — 替代逐条 await Model.create()
  if (validEvents.length > 0) {
    const bulkOps = validEvents.map((event) => ({
      insertOne: {
        document: {
          telemetryEventId: `tel_${uuidv4()}`,
          productId,
          licenseId: tokenPayload.licenseId,
          activationId: tokenPayload.activationId,
          installationIdHash,
          eventId: event.eventId,
          category: event.category,
          timestamp: event.timestamp,
          plugin,
          server,
          batch,
          payload: event.payload,
          requestId: context.requestId,
          idempotencyKey,
          receivedAt,
          sensitiveRetentionUntil: getTelemetrySensitiveRetentionUntil(event.payload),
        },
      },
    }));

    try {
      const result = await EcoEnchantsTelemetryEventModel.bulkWrite(bulkOps, { ordered: false });
      acceptedEvents = (result.insertedCount ?? 0) + (result.upsertedCount ?? 0);
      // 通过 writeErrors 统计重复键冲突
      const writeErrors = (result as unknown as { writeErrors?: Array<unknown> }).writeErrors;
      if (writeErrors && writeErrors.length > 0) {
        duplicateEvents = writeErrors.length;
      }
    } catch (error) {
      // bulkWrite 在 ordered:false 时，部分失败不会抛异常（写错误在 result 中）
      // 但网络错误/连接错误仍会抛出
      if (error instanceof Error && "writeErrors" in error) {
        const writeError = error as { writeErrors?: Array<unknown>; result?: { nInserted?: number } };
        if (writeError.writeErrors) {
          acceptedEvents = writeError.result?.nInserted ?? 0;
          duplicateEvents = writeError.writeErrors.length;
        } else {
          throw error;
        }
      } else {
        throw error;
      }
    }
  }

  activation.lastSeenAt = receivedAt;
  try {
    await activation.save();
  } catch (error) {
    logger.warn("[EcoEnchants] Failed to update telemetry activation heartbeat", {
      requestId: context.requestId,
      activationId: tokenPayload.activationId,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return {
    requestId: context.requestId,
    status: "accepted",
    acceptedEvents,
    duplicateEvents,
    rejectedEvents,
    serverTime: new Date().toISOString(),
  };
}

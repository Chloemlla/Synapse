import crypto from "node:crypto";
import {
  EcoEnchantsAuditLogModel,
  EcoEnchantsIdempotencyRecordModel,
  EcoEnchantsProductModel,
  type IEcoEnchantsActivation,
  type IEcoEnchantsLicense,
} from "../models/ecoEnchantsModel";
import logger from "../utils/logger";
import { uuidv4 } from "../utils/uuid";
import {
  ECO_ENCHANTS_PRODUCT_ID,
  EcoEnchantsServiceError,
  ensureProductId,
  ensureRequiredText,
  isDuplicateKeyError,
  serviceError,
  sha256Hex,
  stableStringify,
  verifyEcoEnchantsDownloadToken,
  verifyEcoEnchantsRuntimeActivationToken,
  type EcoEnchantsRequestContext,
  type EcoEnchantsRuntimeActivationTokenPayload,
  type EcoEnchantsRuntimeStatus,
  type IdempotentResponse,
  type LicenseActivateRequest,
  type LicenseDeactivateRequest,
  type LicenseVerifyRequest,
  type RuntimeTelemetryEventsRequest,
  type RuntimeTelemetryHeaders,
  type ServiceResponse,
} from "./ecoEnchants/validation";
import {
  activateLicenseOp,
  deactivateLicenseOp,
  ensureActivationOp,
  verifyBuildFingerprintOp,
  verifyLicenseOp,
} from "./ecoEnchants/licensing";
import {
  recordRiskEventOp,
  reportRuntimeTelemetryEventsOp,
} from "./ecoEnchants/telemetry";
import {
  createLicenseOp,
  createPlanOp,
  createProductOp,
  createReleaseBuildOp,
  getCustomerLicenseOp,
  getLatestDownloadOp,
  listAdminAuditLogsOp,
  listAdminRiskEventsOp,
  listCustomerDownloadsOp,
  listCustomerLicensesOp,
  revokeCustomerActivationOp,
  revokeLicenseOp,
  rotateCustomerLicenseKeyOp,
  updateLicenseOp,
  updateProductOp,
} from "./ecoEnchants/adminCatalog";
import {
  applyWebhookBusinessRulesOp,
  findLicenseFromWebhookPayloadOp,
  handleWebhookOp,
  verifyWebhookSignatureOp,
} from "./ecoEnchants/webhooks";

export {
  ECO_ENCHANTS_PRODUCT_ID,
  EcoEnchantsServiceError,
  verifyEcoEnchantsDownloadToken,
  verifyEcoEnchantsRuntimeActivationToken,
};

export type {
  EcoEnchantsRequestContext,
  EcoEnchantsRuntimeActivationTokenPayload,
  EcoEnchantsRuntimeStatus,
  IdempotentResponse,
  LicenseActivateRequest,
  LicenseDeactivateRequest,
  LicenseVerifyRequest,
  RuntimeTelemetryEventsRequest,
  RuntimeTelemetryHeaders,
  ServiceResponse,
};

export class EcoEnchantsService {
  static docsUrl(code: string): string {
    return `https://docs.example.com/ecoenchants/errors#${code}`;
  }

  static formatError(error: unknown, requestId: string) {
    if (error instanceof EcoEnchantsServiceError) {
      return {
        statusCode: error.statusCode,
        body: {
          requestId,
          error: {
            code: error.code,
            message: error.message,
            docsUrl: EcoEnchantsService.docsUrl(error.code),
            retryAfterSeconds: error.retryAfterSeconds,
          },
        },
      };
    }

    if (isDuplicateKeyError(error)) {
      return {
        statusCode: 409,
        body: {
          requestId,
          error: {
            code: "duplicate_key",
            message: "A resource with the same unique identifier already exists.",
            docsUrl: EcoEnchantsService.docsUrl("duplicate_key"),
            retryAfterSeconds: null,
          },
        },
      };
    }

    logger.error("[EcoEnchants] Unhandled service error", {
      requestId,
      error: error instanceof Error ? error.message : String(error),
    });

    return {
      statusCode: 500,
      body: {
        requestId,
        error: {
          code: "server_error",
          message: "EcoEnchants service failed.",
          docsUrl: EcoEnchantsService.docsUrl("server_error"),
          retryAfterSeconds: null,
        },
      },
    };
  }

  static async withIdempotency<T extends Record<string, unknown>>(
    params: {
      scope: string;
      key: string | undefined;
      method: string;
      path: string;
      body: unknown;
    },
    producer: () => Promise<ServiceResponse<T>>,
  ): Promise<IdempotentResponse<T>> {
    const key = ensureRequiredText(params.key, "Idempotency-Key", 200);
    const bodyHash = sha256Hex(stableStringify(params.body));

    // G7-16: claim-then-execute. Previously the side effect ran BEFORE the
    // idempotency record was created, so two concurrent requests with the same
    // key both ran the producer (double license creation / activation). Now the
    // first request claims the key with an in-progress sentinel; concurrent
    // duplicates see the sentinel and get a 409 instead of re-running.
    const inProgressSentinel = { __idempotency_in_progress: true } as unknown as T;

    let claimed: any = null;
    try {
      claimed = await EcoEnchantsIdempotencyRecordModel.create({
        scope: params.scope,
        key,
        method: params.method,
        path: params.path,
        bodyHash,
        statusCode: 202,
        responseBody: inProgressSentinel,
        createdAt: new Date(),
      });
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      const existing = await EcoEnchantsIdempotencyRecordModel.findOne({ scope: params.scope, key });
      if (!existing) throw error;
      if (existing.bodyHash !== bodyHash || existing.method !== params.method || existing.path !== params.path) {
        throw serviceError(409, "idempotency_conflict", "Idempotency key was already used with a different request.");
      }
      const body = existing.responseBody as T;
      if (body && (body as Record<string, unknown>).__idempotency_in_progress) {
        // Another request is still executing. Return 409 so the client can
        // retry with backoff (or poll) instead of us re-running the side effect.
        throw serviceError(409, "idempotency_in_progress", "A request with this Idempotency-Key is already being processed.");
      }
      return {
        statusCode: existing.statusCode,
        body,
        replayed: true,
      };
    }

    try {
      const produced = await producer();
      claimed.statusCode = produced.statusCode;
      claimed.responseBody = produced.body;
      await claimed.save();
      return { ...produced, replayed: false };
    } catch (error) {
      // Release the claim so a retry does not see a stale in-progress record.
      await EcoEnchantsIdempotencyRecordModel.deleteOne({ _id: claimed._id }).catch(() => undefined); // soft-delete-exempt: rollback failed idempotency claim
      throw error;
    }
  }

  static async logAudit(
    context: EcoEnchantsRequestContext,
    entry: {
      action: string;
      targetType?: string;
      targetId?: string;
      result: "success" | "failure";
      detail?: Record<string, unknown>;
    },
  ): Promise<void> {
    try {
      await EcoEnchantsAuditLogModel.create({
        auditId: `aud_${uuidv4()}`,
        actorType: context.actorType || "system",
        actorId: context.actorId || "unknown",
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId,
        result: entry.result,
        detail: entry.detail,
        requestId: context.requestId,
        ip: context.ip,
        userAgent: context.userAgent,
        createdAt: new Date(),
      });
    } catch (error) {
      logger.warn("[EcoEnchants] Failed to write audit log", {
        requestId: context.requestId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  static async getProductPolicy(productId = ECO_ENCHANTS_PRODUCT_ID, requestId: string = crypto.randomUUID()) {
    const normalizedProductId = ensureProductId(productId);
    const product = await EcoEnchantsProductModel.findOne({ productId: normalizedProductId, isActive: true });

    return {
      requestId,
      productId: normalizedProductId,
      latestVersion: product?.latestVersion || "13.0.0",
      minimumSupportedVersion: product?.minimumSupportedVersion || "12.5.0",
      recommendedJava: product?.recommendedJava || 21,
      supportedPlatforms: product?.supportedPlatforms?.length ? product.supportedPlatforms : ["Paper", "Folia"],
      notices: product?.notices || [],
    };
  }

  static async verifyLicense(request: LicenseVerifyRequest, context: EcoEnchantsRequestContext) {
    return verifyLicenseOp(request, context, {
      logAudit: EcoEnchantsService.logAudit,
      recordRiskEvent: EcoEnchantsService.recordRiskEvent,
    });
  }

  static async activateLicense(request: LicenseActivateRequest, context: EcoEnchantsRequestContext) {
    return activateLicenseOp(request, context, {
      logAudit: EcoEnchantsService.logAudit,
    });
  }

  static async deactivateLicense(request: LicenseDeactivateRequest, context: EcoEnchantsRequestContext) {
    return deactivateLicenseOp(request, context, {
      logAudit: EcoEnchantsService.logAudit,
    });
  }

  private static async ensureActivation(
    license: IEcoEnchantsLicense,
    installationId: string,
    request: LicenseVerifyRequest,
    now: Date,
  ): Promise<
    | { status: "active"; activation: IEcoEnchantsActivation }
    | { status: "denied"; responseStatus: EcoEnchantsRuntimeStatus; message: string }
  > {
    return ensureActivationOp(license, installationId, request, now);
  }

  private static async verifyBuildFingerprint(
    productId: string,
    plugin: LicenseVerifyRequest["plugin"],
  ): Promise<"ok" | "tampered"> {
    return verifyBuildFingerprintOp(productId, plugin);
  }

  static async recordRiskEvent(event: {
    productId: string;
    licenseId?: string;
    activationId?: string;
    type: string;
    severity: "low" | "medium" | "high";
    message: string;
    detail?: Record<string, unknown>;
  }): Promise<void> {
    return recordRiskEventOp(event);
  }

  static async reportRuntimeTelemetryEvents(
    request: RuntimeTelemetryEventsRequest,
    headers: RuntimeTelemetryHeaders,
    context: EcoEnchantsRequestContext,
  ) {
    return reportRuntimeTelemetryEventsOp(request, headers, context);
  }

  static async createProduct(body: Record<string, unknown>, context: EcoEnchantsRequestContext) {
    return createProductOp(body, context, EcoEnchantsService.logAudit);
  }

  static async updateProduct(productId: string, body: Record<string, unknown>, context: EcoEnchantsRequestContext) {
    return updateProductOp(productId, body, context, EcoEnchantsService.logAudit);
  }

  static async createPlan(body: Record<string, unknown>, context: EcoEnchantsRequestContext) {
    return createPlanOp(body, context, EcoEnchantsService.logAudit);
  }

  static async createReleaseBuild(productId: string, body: Record<string, unknown>, context: EcoEnchantsRequestContext) {
    return createReleaseBuildOp(productId, body, context, EcoEnchantsService.logAudit);
  }

  static async createLicense(body: Record<string, unknown>, context: EcoEnchantsRequestContext) {
    return createLicenseOp(body, context, EcoEnchantsService.logAudit);
  }

  static async updateLicense(licenseId: string, body: Record<string, unknown>, context: EcoEnchantsRequestContext) {
    return updateLicenseOp(licenseId, body, context, EcoEnchantsService.logAudit);
  }

  static async revokeLicense(licenseId: string, context: EcoEnchantsRequestContext) {
    return revokeLicenseOp(licenseId, context, EcoEnchantsService.logAudit);
  }

  static async listCustomerLicenses(customerId: string, requestId: string) {
    return listCustomerLicensesOp(customerId, requestId);
  }

  static async getCustomerLicense(customerId: string, licenseId: string, requestId: string) {
    return getCustomerLicenseOp(customerId, licenseId, requestId);
  }

  static async revokeCustomerActivation(
    customerId: string,
    licenseId: string,
    activationId: string,
    context: EcoEnchantsRequestContext,
  ) {
    return revokeCustomerActivationOp(customerId, licenseId, activationId, context, EcoEnchantsService.logAudit);
  }

  static async rotateCustomerLicenseKey(customerId: string, licenseId: string, context: EcoEnchantsRequestContext) {
    return rotateCustomerLicenseKeyOp(customerId, licenseId, context, EcoEnchantsService.logAudit);
  }

  static async listCustomerDownloads(customerId: string, requestId: string) {
    return listCustomerDownloadsOp(customerId, requestId);
  }

  static async getLatestDownload(channel: string, requestId: string) {
    return getLatestDownloadOp(channel, requestId);
  }

  static async listAdminAuditLogs(params: {
    requestId: string;
    page: number;
    pageSize: number;
    action?: string;
    actorType?: string;
    result?: string;
  }) {
    return listAdminAuditLogsOp(params);
  }

  static async listAdminRiskEvents(params: {
    requestId: string;
    page: number;
    pageSize: number;
    status?: string;
    severity?: string;
    type?: string;
  }) {
    return listAdminRiskEventsOp(params);
  }

  static async handleWebhook(
    provider: "polymart" | "stripe" | "paypal",
    rawPayload: string,
    headers: Record<string, unknown>,
    context: EcoEnchantsRequestContext,
  ) {
    return handleWebhookOp(provider, rawPayload, headers, context, {
      logAudit: EcoEnchantsService.logAudit,
      createLicense: EcoEnchantsService.createLicense,
    });
  }

  private static verifyWebhookSignature(
    provider: "polymart" | "stripe" | "paypal",
    rawPayload: string,
    headers: Record<string, unknown>,
  ): boolean {
    return verifyWebhookSignatureOp(provider, rawPayload, headers);
  }

  private static async applyWebhookBusinessRules(
    provider: "polymart" | "stripe" | "paypal",
    type: string,
    payload: any,
    context: EcoEnchantsRequestContext,
  ): Promise<boolean> {
    return applyWebhookBusinessRulesOp(provider, type, payload, context, {
      logAudit: EcoEnchantsService.logAudit,
      createLicense: EcoEnchantsService.createLicense,
    });
  }

  private static async findLicenseFromWebhookPayload(payload: any): Promise<IEcoEnchantsLicense | null> {
    return findLicenseFromWebhookPayloadOp(payload);
  }
}

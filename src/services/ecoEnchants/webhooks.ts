import {
  EcoEnchantsLicenseModel,
  EcoEnchantsWebhookEventModel,
  type IEcoEnchantsLicense,
} from "../../models/ecoEnchantsModel";
import logger from "../../utils/logger";
import { uuidv4 } from "../../utils/uuid";
import {
  cleanString,
  ECO_ENCHANTS_PRODUCT_ID,
  extractNestedString,
  hashLicenseKey,
  sanitizeHeaders,
  serviceError,
  sha256Hex,
  verifyGenericHmacSignature,
  verifyStripeSignature,
  type EcoEnchantsRequestContext,
} from "./validation";
import type { AuditLogger } from "./adminCatalog";

export interface WebhookDeps {
  logAudit: AuditLogger;
  createLicense: (body: Record<string, unknown>, context: EcoEnchantsRequestContext) => Promise<unknown>;
}

/**
 * Classify a webhook event type into an action. Exact-match table first, then a
 * few explicit suffix rules. Everything unlisted is ignored (no state change).
 */
export function classifyWebhookEvent(type: string): "revoke" | "suspend" | "activate" | "ignore" {
  const t = type.toLowerCase();

  const revokeEvents = new Set([
    "charge.refunded",
    "purchase.refunded",
    "purchase.cancelled",
    "sale.refunded",
  ]);
  const suspendEvents = new Set([
    "charge.dispute.created",
    "charge.dispute.updated",
    "purchase.disputed",
  ]);
  const activateEvents = new Set([
    "checkout.session.completed",
    "payment_intent.succeeded",
    "customer.subscription.created",
    "customer.subscription.updated",
    "invoice.paid",
    "purchase.completed",
  ]);

  if (revokeEvents.has(t)) return "revoke";
  if (suspendEvents.has(t)) return "suspend";
  if (activateEvents.has(t)) return "activate";

  // Safe suffix rules for providers that vary the prefix.
  if (t.endsWith(".refunded") || t.endsWith(".refund.completed")) return "revoke";
  if (t.endsWith(".dispute.created") || t.endsWith(".dispute.updated")) return "suspend";
  if (t.endsWith(".checkout.session.completed") || t.endsWith(".payment_intent.succeeded")) return "activate";

  // Dispute terminal events (closed / funds_reinstated / won) must NOT suspend.
  return "ignore";
}

export function verifyWebhookSignatureOp(
  provider: "polymart" | "stripe" | "paypal",
  rawPayload: string,
  headers: Record<string, unknown>,
): boolean {
  if (provider === "stripe") {
    const secret = process.env.ECOENCHANTS_STRIPE_WEBHOOK_SECRET || process.env.STRIPE_WEBHOOK_SECRET;
    const signature = cleanString(headers["stripe-signature"]);
    if (!secret || !signature) return false;
    return verifyStripeSignature(rawPayload, signature, secret);
  }

  if (provider === "polymart") {
    const secret = process.env.ECOENCHANTS_POLYMART_WEBHOOK_SECRET || process.env.POLYMART_WEBHOOK_SECRET;
    const signature = cleanString(headers["x-polymart-signature"]) || cleanString(headers["x-signature"]);
    if (!secret || !signature) return false;
    return verifyGenericHmacSignature(rawPayload, signature, secret);
  }

  // G7-23: PayPal's `paypal-transmission-sig` is an RSA signature over
  // transmissionId|transmissionTime|webhookId|crc32(body) verified against
  // PayPal's certificate — NOT a shared-secret HMAC. The previous code ran it
  // through HMAC-SHA256, which can never match an RSA signature, so every
  // real PayPal event already failed (401). True verification requires the
  // PayPal Verify Webhook Signature API or cert-chain verification, which is
  // not implemented. We keep this branch fail-closed and documented rather
  // than pretending the path works.
  logger.warn(
    "[EcoEnchants] PayPal webhook signature verification is not implemented (RSA cert-based). Events will be rejected.",
  );
  return false;
}

export async function findLicenseFromWebhookPayloadOp(payload: any): Promise<IEcoEnchantsLicense | null> {
  // G7-15: the buyer-supplied `licenseId` must never be the sole locator —
  // a malicious buyer can put a victim's licenseId in metadata and then
  // refund/dispute to have the victim's license revoked. The payload's
  // customer identity must match the license's customerId.
  const customerId = extractNestedString(payload, [
    "customerId",
    "customer_id",
    "metadata.customerId",
    "data.object.metadata.customerId",
    "resource.metadata.customerId",
  ]);

  const licenseId = extractNestedString(payload, [
    "licenseId",
    "license_id",
    "metadata.licenseId",
    "data.object.metadata.licenseId",
    "resource.metadata.licenseId",
  ]);
  if (licenseId) {
    const query: Record<string, unknown> = { licenseId, productId: ECO_ENCHANTS_PRODUCT_ID };
    if (customerId) query.customerId = customerId;
    const byId = await EcoEnchantsLicenseModel.findOne(query);
    if (byId) return byId;
    if (customerId) return null; // licenseId belongs to someone else — do not touch it
  }

  const licenseKey = extractNestedString(payload, [
    "licenseKey",
    "license_key",
    "metadata.licenseKey",
    "data.object.metadata.licenseKey",
    "resource.metadata.licenseKey",
  ]);
  if (!licenseKey) return null;

  const keyQuery: Record<string, unknown> = {
    productId: ECO_ENCHANTS_PRODUCT_ID,
    keyHash: hashLicenseKey(licenseKey),
  };
  if (customerId) keyQuery.customerId = customerId;
  return EcoEnchantsLicenseModel.findOne(keyQuery);
}

export async function applyWebhookBusinessRulesOp(
  provider: "polymart" | "stripe" | "paypal",
  type: string,
  payload: any,
  context: EcoEnchantsRequestContext,
  deps: WebhookDeps,
): Promise<boolean> {
  // G7-24: explicit event-type classification. The previous substring
  // matching mixed up semantically opposite events (e.g. charge.dispute.closed
  // and charge.dispute.funds_reinstated both matched "dispute" and suspended
  // the license; payment_intent.canceled matched "cancel" and revoked it).
  const action = classifyWebhookEvent(type);
  if (action === "ignore") {
    logger.info("[EcoEnchants] Webhook event ignored", { provider, type });
    return false;
  }

  const license = await findLicenseFromWebhookPayloadOp(payload);

  if (action === "revoke" || action === "suspend") {
    if (!license) return false;
    license.status = action === "revoke" ? "revoked" : "suspended";
    await license.save();
    await deps.logAudit(
      { ...context, actorType: "webhook", actorId: provider },
      {
        action: action === "revoke" ? "webhook.license.revoked" : "webhook.license.suspended",
        targetType: "license",
        targetId: license.licenseId,
        result: "success",
        detail: { provider, type },
      },
    );
    return true;
  }

  // activate
  if (license) {
    license.status = "valid";
    await license.save();
    return true;
  }

  const customerId = extractNestedString(payload, [
    "customerId",
    "customer_id",
    "metadata.customerId",
    "data.object.metadata.customerId",
  ]);
  const planId = extractNestedString(payload, ["planId", "plan_id", "metadata.planId", "data.object.metadata.planId"]);
  if (!customerId || !planId) return false;

  await deps.createLicense(
    {
      productId: ECO_ENCHANTS_PRODUCT_ID,
      customerId,
      planId,
      status: "valid",
    },
    { ...context, actorType: "webhook", actorId: provider },
  );
  return true;
}

export async function handleWebhookOp(
  provider: "polymart" | "stripe" | "paypal",
  rawPayload: string,
  headers: Record<string, unknown>,
  context: EcoEnchantsRequestContext,
  deps: WebhookDeps,
) {
  const signatureVerified = verifyWebhookSignatureOp(provider, rawPayload, headers);
  if (!signatureVerified) {
    throw serviceError(401, "invalid_webhook_signature", "Webhook signature is invalid.");
  }

  let parsed: any;
  try {
    parsed = JSON.parse(rawPayload);
  } catch {
    throw serviceError(400, "invalid_webhook_payload", "Webhook payload must be valid JSON.");
  }

  const eventId =
    extractNestedString(parsed, ["id", "eventId", "event_id", "data.id", "data.object.id", "resource.id"]) ||
    sha256Hex(rawPayload);
  const type = extractNestedString(parsed, ["type", "event", "event_type", "data.type"]) || "unknown";
  const existing = await EcoEnchantsWebhookEventModel.findOne({ provider, eventId });
  if (existing) {
    return {
      requestId: context.requestId,
      received: true,
      duplicate: true,
      eventId,
      status: existing.status,
    };
  }

  const webhookEvent = await EcoEnchantsWebhookEventModel.create({
    webhookEventId: `wh_${uuidv4()}`,
    provider,
    eventId,
    type,
    signatureVerified,
    status: "received",
    rawPayload,
    headers: sanitizeHeaders(headers),
    data: parsed,
    receivedAt: new Date(),
  });

  try {
    const processed = await applyWebhookBusinessRulesOp(provider, type, parsed, context, deps);
    webhookEvent.status = processed ? "processed" : "ignored";
    webhookEvent.processedAt = new Date();
    await webhookEvent.save();
  } catch (error) {
    webhookEvent.status = "failed";
    webhookEvent.errorMessage = error instanceof Error ? error.message : String(error);
    webhookEvent.processedAt = new Date();
    await webhookEvent.save();
    throw error;
  }

  await deps.logAudit(
    { ...context, actorType: "webhook", actorId: provider },
    {
      action: `webhook.${provider}.${type}`,
      targetType: "webhook_event",
      targetId: webhookEvent.webhookEventId,
      result: "success",
      detail: { eventId, status: webhookEvent.status },
    },
  );

  return {
    requestId: context.requestId,
    received: true,
    duplicate: false,
    eventId,
    status: webhookEvent.status,
  };
}

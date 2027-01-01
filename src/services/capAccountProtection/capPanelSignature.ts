import crypto from "node:crypto";

const MAX_SIGNATURE_AGE_SECONDS = 5 * 60;

export interface CapPanelSignatureResult {
  ok: boolean;
  reason?: string;
}

/**
 * 校验 Cap Dashboard Panel 请求头 `cap-signature`（格式：`t=<unix seconds>,v1=<hex hmac-sha256>`）。
 * 必须在解析 JSON 前对原始请求体字节验签，并拒绝超过 5 分钟的时间戳。
 */
export function verifyCapPanelSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): CapPanelSignatureResult {
  if (!secret || !secret.trim()) {
    return { ok: false, reason: "panel_secret_missing" };
  }
  if (!signatureHeader || typeof signatureHeader !== "string") {
    return { ok: false, reason: "missing_signature" };
  }

  let timestampStr = "";
  const signatures: string[] = [];
  for (const part of signatureHeader.split(",")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key === "t") timestampStr = val;
    else if (key === "v1" && /^[0-9a-f]{64}$/i.test(val)) signatures.push(val.toLowerCase());
  }

  if (!timestampStr || !/^\d+$/.test(timestampStr) || signatures.length === 0) {
    return { ok: false, reason: "malformed_signature" };
  }

  const timestamp = Number(timestampStr);
  if (!Number.isFinite(timestamp) || Math.abs(nowSeconds - timestamp) > MAX_SIGNATURE_AGE_SECONDS) {
    return { ok: false, reason: "timestamp_expired" };
  }

  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${timestampStr}.${rawBody.toString("utf8")}`)
    .digest("hex");
  const expectedBuf = Buffer.from(expected, "hex");

  for (const candidate of signatures) {
    const candidateBuf = Buffer.from(candidate, "hex");
    if (candidateBuf.length === expectedBuf.length && crypto.timingSafeEqual(candidateBuf, expectedBuf)) {
      return { ok: true };
    }
  }

  return { ok: false, reason: "signature_mismatch" };
}

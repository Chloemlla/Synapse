import logger from "../../utils/logger";
import { isConnected } from "../infra/mongoService";
import { getTurnstileKey, invalidateTurnstileKeyCache, TurnstileSettingModel } from "./models";
import { validateConfigKey, validateConfigValue } from "./validators";
import { writeCaptchaKey } from "./keyStorage";

export async function isEnabled(): Promise<boolean> {
  const [secretKey, siteKey] = await Promise.all([
    getTurnstileKey("TURNSTILE_SECRET_KEY"),
    getTurnstileKey("TURNSTILE_SITE_KEY"),
  ]);
  return !!secretKey && !!siteKey;
}

/** Mask a secret for display. Never returns the full value (G7-56). */
function maskSecretKey(secretKey: string | null): string | null {
  if (!secretKey) return null;
  if (secretKey.length <= 8) return "***";
  return `${secretKey.slice(0, 2)}***${secretKey.slice(-4)}`;
}

export async function getConfig(): Promise<{
  enabled: boolean;
  siteKey: string | null;
  secretKey: string | null;
}> {
  const [secretKey, siteKey] = await Promise.all([
    getTurnstileKey("TURNSTILE_SECRET_KEY"),
    getTurnstileKey("TURNSTILE_SITE_KEY"),
  ]);

  // G7-56: never hand out the plaintext secret. The only consumer that reads
  // `secretKey` is the admin config handler, which re-masks; masking here is
  // idempotent for the >8-char case and safe for short values.
  return { enabled: !!secretKey && !!siteKey, siteKey, secretKey: maskSecretKey(secretKey) };
}

export async function updateConfig(
  key: "TURNSTILE_SECRET_KEY" | "TURNSTILE_SITE_KEY",
  value: string,
): Promise<boolean> {
  try {
    const allowedKeys = ["TURNSTILE_SECRET_KEY", "TURNSTILE_SITE_KEY"] as const;
    if (!allowedKeys.includes(key as any)) {
      logger.warn("Turnstile配置更新失败：不允许的配置键", { key });
      return false;
    }

    const validatedValue = validateConfigValue(value);
    if (!validatedValue) {
      logger.warn("Turnstile配置更新失败：输入参数无效", { key, valueLength: value?.length });
      return false;
    }

    if (!isConnected()) {
      logger.error("数据库连接不可用，无法更新Turnstile配置");
      return false;
    }

    await writeCaptchaKey(TurnstileSettingModel, key, validatedValue);
    invalidateTurnstileKeyCache(key);

    logger.info(`Turnstile配置更新成功: ${key}`);
    return true;
  } catch (error) {
    logger.error(`更新Turnstile配置失败: ${key}`, error);
    return false;
  }
}

export async function deleteConfig(key: "TURNSTILE_SECRET_KEY" | "TURNSTILE_SITE_KEY"): Promise<boolean> {
  try {
    const validatedKey = validateConfigKey(key);

    if (!validatedKey) {
      logger.warn("Turnstile配置删除失败：输入参数无效", { key });
      return false;
    }

    if (!isConnected()) {
      logger.error("数据库连接不可用，无法删除Turnstile配置");
      return false;
    }

    await TurnstileSettingModel.deleteMany({ key: validatedKey });
    invalidateTurnstileKeyCache(validatedKey);
    logger.info(`Turnstile配置删除成功: ${validatedKey}`);
    return true;
  } catch (error) {
    logger.error(`删除Turnstile配置失败: ${key}`, error);
    return false;
  }
}

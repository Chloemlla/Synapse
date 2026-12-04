import { Router, type RequestHandler } from "express";
import { getNexaiAssetLinksStatements } from "../utils/nexaiWebAuthn";
import { resolveBrandForRole } from "../config/brandAssets";
import { optionalAuthenticateToken } from "../middleware/optionalAuthenticateToken";
import { frontendLimiter } from "../middleware/routeLimiters";
import { asAuthenticatedRequest } from "../types/authRequest";

/**
 * favicon 按角色重定向：管理员（admin / superadmin）拿到「数理天工」图标，其余账号
 * 与匿名访客拿到 Synapse 图标。URL 只在这里（经由 config/brandAssets）落地，
 * 前端不持有任何一份副本。
 */
export const sendFaviconIfExists: RequestHandler = (req, res) => {
  const brand = resolveBrandForRole(asAuthenticatedRequest(req).user?.role);
  // 同一个 URL 对两种角色返回不同图片：必须 private + Vary，否则浏览器或反代会把
  // 管理员图标缓存后发给普通账号（反向同理）。302 响应很小，5 分钟已足够省掉重复解析。
  res.setHeader("Cache-Control", "private, max-age=300");
  res.setHeader("Vary", "Cookie, Authorization");
  res.redirect(302, brand.iconUrl);
};

export const faviconRoutes = Router();
// favicon 是匿名可打的公开端点，且每次都要解析角色 → 按「静态资源」档限流，
// 避免被当成免费的账号探测/缓存穿透入口（CodeQL js/missing-rate-limiting）。
faviconRoutes.get("/", frontendLimiter, optionalAuthenticateToken, sendFaviconIfExists);

/**
 * Digital Asset Links for Android App Links / passkeys.
 * Built by getNexaiAssetLinksStatements() (defaults: com.chloemlla.synapse.mobile + com.synapse.mobile + com.chloemlla.nexai).
 */
export const assetLinksRoutes = Router();
// 同上：JSON 很小但完全公开，走静态档限流后不限速的爬虫不会把这里当健康检查打爆。
assetLinksRoutes.get("/", frontendLimiter, (_req, res) => {
  res.setHeader("Cache-Control", "public, max-age=300");
  res.json(getNexaiAssetLinksStatements());
});

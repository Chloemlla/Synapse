import type { IncomingMessage } from "node:http";
import { URL } from "node:url";
import jwt from "jsonwebtoken";
import { config } from "../../config/config";
import { AUTH_COOKIE_NAME, parseCookieHeader } from "../../utils/authCookie";
import logger from "../../utils/logger";
import { UserStorage } from "../../utils/userStorage";
import { assertActiveAuthSession } from "../auth/authSessionService";
import { USER_DELETED_FIELD, isSoftDeleted } from "../../utils/softDeleteState";

export interface WebSocketIdentity {
  userId: string | null;
  isAdmin: boolean;
}

interface WebSocketJwtPayload {
  userId?: string;
  id?: string;
  username?: string;
  purpose?: string;
}

/**
 * Resolve the identity before accepting an application WebSocket upgrade.
 * Browser sessions use the HttpOnly Cookie. A query JWT is retained only for
 * legacy non-browser clients and never supplies current authority by itself.
 */
export async function resolveWebSocketIdentity(req: IncomingMessage): Promise<WebSocketIdentity | null> {
  const cookies = parseCookieHeader(req.headers.cookie);
  const cookieToken = (cookies[AUTH_COOKIE_NAME] || "").trim();
  let queryToken = "";

  try {
    const url = new URL(req.url || "", `http://${req.headers.host || "localhost"}`);
    queryToken = (url.searchParams.get("token") || "").trim();
  } catch {
    if (!cookieToken) return { userId: null, isAdmin: false };
  }

  const token = cookieToken || queryToken;
  if (!token) return { userId: null, isAdmin: false };
  const credentialSource = cookieToken ? "cookie" : "legacy_query";

  try {
    const decoded = jwt.verify(token, config.jwtSecret, { algorithms: ["HS256"] }) as WebSocketJwtPayload | string;
    if (!decoded || typeof decoded === "string") return null;

    // G2-05: 2FA 临时令牌一律拒绝——只有签名没有会话撤销/临时用途检查是 2FA 绕过。
    if ((decoded as WebSocketJwtPayload).purpose) {
      logger.warn("[WS] 拒绝带 purpose 的临时令牌", { credentialSource });
      return null;
    }

    const claimedId = decoded.userId || decoded.id;
    if (!claimedId) return null;
    const user = await UserStorage.getUserById(claimedId);

    if (
      !user ||
      isSoftDeleted(user, USER_DELETED_FIELD) ||
      (user as typeof user & { disabled?: boolean }).disabled ||
      user.accountStatus === "suspended"
    ) {
      logger.warn("[WS] 拒绝无效或已停用的认证主体", { credentialSource });
      return null;
    }

    // G2-05: 与 HTTP 鉴权保持一致，校验 auth_sessions 撤销状态；查询失败时拒绝放行。
    try {
      await assertActiveAuthSession(user.id, token);
    } catch (_err) {
      logger.warn("[WS] 拒绝已撤销/不存在的会话", { credentialSource, userId: user.id });
      return null;
    }

    return {
      userId: user.id,
      isAdmin: user.role === "admin" || user.role === "superadmin",
    };
  } catch (_error) {
    logger.warn("[WS] 拒绝无效认证凭证", { credentialSource });
    return null;
  }
}

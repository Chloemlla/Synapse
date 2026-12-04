import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { config } from "../config/config";
import { asAuthenticatedRequest } from "../types/authRequest";
import { getTokenFromRequest } from "../utils/authCookie";
import { UserStorage } from "../utils/userStorage";
import { enforceSitePageAccess } from "./pageAccessGate";

// 可选认证中间件：
// - 若携带合法JWT，则解析并注入 req.user
// - 若未携带或解析失败，则不报错，继续作为游客
export const optionalAuthenticateToken = async (req: Request, _res: Response, next: NextFunction) => {
  try {
    const authedReq = asAuthenticatedRequest(req);
    if (authedReq.auth || ((authedReq.apiKey || authedReq.oauthToken) && authedReq.user)) {
      return next();
    }

    const token = getTokenFromRequest(req);
    if (!token) {
      return next();
    }
    let userId: string | undefined;
    try {
      const decoded: any = jwt.verify(token, config.jwtSecret, { algorithms: ["HS256"] });
      userId = decoded.userId;
    } catch {
      // Token 无效则忽略，继续匿名
      return next();
    }
    if (!userId) return next();
    const user = await UserStorage.getUserById(userId);
    if (!user) return next();
    authedReq.user = user;
    authedReq.auth = { kind: "session", user };
    // 可选认证的路由（TTS、天时等）对匿名开放，但**已识别出账号**时仍要过页面权限：
    // 否则页面被下线/收回后，登录用户还能直接打这批接口。
    if (await enforceSitePageAccess(req, res)) return;
    return next();
  } catch {
    // 任何异常都不阻断请求
    return next();
  }
};

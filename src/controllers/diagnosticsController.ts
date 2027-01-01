import type { Request, Response } from "express";
import type { IncomingHttpHeaders } from "node:http";
import { config } from "../config/config";
import { getServerStatusSnapshot, isServerStatusPasswordValid } from "../services/infra/operationalStatusService";
import { sessionAdmin } from "../middleware/optionalAdminAuth";
import { canOverrideBrandForRole, listSelectableBrands, resolveBrandForRole } from "../config/brandAssets";
import { asAuthenticatedRequest } from "../types/authRequest";
import logger from "../utils/logger";

// G4-11: 日志只记录白名单请求头，禁止把整个 req.headers（含 cookie/authorization）写进日志。
const WHITELISTED_LOG_HEADERS = ["user-agent", "referer", "content-length"] as const;

function pickLogHeaders(headers: IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of WHITELISTED_LOG_HEADERS) {
    const value = headers[name];
    if (typeof value === "string" && value) {
      out[name] = value;
    } else if (Array.isArray(value) && value.length > 0) {
      out[name] = value.join(", ");
    }
  }
  return out;
}

export class DiagnosticsController {
  static getFrontendConfig(req: Request, res: Response): void {
    // 闸门是否生效 = 首访验证开着，且至少有一个风险源（IPQS 或 proxycheck）开着。
    // 只认 IPQS 会让 proxycheck-only 部署被前端当成"首访验证已关闭"：前端据此不发
    // /api/ip-verification/session，后端 evaluateIpRisk 永远不会被调用。
    const enableIpVerification =
      config.enableFirstVisitVerification && (config.ipqs.enabled || config.proxycheck.enabled);

    // 品牌随角色下发：匿名与普通用户得到「数理天工」，admin / superadmin 得到 Synapse。
    // 图片 URL 只在 config/brandAssets.ts 落地，前端不持有副本。
    const role = asAuthenticatedRequest(req).user?.role;
    const brand = resolveBrandForRole(role);
    const canOverride = canOverrideBrandForRole(role);

    const toPayload = (assets: typeof brand) => ({
      key: assets.key,
      name: assets.name,
      tagline: assets.tagline,
      iconUrl: assets.iconUrl,
      logoUrl: assets.logoUrl,
    });

    res.json({
      enableFirstVisitVerification: enableIpVerification,
      enableIpVerification,
      ipVerificationTtlMinutes: config.ipqs.tokenTtlMinutes,
      // canOverride 由服务端裁定：只有管理角色能换品牌，本地残留的偏好对普通账号不生效。
      brand: { ...toPayload(brand), canOverride },
      // 可切换清单只在允许切换时下发；普通账号拿到空数组，前端就不会渲染切换入口。
      brandOptions: canOverride ? listSelectableBrands(role).map(toPayload) : [],
    });
  }

  static ok(_req: Request, res: Response): void {
    res.sendStatus(200);
  }

  static reportDocsTimeout(req: Request, res: Response): void {
    const { url, timestamp, userAgent } = req.body || {};
    const parsedTimestamp = Date.parse(timestamp);

    logger.error("API文档加载超时", {
      url,
      timestamp: Number.isFinite(parsedTimestamp) ? new Date(parsedTimestamp).toISOString() : undefined,
      userAgent,
      ip: req.ip,
      headers: pickLogHeaders(req.headers),
    });

    res.json({ success: true });
  }

  static async getServerStatus(req: Request, res: Response): Promise<void> {
    // 已登录管理员由 optionalAdminAuth 确认会话后免填口令；其余调用方仍凭 SERVER_PASSWORD。
    // R3-06：口令校验改为 async（后台保存的那份是 bcrypt 哈希，必须异步比对）。
    if (!sessionAdmin(req) && !(await isServerStatusPasswordValid(req.body?.password))) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    res.json(getServerStatusSnapshot());
  }
}

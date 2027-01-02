import type { NextFunction, Request, Response } from "express";
import type { IAuditLog } from "../models/auditLogModel";
import { type AuditEntry, AuditLogService } from "../services/audit/auditLogService";
import { sanitizeAuditPayload } from "../utils/auditRedaction";
import { firstString } from "../utils/httpParam";

/**
 * 审计日志中间件
 *
 * 用法：
 *   router.post('/users', auditLog({ module: 'user', action: 'user.create' }), handler);
 *
 * 也可以传入函数动态提取 targetId / targetName：
 *   auditLog({
 *     module: 'cdk',
 *     action: 'cdk.delete',
 *     extractTarget: (req) => ({ targetId: req.params.id }),
 *   })
 */

export interface AuditLogOptions {
  module: IAuditLog["module"];
  /** 固定动作名,或根据请求动态决定(如 role 变更时切换动作) */
  action: string | ((req: Request) => string);
  /** 从请求中提取操作目标信息 */
  extractTarget?: (req: Request) => { targetId?: string | string[]; targetName?: string | string[] };
  /** 从请求中提取额外详情 */
  extractDetail?: (req: Request) => Record<string, any> | undefined;
  /** 为 false 时不将请求体写入审计（密钥等敏感写入使用） */
  captureBody?: boolean;
  /** 为 false 时不将响应体写入审计（默认保留以兼容既有契约） */
  captureResponseBody?: boolean;
}

// G1-24: 脱敏与截断统一收口到 utils/auditRedaction.sanitizeAuditPayload，避免与 auditLogService 漂移。
const ROUTE_AUDIT_STRING_LIMIT = 2000;

export function auditLog(options: AuditLogOptions) {
  const { module, action, extractTarget, extractDetail, captureBody, captureResponseBody } = options;

  return (req: Request, res: Response, next: NextFunction) => {
    (req as any).__routeAuditEnabled = true;

    const user = (req as any).user;
    const startTime = Date.now();
    let audited = false;

    // 拦截 res.json / res.send 来捕获响应结果
    const originalJson = res.json.bind(res);
    const originalSend = res.send.bind(res);

    const writeAudit = (result: "success" | "failure", errorMessage?: string, resBody?: any) => {
      if (audited) return;
      audited = true;

      const target = extractTarget ? extractTarget(req) : {};
      const detail = extractDetail ? extractDetail(req) : {};
      const actionName = typeof action === "function" ? action(req) : action;

      const sanitize = (obj: unknown) =>
        sanitizeAuditPayload(obj, { maxStringLength: ROUTE_AUDIT_STRING_LIMIT, truncatedSuffix: "..." });

      const entry: AuditEntry = {
        requestId: req.requestId,
        userId: user?.id || user?._id || "unknown",
        username: user?.username || user?.name || "unknown",
        role: user?.role || "unknown",
        action: actionName,
        module,
        targetId: firstString(target.targetId),
        targetName: firstString(target.targetName),
        result,
        errorMessage,
        detail: {
          ...detail,
          durationMs: Date.now() - startTime,
          // G11-12: 路由级审计补全 statusCode，使 AuditLogViewer 的状态码筛选/统计/CSV 导出对该类写操作不再恒空。
          statusCode: res.statusCode,
          reqBody:
            captureBody === false ? undefined : Object.keys(req.body || {}).length ? sanitize(req.body) : undefined,
          resBody:
            captureResponseBody === false || resBody === undefined ? undefined : sanitize(resBody),
        },
        ip: req.ip || (req as any).connection?.remoteAddress || "unknown",
        userAgent: req.headers["user-agent"],
        path: req.originalUrl || req.path,
        method: req.method,
        createdAt: new Date(),
      };

      // fire-and-forget
      AuditLogService.log(entry).catch(() => {});
    };

    res.json = (body: any) => {
      const statusCode = res.statusCode;
      if (statusCode >= 200 && statusCode < 400) {
        writeAudit("success", undefined, body);
      } else {
        writeAudit("failure", body?.error || body?.message, body);
      }
      return originalJson(body);
    };

    res.send = (body: any) => {
      const statusCode = res.statusCode;
      if (statusCode >= 200 && statusCode < 400) {
        writeAudit("success", undefined, body);
      } else {
        writeAudit("failure", typeof body === "string" ? body : undefined, body);
      }
      return originalSend(body);
    };

    next();
  };
}

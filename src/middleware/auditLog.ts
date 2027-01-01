import type { NextFunction, Request, Response } from "express";
import type { IAuditLog } from "../models/auditLogModel";
import { type AuditEntry, AuditLogService } from "../services/audit/auditLogService";
import { isSensitiveAuditField } from "../utils/auditRedaction";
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
}

// G1-24: 判定逻辑集中在 utils/auditRedaction，避免与 auditLogService 的那份漂移。

export function auditLog(options: AuditLogOptions) {
  const { module, action, extractTarget, extractDetail, captureBody } = options;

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

      // 脱敏与截断处理函数
      const sanitizePayload = (obj: any): any => {
        if (!obj) return obj;
        if (typeof obj === "string") return obj.length > 2000 ? `${obj.substring(0, 2000)}...` : obj;
        if (typeof obj !== "object") return obj;
        if (Buffer.isBuffer(obj)) return "[Buffer]";
        let parsedObj = obj;
        try {
          parsedObj = JSON.parse(JSON.stringify(obj));
        } catch {
          return "[Unserializable]";
        }
        const sanitizeNode = (node: any) => {
          if (!node || typeof node !== "object") return;
          for (const key of Object.keys(node)) {
            if (isSensitiveAuditField(key)) node[key] = "[REDACTED]";
            else if (typeof node[key] === "string" && node[key].length > 2000)
              node[key] = `${node[key].substring(0, 2000)}...`;
            else if (typeof node[key] === "object") sanitizeNode(node[key]);
          }
        };
        sanitizeNode(parsedObj);
        return parsedObj;
      };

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
            captureBody === false ? undefined : Object.keys(req.body || {}).length ? sanitizePayload(req.body) : undefined,
          resBody: resBody !== undefined ? sanitizePayload(resBody) : undefined,
        },
        ip: req.ip || (req as any).connection?.remoteAddress || "unknown",
        userAgent: req.headers["user-agent"],
        path: req.originalUrl || req.path,
        method: req.method,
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

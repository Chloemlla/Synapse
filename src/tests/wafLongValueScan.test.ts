import { describe, expect, it, jest } from "@jest/globals";
import type { NextFunction, Request, Response } from "express";

/**
 * WAF 对**长字段**的回归（生产事故：POST /api/geogebra/shares 恒 400）。
 *
 * 事实链路：`isSafeValue` 曾有一条 `raw.length > 2048 ⇒ 不安全` 的长度闸门，把「长度」
 * 当成了攻击特征。GeoGebra 分享要带封面（PNG 的 data URL），一张 150×297 的极小封面
 * base64 就有 2579 字符，于是**任何带封面的分享请求**都被判成
 * `400 请求内容包含非法字符`，日志 `[WAF] 拦截可疑 body 字段: coverDataUrl`。
 *
 * 本用例钉住两件事：
 * 1. 长字段（图片 data URL / 长文本）不再因为长度被拦；
 * 2. 长字段里**藏着的**攻击载荷仍被拦 —— 去掉长度闸门不等于放宽内容检查。
 */

jest.mock("../utils/logger", () => ({
  __esModule: true,
  default: { warn: jest.fn(), error: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

jest.mock("../routes", () => ({
  earlyRouteModules: [],
  postTamperRouteModules: [],
  preDocsRouteModules: [],
  preParserRouteModules: [],
  preTamperRouteModules: [],
  routeLimiterModules: [],
  getModuleScopes: () => [],
}));

jest.mock("../security/securityPolicy", () => ({ securityBypassPolicy: { waf: [] } }));

import { wafMiddleware } from "../middleware/wafMiddleware";

/** 一张最小 PNG 的 data URL：真实长度 2579（生产上报错的那份就是这个量级）。 */
const COVER_DATA_URL = `data:image/png;base64,${"iVBORw0KGgoAAAANSUhEUgAAAikAAAItCAYAAAD8AuoIAAAQAElEQVR4A".repeat(40)}`;

function makeReq(path: string, body: unknown): Request {
  return {
    path,
    method: "POST",
    ip: "203.0.113.10",
    body,
    query: {},
    headers: {},
  } as unknown as Request;
}

function makeRes() {
  const status = jest.fn();
  const json = jest.fn();
  const res = { status: status.mockReturnThis(), json } as unknown as Response;
  return { res, status, json };
}

describe("WAF × 长字段", () => {
  it("keeps an over-2048-char cover data URL that carries no attack payload", () => {
    expect(COVER_DATA_URL.length).toBeGreaterThan(2048);
    const { res, status } = makeRes();
    const next = jest.fn() as unknown as NextFunction;

    wafMiddleware(
      makeReq("/api/geogebra/shares", {
        projectId: "proj_9680d36ea37143e18fe72614e7bdfa72",
        title: "测试2026.12.4",
        canvasMode: "geometry",
        commands: ["A = (0, 0)", "poly = Polygon(A, B, C, D)", 'label = Text("矩形与圆", (0, 5))'],
        coverDataUrl: COVER_DATA_URL,
        allowFork: true,
      }),
      res,
      next,
    );

    expect(status).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("still blocks an attack payload hidden inside a long value", () => {
    const { res, status } = makeRes();
    const next = jest.fn() as unknown as NextFunction;

    wafMiddleware(
      makeReq("/api/geogebra/shares", {
        coverDataUrl: `${COVER_DATA_URL}<script>alert(1)</script>`,
      }),
      res,
      next,
    );

    expect(status).toHaveBeenCalledWith(400);
    expect(next).not.toHaveBeenCalled();
  });

  it("still blocks a path traversal hidden inside a long value", () => {
    const { res, status } = makeRes();
    const next = jest.fn() as unknown as NextFunction;

    wafMiddleware(
      makeReq("/api/geogebra/shares", {
        title: `${"a".repeat(3000)} ../../etc/passwd`,
      }),
      res,
      next,
    );

    expect(status).toHaveBeenCalledWith(400);
    expect(next).not.toHaveBeenCalled();
  });
});

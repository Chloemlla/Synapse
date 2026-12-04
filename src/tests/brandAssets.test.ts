import type { Request, Response } from "express";
import { BRAND_ASSETS, canOverrideBrandForRole, listSelectableBrands, resolveBrandForRole } from "../config/brandAssets";
import { sendFaviconIfExists } from "../routes/siteMetadataRoutes";

function runFaviconHandler(role?: string | null) {
  const headers: Record<string, string> = {};
  let redirectedTo = "";
  const req = (role === undefined ? {} : { user: { role } }) as unknown as Request;
  const res = {
    setHeader: (name: string, value: string) => {
      headers[name] = value;
    },
    redirect: (status: number, target: string) => {
      headers["x-redirect-status"] = String(status);
      redirectedTo = target;
    },
  } as unknown as Response;

  sendFaviconIfExists(req, res, () => undefined);
  return { headers, redirectedTo };
}

describe("brand assets", () => {
  it("gives admin and superadmin the Synapse brand", () => {
    expect(resolveBrandForRole("admin").key).toBe("synapse");
    expect(resolveBrandForRole("superadmin").key).toBe("synapse");
  });

  it("gives everyone else the 数理天工 brand", () => {
    // 默认品牌是「数理天工」：未登录、普通用户与未知角色都拿到它。
    // 未知角色绝不落到管理端品牌上——那是权限面，错判等于把管理端外观发给普通访客。
    expect(resolveBrandForRole(undefined).key).toBe("shuli-tiangong");
    expect(resolveBrandForRole(null).key).toBe("shuli-tiangong");
    expect(resolveBrandForRole("").key).toBe("shuli-tiangong");
    expect(resolveBrandForRole("user").key).toBe("shuli-tiangong");
    expect(resolveBrandForRole("administrator").key).toBe("shuli-tiangong");
  });

  it("only lets admin roles switch brands", () => {
    expect(canOverrideBrandForRole("admin")).toBe(true);
    expect(canOverrideBrandForRole("superadmin")).toBe(true);
    expect(canOverrideBrandForRole("user")).toBe(false);
    expect(canOverrideBrandForRole(undefined)).toBe(false);

    // 普通账号拿不到候选清单：前端据此不渲染切换入口。
    expect(listSelectableBrands("user")).toEqual([]);
    expect(listSelectableBrands("admin").map((brand) => brand.key))
      .toEqual(["synapse", "shuli-tiangong"]);
  });

  it("keeps each brand's icon and logo on the image-bed host", () => {
    for (const brand of Object.values(BRAND_ASSETS)) {
      expect(brand.iconUrl).toMatch(/^https:\/\/img\.cdn1\.vip\//);
      expect(brand.logoUrl).toMatch(/^https:\/\/img\.cdn1\.vip\//);
      expect(brand.name.length).toBeGreaterThan(0);
    }
  });

  it("keeps the 数理天工 icon distinct from the Synapse icon", () => {
    expect(BRAND_ASSETS["shuli-tiangong"].iconUrl).not.toBe(BRAND_ASSETS.synapse.iconUrl);
    expect(BRAND_ASSETS["shuli-tiangong"].logoUrl).not.toBe(BRAND_ASSETS.synapse.iconUrl);
  });

  it("redirects /favicon.ico to the brand matching the caller's role", () => {
    const anonymous = runFaviconHandler(undefined);
    const user = runFaviconHandler("user");
    const admin = runFaviconHandler("admin");

    expect(anonymous.redirectedTo).toBe(BRAND_ASSETS["shuli-tiangong"].iconUrl);
    expect(user.redirectedTo).toBe(BRAND_ASSETS["shuli-tiangong"].iconUrl);
    expect(admin.redirectedTo).toBe(BRAND_ASSETS.synapse.iconUrl);
  });

  it("never lets a shared cache serve one role's favicon to another", () => {
    // 同一个 URL 对两种角色返回不同图片，缓存必须区分身份。
    const { headers } = runFaviconHandler("admin");
    expect(headers["Cache-Control"]).toContain("private");
    expect(headers.Vary).toContain("Cookie");
  });
});

import type { Request, Response } from "express";
import { BRAND_ASSETS, resolveBrandForRole } from "../config/brandAssets";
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
  it("gives admin and superadmin the 数理天工 brand", () => {
    expect(resolveBrandForRole("admin").key).toBe("shuli-tiangong");
    expect(resolveBrandForRole("superadmin").key).toBe("shuli-tiangong");
  });

  it("falls back to the Synapse brand for everyone else", () => {
    // 未登录、普通用户、未知角色一律默认品牌：漏判只会让管理员看到默认品牌，
    // 不会反过来把管理员品牌漏给普通用户。
    expect(resolveBrandForRole(undefined).key).toBe("synapse");
    expect(resolveBrandForRole(null).key).toBe("synapse");
    expect(resolveBrandForRole("").key).toBe("synapse");
    expect(resolveBrandForRole("user").key).toBe("synapse");
    expect(resolveBrandForRole("administrator").key).toBe("synapse");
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

    expect(anonymous.redirectedTo).toBe(BRAND_ASSETS.synapse.iconUrl);
    expect(user.redirectedTo).toBe(BRAND_ASSETS.synapse.iconUrl);
    expect(admin.redirectedTo).toBe(BRAND_ASSETS["shuli-tiangong"].iconUrl);
  });

  it("never lets a shared cache serve one role's favicon to another", () => {
    // 同一个 URL 对两种角色返回不同图片，缓存必须区分身份。
    const { headers } = runFaviconHandler("admin");
    expect(headers["Cache-Control"]).toContain("private");
    expect(headers.Vary).toContain("Cookie");
  });
});

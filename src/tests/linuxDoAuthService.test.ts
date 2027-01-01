import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import axios from "axios";
import { config } from "../config/config";
import {
  buildLinuxDoAppDeepLink,
  buildLinuxDoAvatarUrl,
  buildLinuxDoCompletionRedirect,
  consumeLinuxDoLoginTicket,
  createLinuxDoAuthorizationUrl,
  getLinuxDoErrorRedirect,
  issueLinuxDoLoginTicket,
  normalizeLinuxDoProfile,
  parseLinuxDoAuthClient,
  resetLinuxDoAuthStateForTests,
  resolveLinuxDoFrontendCallbackUrl,
  sanitizeLinuxDoUsername,
} from "../services/auth/linuxDoAuthService";

jest.mock("axios");
const mockedAxios = axios as jest.Mocked<typeof axios>;
const baseLinuxDoConfig = {
  ...config.linuxdo,
  clientId: "linuxdo-client",
  clientSecret: "linuxdo-secret",
};

beforeEach(() => {
  Object.assign(config.linuxdo, baseLinuxDoConfig);
});

afterEach(() => {
  resetLinuxDoAuthStateForTests();
  Object.assign(config.linuxdo, baseLinuxDoConfig);
  mockedAxios.get.mockReset();
  mockedAxios.post.mockReset();
});

describe("linuxDoAuthService", () => {
  it("normalizes Linux.do payloads from nested user objects", () => {
    const profile = normalizeLinuxDoProfile({
      user: {
        id: 42,
        username: "linux.do-user",
        name: "Linux Do User",
        email: "user@example.com",
        avatar_template: "/user_avatar/linux.do/demo/{size}/1_2.png",
      },
    });

    expect(profile).toEqual(
      expect.objectContaining({
        id: "42",
        username: "linux_do_user",
        displayName: "Linux Do User",
        email: "user@example.com",
        avatarUrl: "https://linux.do/user_avatar/linux.do/demo/256/1_2.png",
      }),
    );
  });

  it("sanitizes reserved or invalid usernames into local-safe values", () => {
    expect(sanitizeLinuxDoUsername("admin", "42")).toBe("admin_ld");
    expect(sanitizeLinuxDoUsername("c#dev", "42")).toBe("c_dev");
    expect(sanitizeLinuxDoUsername("", "42")).toBe("linuxdo_42");
  });

  it("accepts absolute and protocol-relative Linux.do avatars", () => {
    expect(buildLinuxDoAvatarUrl("https://cdn.example.com/avatar.png")).toBe("https://cdn.example.com/avatar.png");
    expect(buildLinuxDoAvatarUrl("//cdn.example.com/avatar.png")).toBe("https://cdn.example.com/avatar.png");
  });

  it("consumes Linux.do login tickets only once", async () => {
    const ticket = await issueLinuxDoLoginTicket({
      token: "jwt-token",
      user: {
        id: "1",
        username: "linuxdo_user",
        email: "user@example.com",
        role: "user",
      },
      isNewUser: true,
      provider: "linuxdo",
    });

    expect(await consumeLinuxDoLoginTicket(ticket)).toEqual(
      expect.objectContaining({
        token: "jwt-token",
        isNewUser: true,
      }),
    );
    expect(await consumeLinuxDoLoginTicket(ticket)).toBeNull();
  });

  it("keeps error redirects out of the backend callback when the frontend URL is misconfigured", () => {
    config.linuxdo.callbackUrl = "https://chloemlla.com/api/auth/linuxdo/callback";
    config.linuxdo.frontendCallbackUrl = "https://chloemlla.com/api/auth/linuxdo/callback";

    const redirectUrl = new URL(getLinuxDoErrorRedirect("缺少 Linux.do 授权码或登录状态"));

    expect(redirectUrl.origin).toBe("https://chloemlla.com");
    expect(redirectUrl.pathname).toBe("/auth/linuxdo/callback");
    expect(redirectUrl.searchParams.get("error")).toBe("缺少 Linux.do 授权码或登录状态");
  });

  it("canonicalizes success frontend callback path even when config stores the backend callback", () => {
    config.linuxdo.callbackUrl = "https://chloemlla.com/api/auth/linuxdo/callback";
    config.linuxdo.frontendCallbackUrl = "https://chloemlla.com/api/auth/linuxdo/callback";

    const frontendUrl = new URL(resolveLinuxDoFrontendCallbackUrl());

    expect(frontendUrl.origin).toBe("https://chloemlla.com");
    expect(frontendUrl.pathname).toBe("/auth/linuxdo/callback");
    expect(frontendUrl.search).toBe("");
  });


  it("parses synapse-android client marker and keeps mobile completion on SPA with app deep-link helper", () => {
    expect(parseLinuxDoAuthClient("synapse-android")).toBe("synapse-android");
    expect(parseLinuxDoAuthClient("web")).toBe("web");
    expect(parseLinuxDoAuthClient(undefined)).toBe("web");

    const mobileRedirect = new URL(
      buildLinuxDoCompletionRedirect(
        {
          ticket: "ticket-value",
          intent: "login",
        },
        "synapse-android",
      ),
    );
    expect(mobileRedirect.pathname).toBe("/auth/linuxdo/callback");
    // G2-38：一次性 ticket 不再进 query（会被 Referer 与服务端日志带走），
    // 改放 URL fragment（linuxDoAuthService.ts:340-350）。其余参数仍在 query 上。
    expect(new URLSearchParams(mobileRedirect.hash.replace(/^#/, "")).get("ticket")).toBe("ticket-value");
    expect(mobileRedirect.searchParams.get("client")).toBe("synapse-android");

    const appDeepLink = new URL(
      buildLinuxDoAppDeepLink({
        ticket: "ticket-value",
        intent: "login",
      }),
    );
    expect(appDeepLink.protocol).toBe("synapse:");
    expect(appDeepLink.hostname).toBe("linuxdo-callback");
    expect(appDeepLink.searchParams.get("ticket")).toBe("ticket-value");
    expect(appDeepLink.searchParams.get("client")).toBe("synapse-android");

    const webRedirect = new URL(
      buildLinuxDoCompletionRedirect(
        {
          ticket: "web-ticket",
          intent: "login",
        },
        "web",
      ),
    );
    expect(webRedirect.pathname).toBe("/auth/linuxdo/callback");
    // 同上：ticket 走 fragment（G2-38），对 web 分支也成立。
    expect(new URLSearchParams(webRedirect.hash.replace(/^#/, "")).get("ticket")).toBe("web-ticket");
  });

  it("builds Linux.do authorization URLs from discovery with scope and PKCE", async () => {
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        authorization_endpoint: "https://connect.linux.do/oauth2/authorize",
        token_endpoint: "https://connect.linux.do/oauth2/token",
        userinfo_endpoint: "https://connect.linux.do/api/user",
        scopes_supported: ["openid", "profile", "email"],
        code_challenge_methods_supported: ["S256"],
      },
    } as any);

    const authorizationUrl = await createLinuxDoAuthorizationUrl("login");
    const parsedUrl = new URL(authorizationUrl);

    expect(parsedUrl.origin + parsedUrl.pathname).toBe("https://connect.linux.do/oauth2/authorize");
    expect(parsedUrl.searchParams.get("scope")).toBe("openid profile email");
    expect(parsedUrl.searchParams.get("response_mode")).toBe("form_post");
    expect(parsedUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(parsedUrl.searchParams.get("code_challenge")).toBeTruthy();
    expect(parsedUrl.searchParams.get("state")).toBeTruthy();
  });

  it("always uses the trusted Linux.do discovery URL even when config is overridden", async () => {
    config.linuxdo.discoveryUrl = "https://evil.example/.well-known/openid-configuration";
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        authorization_endpoint: "https://connect.linux.do/oauth2/authorize",
        token_endpoint: "https://connect.linux.do/oauth2/token",
        userinfo_endpoint: "https://connect.linux.do/api/user",
      },
    } as any);

    const authorizationUrl = await createLinuxDoAuthorizationUrl("login");

    expect(authorizationUrl).toContain("https://connect.linux.do/oauth2/authorize");
    expect(mockedAxios.get).toHaveBeenCalledWith(
      "https://connect.linux.do/.well-known/openid-configuration",
      expect.any(Object),
    );
  });

  it.each([
    ["authorization_endpoint", "authorization endpoint", "https://evil.example/oauth2/authorize"],
    ["token_endpoint", "token endpoint", "https://evil.example/oauth2/token"],
    ["userinfo_endpoint", "userinfo endpoint", "https://evil.example/api/user"],
  ] as const)("rejects discovery documents with untrusted %s values", async (field, label, badUrl) => {
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        authorization_endpoint: "https://connect.linux.do/oauth2/authorize",
        token_endpoint: "https://connect.linux.do/oauth2/token",
        userinfo_endpoint: "https://connect.linux.do/api/user",
        [field]: badUrl,
      },
    } as any);

    await expect(createLinuxDoAuthorizationUrl("login")).rejects.toThrow(
      `Linux.do ${label} must use an approved Linux.do host`,
    );
  });
});

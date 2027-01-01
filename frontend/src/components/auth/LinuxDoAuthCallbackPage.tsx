import React, { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { FaArrowLeft } from "react-icons/fa";
import getApiBaseUrl from "../../api";
import { useAuth } from "../../hooks/useAuth";
import type { User } from "../../types/auth";
import { queuePostRedirectNotification, useNotification } from "../shared/Notification";
import {
  authBackLinkClassName,
  authCardClassName,
  authDescriptionClassName,
  authFrameClassName,
  authPageShellClassName,
  authPrimaryButtonClassName,
  authSecondaryButtonClassName,
  authTitleClassName,
} from "../authStudioTheme";
import { SimpleLoadingSpinner } from "../shared/LoadingSpinner";
import { studioAccentBlobBlueClassName, studioAccentBlobSkyClassName } from "../studioTheme";
import { maybeEmitPenaltyAppealFromMessage, maybeEmitPenaltyAppealFromResponse } from "../../utils/penaltyAppeal";

function buildSynapseAndroidDeepLink(params: URLSearchParams): string {
  const deepLink = new URL("synapse://linuxdo-callback");
  const keys = ["ticket", "intent", "error", "code", "status", "mergeToken", "sessionToken", "client"];
  for (const key of keys) {
    const value = params.get(key);
    if (value) {
      deepLink.searchParams.set(key, value);
    }
  }
  if (!deepLink.searchParams.get("client")) {
    deepLink.searchParams.set("client", "synapse-android");
  }
  return deepLink.toString();
}

/**
 * G2-38 为了不让一次性 ticket 进 Referer 和服务端日志，把它放进了 URL fragment。
 * fragment 不会进 location.search，只读 query 的回调页会把 ticket 当成缺失，
 * 于是每次登录都显示"缺少票据"并弹回登录页；给 App 的深链也会漏掉 ticket。
 */
function readCallbackHashParams(): URLSearchParams {
  if (typeof window === "undefined") {
    return new URLSearchParams();
  }
  return new URLSearchParams(window.location.hash.replace(/^#/, ""));
}

/** query 优先，fragment 兜底，合并成一份参数供整页使用。 */
function mergeCallbackParams(searchParams: URLSearchParams, hashParams: URLSearchParams): URLSearchParams {
  const merged = new URLSearchParams(searchParams);
  hashParams.forEach((value, key) => {
    if (!merged.has(key)) {
      merged.set(key, value);
    }
  });
  return merged;
}

export const LinuxDoAuthCallbackPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const handledRef = useRef(false);
  const { loginWithToken } = useAuth();
  const { setNotification } = useNotification();
  const [status, setStatus] = useState("正在完成 Linux.do 登录...");
  const [deepLinkUrl, setDeepLinkUrl] = useState<string | null>(null);
  const [ticketForCopy, setTicketForCopy] = useState<string | null>(null);

  useEffect(() => {
    if (handledRef.current) {
      return;
    }
    handledRef.current = true;

    const params = mergeCallbackParams(searchParams, readCallbackHashParams());
    const error = params.get("error");
    const ticket = params.get("ticket");
    const intent = params.get("intent");
    const client = params.get("client");
    const bindStatus = params.get("status");
    const mergeToken = params.get("mergeToken");
    // Only honor the explicit mobile OAuth marker. Do not treat all Android
    // browser sessions as Synapse Mobile, or normal web Linux.do login breaks.
    const isSynapseAndroid = client === "synapse-android";

    if (error) {
      if (isSynapseAndroid) {
        const appUrl = buildSynapseAndroidDeepLink(params);
        setDeepLinkUrl(appUrl);
        setStatus("Linux.do 授权失败，正在尝试返回 Synapse Mobile...");
        window.location.replace(appUrl);
        return;
      }
      setStatus(intent === "bind" ? "Linux.do 绑定失败，正在返回个人主页..." : "Linux.do 登录失败，正在返回登录页...");
      setNotification({ message: error, type: "error" });
      // 回调错误只能经 URL 参数回传（302 带不了 HTTP 状态码）：封停要靠文案/`code` 认出来，
      // 否则被驳回的用户只会看到一句“账户已被封停”却没有任何申诉入口。
      maybeEmitPenaltyAppealFromMessage(error, "linuxdo-callback", params.get("code") || undefined);
      window.setTimeout(() => navigate(intent === "bind" ? "/profile" : "/login", { replace: true }), 800);
      return;
    }

    if (intent === "bind") {
      if (bindStatus === "merge_required" && mergeToken) {
        setStatus("检测到账号冲突，正在打开合并预览...");
        setNotification({ message: "检测到该 Linux.do 账号已绑定其他本地账号，请查看合并预览", type: "warning" });
        window.setTimeout(() => navigate(`/profile?mergeToken=${encodeURIComponent(mergeToken)}`, { replace: true }), 500);
        return;
      }

      if (bindStatus === "bound" || bindStatus === "refreshed") {
        setStatus("Linux.do 绑定已完成，正在返回个人主页...");
        setNotification({
          message: bindStatus === "bound" ? "Linux.do 绑定成功" : "Linux.do 绑定信息已刷新",
          type: "success",
        });
        window.setTimeout(() => navigate("/profile", { replace: true }), 500);
        return;
      }

      if (bindStatus === "conflict") {
        setStatus("Linux.do 绑定存在冲突，正在返回个人主页...");
        setNotification({
          message: "当前账号已绑定另一个 Linux.do 身份。如需更换，请在个人主页先解绑后再试。",
          type: "error",
        });
        window.setTimeout(() => navigate("/profile", { replace: true }), 1200);
        return;
      }

      setStatus("Linux.do 绑定状态无效，正在返回个人主页...");
      setNotification({ message: "Linux.do 绑定状态无效", type: "error" });
      window.setTimeout(() => navigate("/profile", { replace: true }), 800);
      return;
    }

    const completeLogin = async (token: string, user: unknown, isNewUser: boolean) => {
      await loginWithToken(token, user as User);
      const successNotification = {
        message: isNewUser
          ? "Linux.do 注册并登录成功，您的注册用户密码凭据也已发到您对应的邮箱，请及时更改密码"
          : "Linux.do 登录成功",
        type: "success",
        duration: isNewUser ? 8000 : undefined,
      } as const;
      if (isNewUser) {
        queuePostRedirectNotification(successNotification);
      }
      setNotification(successNotification);
      setStatus("登录成功，正在跳转...");

      window.setTimeout(() => {
        window.location.replace("/");
      }, 250);
    };

    const exchangeTicket = async (ticketValue: string) => {
      // raw fetch 不走 axios（api.ts 的 15s timeout 覆盖不到），内联中止逻辑。
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 15000);
      try {
        const response = await fetch(`${getApiBaseUrl()}/api/auth/linuxdo/exchange`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          credentials: "include",
          body: JSON.stringify({ ticket: ticketValue }),
          signal: controller.signal,
        });

        const data = await response.json();
        if (!response.ok) {
          // raw fetch 不经过 api 拦截器：封停账户要在这里弹申诉入口。
          maybeEmitPenaltyAppealFromResponse(data, response.status, "linuxdo-exchange");
          throw new Error(data?.error || "Linux.do 登录失败");
        }

        await completeLogin(data.token, data.user, Boolean(data.isNewUser));
      } catch (error) {
        if ((error as { name?: string })?.name === "AbortError") {
          throw new Error("请求超时，请稍后重试");
        }
        throw error;
      } finally {
        window.clearTimeout(timeoutId);
      }
    };

    if (!ticket) {
      setStatus("缺少 Linux.do 登录票据，正在返回登录页...");
      setNotification({ message: "缺少 Linux.do 登录票据", type: "error" });
      window.setTimeout(() => navigate("/login", { replace: true }), 800);
      return;
    }

    // Synapse Mobile: never consume the one-time ticket in the browser.
    // Prefer custom-scheme handoff so login returns to the app even when
    // Android App Links verification is still 0.
    if (isSynapseAndroid) {
      const appUrl = buildSynapseAndroidDeepLink(params);
      setDeepLinkUrl(appUrl);
      setTicketForCopy(ticket);
      setStatus("授权完成。正在打开 Synapse Mobile...");
      window.location.replace(appUrl);
      return;
    }

    const finalizeLogin = async () => {
      try {
        await exchangeTicket(ticket);
      } catch (exchangeError) {
        const message =
          exchangeError instanceof Error ? exchangeError.message : "Linux.do 登录失败";
        setStatus("Linux.do 登录失败，正在返回登录页...");
        setNotification({ message, type: "error" });
        window.setTimeout(() => navigate("/login", { replace: true }), 800);
      }
    };

    void finalizeLogin();
  }, [loginWithToken, navigate, searchParams, setNotification]);

  return (
    <div className={`${authPageShellClassName} relative`}>
      {/* 装饰：仅用 studioTheme 的 blue/sky 径向 blob（对齐 LoginPage 的 auth 骨架），
          不再用来源不明的双色渐变与任意 hex 蓝。 */}
      <div aria-hidden className={`${studioAccentBlobBlueClassName} -right-10 -top-10`} />
      <div aria-hidden className={`${studioAccentBlobSkyClassName} -bottom-8 -left-10`} />
      <div className={`${authFrameClassName} ${authCardClassName} relative text-center`}>
        <div className="mx-auto mb-5">
          <SimpleLoadingSpinner size={0.75} />
        </div>
        <h1 className={authTitleClassName}>正在登录 Linux.do</h1>
        <p className={authDescriptionClassName}>{status}</p>
        {deepLinkUrl ? (
          <div className="mt-4 space-y-3 text-left">
            <p className={authDescriptionClassName}>
              如果没有自动打开 App，请点击下方按钮，或返回 Synapse Mobile 粘贴 ticket。
            </p>
            <a
              href={deepLinkUrl}
              className={authPrimaryButtonClassName}
            >
              打开 Synapse Mobile
            </a>
            {ticketForCopy ? (
              <button
                type="button"
                className={authSecondaryButtonClassName}
                onClick={() => {
                  void navigator.clipboard?.writeText(ticketForCopy);
                  setNotification({ message: "已复制 Linux.do ticket", type: "success" });
                }}
              >
                复制 ticket
              </button>
            ) : null}
          </div>
        ) : (
          <p className={authDescriptionClassName}>
            如果没有自动跳转，请返回登录页重试。
          </p>
        )}
        <Link
          to="/login"
          className={`mt-6 ${authBackLinkClassName}`}
        >
          <FaArrowLeft className="h-3.5 w-3.5" />
          返回登录页
        </Link>
      </div>
    </div>
  );
};

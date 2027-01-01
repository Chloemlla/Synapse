import { useCallback, useEffect, useMemo, useState } from "react";
import { FaCode, FaCopy, FaExternalLinkAlt, FaShareAlt, FaTimes } from "react-icons/fa";
import { useAuth } from "../../hooks/useAuth";
import { useConfirm } from "../confirm/ConfirmDialogProvider";
import { createGeoGebraShare, deleteGeoGebraShare, listGeoGebraShares } from "../../api/geogebra";
import { cn } from "../../utils/cn";
import FeatureConsentGate from "../policy/FeatureConsentGate";
import { studioFieldClassName, studioGhostButtonClassName, studioPanelClassName, studioPillClassName, studioPrimaryButtonClassName, studioSubPanelClassName, studioTileClassName } from "../studioTheme";
import { StudioEmptyState, StudioErrorNote, StudioLoadingState, StudioSuccessNote } from "../studioFeedback";
import { prepareGeoGebraScript } from "./script";
import { geoGebraShareUrl, resolveGeoGebraEmbedUrl } from "./embed";
import type { GeoGebraLocalProject, GeoGebraShare } from "../../types/geogebra";

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

type Props = {
  project: GeoGebraLocalProject | null;
  onGetCover: () => string | null;
};

export default function GeoGebraSharePanel({ project, onGetCover }: Props) {
  const { user } = useAuth();
  const confirm = useConfirm();
  const [title, setTitle] = useState(project?.title ?? "GeoGebra 画布");
  const [allowFork, setAllowFork] = useState(true);
  const [shares, setShares] = useState<GeoGebraShare[]>([]);
  const [sharesLoading, setSharesLoading] = useState(false);
  const [onlyActive, setOnlyActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  useEffect(() => setTitle(project?.title || "GeoGebra 画布"), [project?.projectId, project?.title]);

  const activeCount = useMemo(
    () => shares.filter((share) => !share.revokedAt).length,
    [shares],
  );
  const visibleShares = useMemo(
    () => onlyActive ? shares.filter((share) => !share.revokedAt) : shares,
    [onlyActive, shares],
  );

  const loadShares = useCallback(async () => {
    setSharesLoading(true);
    setError("");
    try {
      setShares(await listGeoGebraShares());
    } catch {
      setShares([]);
      setError("分享列表暂时无法载入，请稍后重试。");
    } finally {
      setSharesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    void loadShares();
  }, [loadShares, user]);

  const publish = async () => {
    if (!user || !project || busy) return;
    const prepared = prepareGeoGebraScript(project.code);
    if (prepared.errors.length || !prepared.commands.length) {
      setError("请先修正脚本中的问题，再发布分享。");
      return;
    }
    // 封面是可选信息：画布还没运行时也可以发布脚本，只是分享页不显示预览图。
    const coverDataUrl = onGetCover();
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const share = await createGeoGebraShare({
        projectId: project.cloudRevision ? project.projectId : null,
        title: title.trim() || "GeoGebra 画布",
        canvasMode: project.canvasMode,
        commands: prepared.commands,
        coverDataUrl,
        allowFork,
      });
      setShares((items) => [share, ...items.filter((item) => item.shareId !== share.shareId)]);
      setStatus(coverDataUrl ? "分享已发布。" : "分享已发布；本次没有预览图，运行画布后重新发布即可带上。");
    } catch {
      setError("分享暂时无法发布，请稍后重试。");
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (shareId: string) => {
    const approved = await confirm({
      title: "撤销分享",
      description: "撤销后这个链接与嵌入地址会立即失效，访客无法再打开。",
      confirmLabel: "撤销分享",
      tone: "danger",
    });
    if (!approved) return;
    try {
      await deleteGeoGebraShare(shareId);
      setShares((items) => items.map((item) => item.shareId === shareId ? { ...item, revokedAt: new Date().toISOString(), coverUrl: null } : item));
      setError("");
      setStatus("分享已撤销。");
    } catch {
      setError("分享暂时无法撤销，请重试。");
    }
  };

  const copyText = async (text: string, message: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setError("");
      setStatus(message);
    } catch {
      setStatus("");
      setError("无法复制链接，请手动打开分享页面并复制地址。");
    }
  };

  const copy = (slug: string) => copyText(geoGebraShareUrl(slug), "分享链接已复制。");
  const copyEmbed = (share: GeoGebraShare) => copyText(
    resolveGeoGebraEmbedUrl(share),
    "嵌入链接已复制。",
  );
  const copyIframe = (share: GeoGebraShare) => {
    const safeEmbedUrl = escapeHtmlAttr(resolveGeoGebraEmbedUrl(share));
    const safeTitle = escapeHtmlAttr(share.title || "GeoGebra 画布");
    const snippet = `<iframe src="${safeEmbedUrl}" title="${safeTitle}" width="100%" height="560" style="border:0;border-radius:16px;" loading="lazy"></iframe>`;
    return copyText(snippet, "iframe 嵌入代码已复制。");
  };

  if (!user) {
    return <section className={studioPanelClassName}><h2 className="text-lg font-semibold text-slate-900">公开分享</h2><p className="mt-2 text-sm text-slate-600">登录后可发布和管理画布分享。</p><a href="/login" className={cn(studioPrimaryButtonClassName, "mt-4")}>登录后继续</a></section>;
  }

  return (
      <section className={studioPanelClassName} aria-labelledby="geogebra-share-heading">
          <div className="mb-4">
            <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-slate-500">Canvas Sharing</p>
            <h2 id="geogebra-share-heading" className="mt-1 text-lg font-semibold text-slate-900">公开分享</h2>
            <p className="mt-1 text-sm text-slate-500">持有链接的人可以查看这份画布；你可以随时撤销。</p>
          </div>
          {error && <StudioErrorNote className="mb-3">{error}</StudioErrorNote>}
          {status && !error && <StudioSuccessNote className="mb-3">{status}</StudioSuccessNote>}
          <FeatureConsentGate feature="geogebra-projects">
            <FeatureConsentGate feature="geogebra-share">
              <div className={cn(studioSubPanelClassName, "space-y-3")}>
                <label className="block text-xs font-semibold text-slate-600">
                  分享标题
                  <input className={cn(studioFieldClassName, "mt-1")} value={title} maxLength={120} onChange={(event) => setTitle(event.target.value)} />
                </label>
                <label className="flex min-h-11 items-center gap-2 text-sm text-slate-700">
                  <input type="checkbox" checked={allowFork} onChange={(event) => setAllowFork(event.target.checked)} />
                  允许访问者创建自己的副本
                </label>
                <button type="button" onClick={() => void publish()} disabled={busy || !project?.code.trim()} className={studioPrimaryButtonClassName}>
                  <FaShareAlt aria-hidden="true" /> {busy ? "发布中…" : "发布当前画布"}
                </button>
              </div>
            </FeatureConsentGate>
          </FeatureConsentGate>
          <div className="mt-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="min-w-0 text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">我的分享</h3>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setOnlyActive(false)}
                  aria-pressed={!onlyActive}
                  className={cn(studioPillClassName(!onlyActive), "tabular-nums")}
                >
                  全部 {shares.length}
                </button>
                <button
                  type="button"
                  onClick={() => setOnlyActive(true)}
                  aria-pressed={onlyActive}
                  className={cn(studioPillClassName(onlyActive), "tabular-nums")}
                >
                  仅有效 {activeCount}
                </button>
                <button type="button" onClick={() => void loadShares()} disabled={sharesLoading} className={studioGhostButtonClassName}>刷新</button>
              </div>
            </div>
            {sharesLoading ? (
              <StudioLoadingState text="加载分享..." minHeightClassName="min-h-[180px]" />
            ) : visibleShares.length ? visibleShares.map((share) => {
              const url = geoGebraShareUrl(share.slug);
              const embedUrl = resolveGeoGebraEmbedUrl(share);
              const isRevoked = Boolean(share.revokedAt);
              return (
                <article key={share.shareId} className={cn(studioTileClassName, "p-3", isRevoked && "opacity-80")}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <strong className="min-w-0 truncate text-sm text-slate-800">{share.title}</strong>
                        <span
                          className={cn(
                            "inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                            isRevoked
                              ? "border-slate-200 bg-slate-100 text-slate-600"
                              : "border-emerald-200 bg-emerald-50 text-emerald-700",
                          )}
                        >
                          {isRevoked ? "已撤销" : "有效"}
                        </span>
                      </div>
                      <span className="mt-1 block truncate text-xs text-slate-500">{isRevoked ? "链接已失效，访客无法再打开。" : url}</span>
                      {!isRevoked && (
                        <span className="mt-1 block truncate text-xs text-slate-400" title={embedUrl}>嵌入：{embedUrl}</span>
                      )}
                    </div>
                    {!isRevoked && (
                      <div className="flex shrink-0 flex-wrap gap-2">
                        <a href={url} target="_blank" rel="noopener noreferrer" className={studioGhostButtonClassName}><FaExternalLinkAlt aria-hidden="true" /> 新标签打开</a>
                        <button type="button" onClick={() => void copy(share.slug)} className={studioGhostButtonClassName}><FaCopy aria-hidden="true" /> 复制</button>
                        <button type="button" onClick={() => void copyEmbed(share)} className={studioGhostButtonClassName}><FaShareAlt aria-hidden="true" /> 复制嵌入</button>
                        <button type="button" onClick={() => void copyIframe(share)} className={studioGhostButtonClassName}><FaCode aria-hidden="true" /> 复制 iframe 代码</button>
                        <button type="button" onClick={() => void revoke(share.shareId)} className={cn(studioGhostButtonClassName, "text-rose-700 hover:border-rose-200 hover:bg-rose-50")}><FaTimes aria-hidden="true" /> 撤销</button>
                      </div>
                    )}
                  </div>
                </article>
              );
            }) : (
              <StudioEmptyState
                message={onlyActive && shares.length > 0
                  ? "当前没有有效的分享链接。"
                  : "还没有发布分享。想让别人看到这份画布时，在上方发布即可。"}
              />
            )}
          </div>
      </section>
  );
}

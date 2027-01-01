import { useCallback, useEffect, useMemo, useState } from "react";
import { FaCheck, FaComment, FaRedo } from "react-icons/fa";
import { useAuth } from "../../hooks/useAuth";
import { createGeoGebraComment, listGeoGebraComments, resolveGeoGebraComment } from "../../api/geogebra";
import { cn } from "../../utils/cn";
import FeatureConsentGate from "../policy/FeatureConsentGate";
import { studioFieldClassName, studioGhostButtonClassName, studioPanelClassName, studioPrimaryButtonClassName, studioSubPanelClassName, studioTextareaClassName, studioTileClassName } from "../studioTheme";
import { StudioEmptyState, StudioErrorNote, StudioErrorState, StudioLoadingState, StudioSuccessNote } from "../studioFeedback";
import type { GeoGebraLocalProject, GeoGebraReviewComment } from "../../types/geogebra";

type Props = { project: GeoGebraLocalProject | null; objectNames: string[] };

export default function GeoGebraCommentsPanel({ project, objectNames }: Props) {
  const { user } = useAuth();
  const [comments, setComments] = useState<GeoGebraReviewComment[]>([]);
  const [loading, setLoading] = useState(false);
  const [body, setBody] = useState("");
  const [objectName, setObjectName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [listError, setListError] = useState("");
  const [status, setStatus] = useState("");
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [objectFilter, setObjectFilter] = useState<string>("__all__");

  useEffect(() => {
    setObjectFilter("__all__");
    setError("");
    setStatus("");
  }, [project?.projectId]);

  const openCount = useMemo(
    () => comments.filter((comment) => comment.status === "open").length,
    [comments],
  );
  const resolvedCount = comments.length - openCount;
  const commentObjectNames = useMemo(
    () => [...new Set(comments.map((comment) => comment.objectName).filter((name): name is string => Boolean(name)))],
    [comments],
  );
  const visibleComments = useMemo(
    () => comments.filter((comment) => {
      if (onlyOpen && comment.status !== "open") return false;
      if (objectFilter === "__project__") return !comment.objectName;
      if (objectFilter !== "__all__") return comment.objectName === objectFilter;
      return true;
    }),
    [comments, objectFilter, onlyOpen],
  );

  const loadComments = useCallback(async () => {
    if (!project?.cloudRevision) {
      setComments([]);
      setListError("");
      return;
    }
    setLoading(true);
    setListError("");
    try {
      setComments(await listGeoGebraComments(project.projectId));
    } catch {
      setComments([]);
      setListError("评论暂时无法载入，请稍后重试。");
    } finally {
      setLoading(false);
    }
  }, [project?.cloudRevision, project?.projectId]);

  useEffect(() => {
    if (!user) return;
    void loadComments();
  }, [loadComments, user]);

  const submit = async () => {
    if (!project?.cloudRevision || !body.trim() || busy) return;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const comment = await createGeoGebraComment({ projectId: project.projectId, objectName: objectName || null, body: body.trim() });
      setComments((items) => [...items, comment]);
      setBody("");
      setStatus("评论已添加。");
    } catch {
      setError("评论暂时无法提交，请确认项目权限后重试。");
    } finally {
      setBusy(false);
    }
  };

  const updateCommentStatus = async (commentId: string, nextStatus: "resolved" | "open") => {
    setError("");
    try {
      const updated = await resolveGeoGebraComment(commentId, nextStatus);
      setComments((items) => items.map((item) => item.commentId === commentId ? updated : item));
      setStatus(nextStatus === "resolved" ? "评论已标记为已处理。" : "评论已重新打开。");
    } catch {
      setError("评论状态暂时无法更新。");
    }
  };

  if (!user) {
    return <section className={studioPanelClassName}><h2 className="text-lg font-semibold text-slate-900">团队评论</h2><p className="mt-2 text-sm text-slate-600">登录后可在云端项目中与团队成员交流。</p></section>;
  }
  if (!project?.cloudRevision) {
    return <section className={studioPanelClassName}><h2 className="text-lg font-semibold text-slate-900">团队评论</h2><p className="mt-2 text-sm text-slate-600">保存项目到云端后，即可添加版本或图形对象评论。</p></section>;
  }

  return (
      <section className={studioPanelClassName} aria-labelledby="geogebra-comments-heading">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-slate-500">Project Review</p>
            <h2 id="geogebra-comments-heading" className="mt-1 text-lg font-semibold text-slate-900">团队评论</h2>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800 tabular-nums">
              待处理 {openCount}
            </span>
            <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800 tabular-nums">
              已处理 {resolvedCount}
            </span>
          </div>
        </div>
        {error && <StudioErrorNote className="mb-3">{error}</StudioErrorNote>}
        {status && !error && <StudioSuccessNote className="mb-3">{status}</StudioSuccessNote>}
        <FeatureConsentGate feature="geogebra-projects">
          <div className={cn(studioSubPanelClassName, "space-y-3")}>
            <label className="block text-xs font-semibold text-slate-600">
              关联图形对象
              <select className={cn(studioFieldClassName, "mt-1")} value={objectName} onChange={(event) => setObjectName(event.target.value)}>
                <option value="">仅关联当前项目</option>
                {objectNames.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </label>
            <label className="block text-xs font-semibold text-slate-600">
              评论
              <textarea className={cn(studioTextareaClassName, "mt-1 min-h-24")} maxLength={4_000} value={body} onChange={(event) => setBody(event.target.value)} placeholder="写下需要团队成员查看的意见" />
            </label>
            <button type="button" onClick={() => void submit()} disabled={busy || !body.trim()} className={studioPrimaryButtonClassName}><FaComment aria-hidden="true" /> {busy ? "提交中…" : "添加评论"}</button>
          </div>
        </FeatureConsentGate>
        <div className="mt-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="min-w-0 text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">评论记录</h3>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <select
                className={cn(studioFieldClassName, "h-10 w-auto min-w-[140px] py-1.5 text-xs")}
                value={objectFilter}
                onChange={(event) => setObjectFilter(event.target.value)}
                aria-label="按对象筛选评论"
              >
                <option value="__all__">全部对象</option>
                <option value="__project__">仅项目评论</option>
                {commentObjectNames.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
              <button
                type="button"
                onClick={() => setOnlyOpen((value) => !value)}
                aria-pressed={onlyOpen}
                className={cn(studioGhostButtonClassName, "min-h-10 shrink-0 px-3 py-1 text-xs tabular-nums", onlyOpen && "border-slate-900 bg-slate-900 text-white hover:text-white")}
              >
                {onlyOpen ? `只看待处理（${openCount}）` : `全部（${comments.length}）`}
              </button>
            </div>
          </div>
          {loading ? (
            <StudioLoadingState text="加载评论..." minHeightClassName="min-h-[220px]" />
          ) : listError ? (
            <StudioErrorState message={listError} onRetry={() => void loadComments()} retryLabel="重新加载评论" />
          ) : visibleComments.length ? visibleComments.map((comment) => (
            <article
              key={comment.commentId}
              className={cn(
                studioTileClassName,
                "p-4",
                comment.status === "open" ? "border-l-4 border-l-amber-400" : "opacity-80",
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs font-semibold text-slate-700">
                  <span className="truncate">{comment.objectName || "项目评论"}</span>
                  <span
                    className={cn(
                      "inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                      comment.status === "resolved"
                        ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                        : "border-amber-200 bg-amber-50 text-amber-800",
                    )}
                  >
                    {comment.status === "resolved" ? "已处理" : "待处理"}
                  </span>
                </div>
                {comment.canResolve && (
                  comment.status === "open" ? (
                    <button type="button" onClick={() => void updateCommentStatus(comment.commentId, "resolved")} className={cn(studioGhostButtonClassName, "shrink-0")}>
                      <FaCheck aria-hidden="true" /> 标记已处理
                    </button>
                  ) : (
                    <button type="button" onClick={() => void updateCommentStatus(comment.commentId, "open")} className={cn(studioGhostButtonClassName, "shrink-0")}>
                      <FaRedo aria-hidden="true" /> 重新打开
                    </button>
                  )
                )}
              </div>
              <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-slate-600">{comment.body}</p>
              <time className="mt-2 block text-xs text-slate-400" dateTime={comment.createdAt}>{new Date(comment.createdAt).toLocaleString("zh-CN")}</time>
            </article>
          )) : (
            <StudioEmptyState
              message={comments.length > 0
                ? (onlyOpen && objectFilter === "__all__" ? "没有待处理的评论。" : "当前筛选条件下没有评论。")
                : "还没有评论。在上方写下意见并选择关联对象，即可提交第一条评论。"}
            />
          )}
        </div>
      </section>
  );
}

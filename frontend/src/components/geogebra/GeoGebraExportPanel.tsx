import { useCallback, useEffect, useRef, useState } from "react";
import { FaDownload, FaFileArchive, FaHistory } from "react-icons/fa";
import { cn } from "../../utils/cn";
import { studioFieldClassName, studioGhostButtonClassName, studioPanelClassName, studioSubPanelClassName } from "../studioTheme";
import { StudioEmptyState, StudioErrorNote, StudioErrorState, StudioLoadingState, StudioSuccessNote } from "../studioFeedback";
import {
  createGeoGebraExportJob,
  downloadGeoGebraAsset,
  getGeoGebraExportJob,
  listGeoGebraExportCapabilities,
  listGeoGebraJobs,
} from "../../api/geogebra";
import type { GeoGebraExportCapability, GeoGebraExportFormat, GeoGebraJob, GeoGebraLocalProject } from "../../types/geogebra";

// 异步导出面板（GEO-21）。
//
// 关键取舍：**只列出服务端真能产出的格式**。渲染类格式（SVG/PDF/GIF/MP4/PPTX）在目标端
// 由画布自身完成，这里如实标注为「画布侧」，而不是给一个点了必然失败的按钮。
// 能力清单来自服务端 /exports/capabilities，前端不硬编码第二份判断。
const POLL_INTERVAL_MS = 2_500;
const TERMINAL_STATUSES = new Set(["completed", "failed", "cancelled", "expired"]);

function formatExportStatus(status: GeoGebraJob["status"]): string {
  if (status === "queued") return "排队中";
  if (status === "running") return "处理中";
  if (status === "completed") return "已完成";
  if (status === "cancelled") return "已取消";
  if (status === "expired") return "已过期";
  return "未完成";
}

type Props = {
  project: GeoGebraLocalProject | null;
  /** 画布侧直接导出：由页面把 applet 句柄包成回调传进来，面板不持有画布引用。 */
  onExportPng?: () => void;
  onExportSvg?: () => void;
  onExportGgb?: () => void;
  onExportScript?: () => void;
};

export default function GeoGebraExportPanel({ project, onExportPng, onExportSvg, onExportGgb, onExportScript }: Props) {
  const [capabilities, setCapabilities] = useState<GeoGebraExportCapability[]>([]);
  const [format, setFormat] = useState<GeoGebraExportFormat>("zip-bundle");
  const [job, setJob] = useState<GeoGebraJob | null>(null);
  const [history, setHistory] = useState<GeoGebraJob[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const pollRef = useRef<number | null>(null);

  const serverSideFormats = capabilities.filter((item) => item.serverSide);
  const canvasSideFormats = capabilities.filter((item) => !item.serverSide);

  const stopPolling = useCallback(() => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  useEffect(() => stopPolling, [stopPolling]);

  const loadHistory = useCallback(async () => {
    try {
      const items = await listGeoGebraJobs(10);
      setHistory(items.filter((item) => item.kind === "export"));
    } catch {
      // 未登录或接口暂不可用时静默忽略，不影响画布侧直接导出。
    }
  }, []);

  const loadCapabilities = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const items = await listGeoGebraExportCapabilities();
      setCapabilities(items);
      const firstServerSide = items.find((item) => item.serverSide);
      if (firstServerSide) setFormat(firstServerSide.format);
    } catch {
      setCapabilities([]);
      setError("导出能力暂时无法读取，请稍后重试。");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCapabilities();
    void loadHistory();
  }, [loadCapabilities, loadHistory]);

  useEffect(() => {
    stopPolling();
    setJob(null);
  }, [project?.projectId, stopPolling]);

  useEffect(() => {
    if (!job || TERMINAL_STATUSES.has(job.status)) {
      stopPolling();
      return undefined;
    }
    pollRef.current = window.setInterval(() => {
      void getGeoGebraExportJob(job.jobId).then((next) => {
        setJob(next);
        if (TERMINAL_STATUSES.has(next.status)) void loadHistory();
      }).catch(() => {
        stopPolling();
        setError("导出状态暂时无法刷新。");
      });
    }, POLL_INTERVAL_MS);
    return () => stopPolling();
  }, [job, loadHistory, stopPolling]);

  const handleCreate = async () => {
    if (!project || busy) {
      if (!project) setError("请先创建或打开一个项目。");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const created = await createGeoGebraExportJob(project.projectId, format);
      setJob(created);
      setNotice("已提交打包，完成后可在下方下载。");
      void loadHistory();
    } catch (caught) {
      const status = (caught as { response?: { status?: number } })?.response?.status;
      setError(status === 409 ? "暂不支持导出该格式，请用画布自身导出。" : "暂时无法提交导出，请稍后重试。");
    } finally {
      setBusy(false);
    }
  };

  const handleDownload = async (assetId?: string) => {
    const targetAssetId = assetId ?? job?.result?.assetId;
    if (!targetAssetId) return;
    try {
      const file = await downloadGeoGebraAsset(targetAssetId);
      const url = URL.createObjectURL(file);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${project?.title ?? "geogebra"}-bundle.zip`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch {
      setError("下载失败，请在有效期内重试。");
    }
  };

  return (
    <section className={studioPanelClassName} aria-labelledby="geogebra-export-heading">
      <div className="mb-3">
        <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-slate-500">Export</p>
        <h2 id="geogebra-export-heading" className="mt-1 text-lg font-semibold text-slate-900">导出</h2>
        <p className="mt-1 text-sm text-slate-500">画布上的 PNG / SVG / GGB / 脚本文本可直接导出；需要打包归档时用下面的在线打包。</p>
      </div>

      <div className={studioSubPanelClassName}>
        <h3 className="text-sm font-semibold text-slate-900">画布直接导出</h3>
        <p className="mt-1 text-xs text-slate-500">立即下载当前画布与脚本，无需等待。</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <button type="button" onClick={onExportPng} disabled={!onExportPng} className={studioGhostButtonClassName}><FaDownload aria-hidden="true" /> PNG 图片</button>
          <button type="button" onClick={onExportSvg} disabled={!onExportSvg} className={studioGhostButtonClassName}><FaDownload aria-hidden="true" /> SVG 矢量图</button>
          <button type="button" onClick={onExportGgb} disabled={!onExportGgb} className={studioGhostButtonClassName}><FaDownload aria-hidden="true" /> GGB 文件</button>
          <button type="button" onClick={onExportScript} disabled={!onExportScript} className={studioGhostButtonClassName}><FaDownload aria-hidden="true" /> 脚本文本</button>
        </div>
        <p className="mt-2 text-xs text-slate-500">PNG / SVG / GGB 需要画布已经运行；脚本文本随时可导出。</p>
      </div>

      {loading ? (
        <StudioLoadingState text="正在读取可用格式..." minHeightClassName="min-h-[200px]" />
      ) : capabilities.length === 0 ? (
        <StudioErrorState message={error || "导出能力暂时无法读取，请稍后重试。"} onRetry={() => void loadCapabilities()} retryLabel="重新读取格式" />
      ) : (
        <div className="mt-3 space-y-3">
          <div className={studioSubPanelClassName}>
            <h3 className="text-sm font-semibold text-slate-900">在线打包</h3>
            {serverSideFormats.length ? (
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <label className="text-xs font-semibold text-slate-600">
                  格式
                  <select
                    className={cn(studioFieldClassName, "mt-1 min-h-11 py-2")}
                    value={format}
                    onChange={(event) => setFormat(event.target.value as GeoGebraExportFormat)}
                  >
                    {serverSideFormats.map((item) => <option key={item.format} value={item.format}>{item.format}</option>)}
                  </select>
                </label>
                <button type="button" onClick={() => void handleCreate()} disabled={busy || !project} className={studioGhostButtonClassName}>
                  <FaFileArchive aria-hidden="true" /> {busy ? "提交中…" : "开始打包"}
                </button>
              </div>
            ) : (
              <StudioEmptyState className="mt-2 px-4 py-8" message="暂时没有可用的打包格式，可用画布上的 PNG / GGB / 脚本文本直接导出。" />
            )}
            {serverSideFormats[0] && <p className="mt-2 text-xs text-slate-500">{serverSideFormats.find((item) => item.format === format)?.note}</p>}
          </div>

          {canvasSideFormats.length > 0 && (
            <div className={studioSubPanelClassName}>
              <h3 className="text-sm font-semibold text-slate-900">由画布侧完成</h3>
              <ul className="mt-2 space-y-1 text-xs text-slate-600">
                {canvasSideFormats.map((item) => (
                  <li key={item.format}><span className="font-semibold text-slate-700">{item.format}</span>：{item.note}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {error && capabilities.length > 0 && <StudioErrorNote className="mt-3">{error}</StudioErrorNote>}
      {notice && !error && <StudioSuccessNote className="mt-3">{notice}</StudioSuccessNote>}

      {job && (
        <div className={cn(studioSubPanelClassName, "mt-3")}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 text-sm font-semibold text-slate-800">打包任务</span>
            <span className="shrink-0 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs text-slate-600">
              {formatExportStatus(job.status)}
            </span>
          </div>
          {job.status === "failed" && <p className="mt-2 text-sm text-rose-700">{job.errorMessage ?? "打包未完成，请重试。"}</p>}
          {job.result?.summary && <p className="mt-2 text-sm text-slate-700">{job.result.summary}</p>}
          {job.result?.notes?.length ? <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-slate-600">{job.result.notes.map((note) => <li key={note}>{note}</li>)}</ul> : null}
          {job.result?.assetId && (
            <button type="button" onClick={() => void handleDownload()} className={cn(studioGhostButtonClassName, "mt-2")}>
              <FaDownload aria-hidden="true" /> 下载打包文件
            </button>
          )}
        </div>
      )}

      {history.length > 0 && (
        <div className={cn(studioSubPanelClassName, "mt-3")}>
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="flex min-w-0 items-center gap-2 text-sm font-semibold text-slate-900">
              <FaHistory className="shrink-0 text-slate-500" aria-hidden="true" />
              <span className="truncate">最近打包记录</span>
            </h3>
            <span className="shrink-0 text-xs text-slate-500 tabular-nums">{history.length} 条</span>
          </div>
          <ul className="space-y-2">
            {history.map((item) => (
              <li key={item.jobId} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white/80 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold text-slate-800">
                    {item.result?.summary || "导出打包"}
                  </span>
                  <span className="mt-0.5 block text-[11px] text-slate-500">
                    {new Date(item.createdAt).toLocaleString("zh-CN")} · {formatExportStatus(item.status)}
                  </span>
                </div>
                {item.status === "completed" && item.result?.assetId && (
                  <button
                    type="button"
                    onClick={() => void handleDownload(item.result?.assetId)}
                    className={cn(studioGhostButtonClassName, "shrink-0")}
                  >
                    <FaDownload aria-hidden="true" /> 重新下载
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

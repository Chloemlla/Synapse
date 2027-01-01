import { useEffect, useMemo, useRef, useState } from "react";
import { FaClone, FaFileAlt, FaFileImport, FaFolderOpen, FaHistory, FaPlus, FaSave, FaStar, FaTrash } from "react-icons/fa";
import { cn } from "../../utils/cn";
import {
  studioFieldClassName,
  studioGhostButtonClassName,
  studioPanelClassName,
  studioPillClassName,
  studioPrimaryButtonClassName,
  studioSubPanelClassName,
  studioTileClassName,
} from "../studioTheme";
import { StudioEmptyState, StudioErrorNote, StudioSuccessNote } from "../studioFeedback";
import type { GeoGebraLocalProject, GeoGebraLocalVersion, GeoGebraMode } from "../../types/geogebra";
import { summarizeLocalGeoGebraDiff } from "./localProjects";

const MAX_VISIBLE_VERSIONS = 6;
const MAX_IMPORT_BYTES = 200 * 1024;
const MAX_IMPORT_CODE_LENGTH = 50_000;
const VALID_MODES = new Set<GeoGebraMode>(["geometry", "3d", "graphing", "classic"]);

type ImportedProjectPayload = {
  title: string;
  code: string;
  canvasMode?: GeoGebraMode;
  folder?: string;
  tags?: string[];
};

type DiffRow = {
  key: string;
  lineNumber: number;
  kind: "same" | "removed" | "added";
  text: string;
};

function buildLineDiffRows(before: string, after: string): DiffRow[] {
  const beforeLines = before.split("\n");
  const afterLines = after.split("\n");
  const total = Math.max(beforeLines.length, afterLines.length);
  const rows: DiffRow[] = [];
  for (let index = 0; index < total; index += 1) {
    const oldLine = beforeLines[index];
    const newLine = afterLines[index];
    const lineNumber = index + 1;
    if (oldLine === newLine) {
      rows.push({ key: `same-${lineNumber}`, lineNumber, kind: "same", text: oldLine ?? "" });
    } else if (oldLine === undefined) {
      rows.push({ key: `add-${lineNumber}`, lineNumber, kind: "added", text: newLine ?? "" });
    } else if (newLine === undefined) {
      rows.push({ key: `rem-${lineNumber}`, lineNumber, kind: "removed", text: oldLine });
    } else {
      rows.push({ key: `rem-${lineNumber}`, lineNumber, kind: "removed", text: oldLine });
      rows.push({ key: `add-${lineNumber}`, lineNumber, kind: "added", text: newLine });
    }
  }
  return rows;
}

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("read-failed"));
    reader.onerror = () => reject(new Error("read-failed"));
    reader.readAsText(file, "utf-8");
  });
}

function titleFromFilename(filename: string): string {
  const cleaned = filename.replace(/\.(ggs\.txt|txt|json)$/i, "").trim();
  return cleaned.slice(0, 120) || "导入项目";
}

function parseImportedFile(fileName: string, content: string): { ok: true; data: ImportedProjectPayload } | { ok: false; message: string } {
  const trimmed = content.trim();
  if (!trimmed) {
    return { ok: false, message: "文件内容为空，请选择有效的脚本或 JSON 文件。" };
  }
  const looksLikeJson = /\.json$/i.test(fileName) || trimmed.startsWith("{");
  if (looksLikeJson) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return { ok: false, message: "JSON 文件格式不正确，需为包含 code 字段的对象。" };
      }
      const record = parsed as Record<string, unknown>;
      if (typeof record.code !== "string") {
        return { ok: false, message: "JSON 文件缺少有效的字符串字段 code。" };
      }
      const code = record.code.slice(0, MAX_IMPORT_CODE_LENGTH);
      if (!code.trim()) {
        return { ok: false, message: "JSON 文件中的脚本内容为空。" };
      }
      const title = typeof record.title === "string" && record.title.trim()
        ? record.title.trim().slice(0, 120)
        : titleFromFilename(fileName);
      const canvasMode = typeof record.canvasMode === "string" && VALID_MODES.has(record.canvasMode as GeoGebraMode)
        ? (record.canvasMode as GeoGebraMode)
        : undefined;
      const folder = typeof record.folder === "string" && record.folder.trim()
        ? record.folder.trim().slice(0, 80)
        : undefined;
      const tags = Array.isArray(record.tags)
        ? [...new Set(record.tags.filter((item): item is string => typeof item === "string").map((item) => item.trim().slice(0, 40)).filter(Boolean))].slice(0, 20)
        : undefined;
      return {
        ok: true,
        data: {
          title,
          code,
          ...(canvasMode ? { canvasMode } : {}),
          ...(folder ? { folder } : {}),
          ...(tags ? { tags } : {}),
        },
      };
    } catch {
      return { ok: false, message: "JSON 文件无法解析，请确认文件内容完整且格式正确。" };
    }
  }
  return {
    ok: true,
    data: {
      title: titleFromFilename(fileName),
      code: content.slice(0, MAX_IMPORT_CODE_LENGTH),
    },
  };
}

type Props = {
  projects: GeoGebraLocalProject[];
  currentProject: GeoGebraLocalProject | null;
  currentCode: string;
  onCreate: () => void;
  onDuplicate?: () => void;
  onImportProject?: (imported: ImportedProjectPayload) => void;
  onUpdateMetadata: (patch: Partial<Pick<GeoGebraLocalProject, "title" | "folder" | "tags" | "isFavorite">>) => void;
  onSave: () => void;
  onSnapshot: () => void;
  onOpen: (project: GeoGebraLocalProject) => void;
  onRestoreVersion: (version: GeoGebraLocalVersion) => void;
  onUndoVersion: () => void;
  onRedoVersion: () => void;
  versionCursor: number;
  onExport: () => void;
  onExportProject: () => void;
  onDelete: (projectId: string) => void;
};

export default function GeoGebraProjectPanel({
  projects,
  currentProject,
  currentCode,
  onCreate,
  onDuplicate,
  onImportProject,
  onUpdateMetadata,
  onSave,
  onSnapshot,
  onOpen,
  onRestoreVersion,
  onUndoVersion,
  onRedoVersion,
  versionCursor,
  onExport,
  onExportProject,
  onDelete,
}: Props) {
  const [tagsText, setTagsText] = useState(currentProject?.tags.join(", ") ?? "");
  const [comparison, setComparison] = useState<GeoGebraLocalVersion | null>(null);
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [importError, setImportError] = useState("");
  const [importNotice, setImportNotice] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setTagsText(currentProject?.tags.join(", ") ?? "");
    setComparison(null);
    setImportError("");
    setImportNotice("");
  }, [currentProject?.projectId]);

  const comparisonSummary = comparison ? summarizeLocalGeoGebraDiff(comparison.code, currentCode) : null;
  const diffRows = useMemo(
    () => comparison ? buildLineDiffRows(comparison.code, currentCode) : [],
    [comparison, currentCode],
  );
  const sortedProjects = useMemo(() => [...projects]
    .sort((left, right) => Number(right.isFavorite) - Number(left.isFavorite)
      || Date.parse(right.lastOpenedAt) - Date.parse(left.lastOpenedAt)), [projects]);
  const favoriteCount = useMemo(() => projects.filter((project) => project.isFavorite).length, [projects]);
  const recentProjects = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    const base = onlyFavorites ? sortedProjects.filter((project) => project.isFavorite) : sortedProjects;
    const matched = keyword
      ? base.filter((project) => `${project.title} ${project.folder} ${project.tags.join(" ")}`.toLowerCase().includes(keyword))
      : base;
    // 搜索或筛选收藏时展示全部命中项；默认沿用「最近 6 个」，避免项目一多就把面板撑长。
    return matched.slice(0, keyword || onlyFavorites || showAll ? sortedProjects.length : 6);
  }, [onlyFavorites, query, showAll, sortedProjects]);
  const versions = currentProject?.versions ?? [];

  const handleImportFile = async (file: File | null) => {
    if (!file || !onImportProject) return;
    setImportError("");
    setImportNotice("");
    if (file.size > MAX_IMPORT_BYTES) {
      setImportError("文件超过 200 KB，请精简后再导入。");
      return;
    }
    try {
      const content = await readFileAsText(file);
      const parsed = parseImportedFile(file.name, content);
      if (!parsed.ok) {
        setImportError(parsed.message);
        return;
      }
      onImportProject(parsed.data);
      setImportNotice(`已导入「${parsed.data.title}」。`);
    } catch {
      setImportError("文件暂时无法读取，请确认文件未损坏后重试。");
    }
  };

  return (
    <section className={studioPanelClassName} aria-labelledby="geogebra-project-heading">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-slate-500">Project Space</p>
          <h2 id="geogebra-project-heading" className="mt-1 text-lg font-semibold text-slate-900">项目与版本</h2>
          <p className="mt-1 text-sm text-slate-500">管理本机项目、收藏和历史快照。</p>
        </div>
        <span className={cn(studioPillClassName(false), "shrink-0")}><FaFolderOpen aria-hidden="true" /> {projects.length} 个本地项目</span>
      </div>

      {importError && <StudioErrorNote className="mb-3">{importError}</StudioErrorNote>}
      {importNotice && !importError && <StudioSuccessNote className="mb-3">{importNotice}</StudioSuccessNote>}

      {onImportProject && (
        <input
          ref={fileInputRef}
          type="file"
          accept=".txt,.ggs.txt,.json"
          className="hidden"
          aria-label="选择要导入的脚本或 JSON 文件"
          onChange={(event) => {
            void handleImportFile(event.target.files?.[0] ?? null);
            event.target.value = "";
          }}
        />
      )}

      {currentProject ? (
        <div className="grid min-w-0 gap-4 xl:grid-cols-2">
          <div className={studioSubPanelClassName}>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block min-w-0 text-xs font-semibold text-slate-600">
                项目名称
                <input
                  className={cn(studioFieldClassName, "mt-1")}
                  value={currentProject.title}
                  maxLength={120}
                  onChange={(event) => onUpdateMetadata({ title: event.target.value })}
                />
              </label>
              <label className="block min-w-0 text-xs font-semibold text-slate-600">
                文件夹
                <input
                  className={cn(studioFieldClassName, "mt-1")}
                  value={currentProject.folder}
                  maxLength={80}
                  onChange={(event) => onUpdateMetadata({ folder: event.target.value })}
                />
              </label>
            </div>
            <label className="mt-3 block text-xs font-semibold text-slate-600">
              标签（逗号分隔）
              <input
                className={cn(studioFieldClassName, "mt-1")}
                value={tagsText}
                maxLength={400}
                onChange={(event) => {
                  const next = event.target.value;
                  setTagsText(next);
                  onUpdateMetadata({ tags: [...new Set(next.split(/[,，]/).map((item) => item.trim()).filter(Boolean))].slice(0, 20) });
                }}
              />
            </label>
            <label className="mt-3 flex min-h-11 items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={currentProject.isFavorite} onChange={(event) => onUpdateMetadata({ isFavorite: event.target.checked })} />
              <FaStar className="text-amber-500" aria-hidden="true" />
              收藏并优先显示
            </label>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" onClick={onCreate} className={studioGhostButtonClassName}><FaPlus aria-hidden="true" /> 新项目</button>
              {onDuplicate && (
                <button type="button" onClick={onDuplicate} className={studioGhostButtonClassName}><FaClone aria-hidden="true" /> 复制项目</button>
              )}
              {onImportProject && (
                <button type="button" onClick={() => fileInputRef.current?.click()} className={studioGhostButtonClassName}><FaFileImport aria-hidden="true" /> 导入脚本/JSON</button>
              )}
              <button type="button" onClick={onSave} className={studioPrimaryButtonClassName}><FaSave aria-hidden="true" /> 保存项目</button>
              <button type="button" onClick={onSnapshot} className={studioGhostButtonClassName}><FaHistory aria-hidden="true" /> 保存快照</button>
              <button type="button" onClick={onExport} className={studioGhostButtonClassName}><FaFileAlt aria-hidden="true" /> 导出脚本</button>
              <button type="button" onClick={onExportProject} className={studioGhostButtonClassName}><FaFileAlt aria-hidden="true" /> 导出项目数据</button>
            </div>
            <div className="mt-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="min-w-0 text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">最近项目</h3>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setOnlyFavorites((value) => !value)}
                    aria-pressed={onlyFavorites}
                    className={cn(studioPillClassName(onlyFavorites), "inline-flex items-center gap-1 min-h-10")}
                  >
                    <FaStar className={onlyFavorites ? "text-amber-300" : "text-amber-500"} aria-hidden="true" />
                    {onlyFavorites ? `仅看收藏（${favoriteCount}）` : "全部"}
                  </button>
                  <input
                    className={cn(studioFieldClassName, "h-10 w-40 py-1.5 text-sm")}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="搜索项目"
                    aria-label="搜索本地项目"
                  />
                  <button
                    type="button"
                    onClick={() => setShowAll((value) => !value)}
                    className={cn(studioGhostButtonClassName, "min-h-10 shrink-0 px-3 py-1 text-xs")}
                    disabled={Boolean(query.trim()) || onlyFavorites}
                  >
                    {showAll ? "只看最近 6 个" : `显示全部 ${projects.length} 个`}
                  </button>
                </div>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {recentProjects.length === 0 && (
                  <p className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/80 px-4 py-6 text-sm text-slate-500 sm:col-span-2">
                    {onlyFavorites ? "没有匹配的收藏项目，取消收藏筛选或换个关键词试试。" : "没有匹配的项目，换个关键词试试。"}
                  </p>
                )}
                {recentProjects.map((project) => (
                  <div key={project.projectId} className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpen(project)}
                      aria-current={project.projectId === currentProject.projectId ? "true" : undefined}
                      className={cn("min-h-16 min-w-0 flex-1 rounded-2xl border px-3 py-2 text-left transition", project.projectId === currentProject.projectId ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white/80 text-slate-700 hover:border-slate-300")}
                    >
                      <span className="flex items-center gap-1.5 text-sm font-semibold">
                        {project.isFavorite && <FaStar className={cn("shrink-0 text-xs", project.projectId === currentProject.projectId ? "text-amber-300" : "text-amber-500")} aria-hidden="true" />}
                        <span className="min-w-0 truncate">{project.title || "未命名项目"}</span>
                      </span>
                      <span className={cn("mt-1 block truncate text-xs", project.projectId === currentProject.projectId ? "text-slate-300" : "text-slate-500")}>
                        {project.folder} · {project.tags.join(", ") || "无标签"}
                      </span>
                    </button>
                    <button type="button" onClick={() => onDelete(project.projectId)} aria-label={`删除本地项目 ${project.title}`} title="删除本地项目" className={cn(studioGhostButtonClassName, "shrink-0 text-rose-700 hover:border-rose-200 hover:bg-rose-50")}><FaTrash aria-hidden="true" /></button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className={studioSubPanelClassName}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-900">历史快照</h3>
                <p className="mt-1 text-xs text-slate-500 tabular-nums">最近 {MAX_VISIBLE_VERSIONS} 个快照 · 共 {versions.length}</p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <button type="button" onClick={onUndoVersion} disabled={!versions.length || versionCursor >= versions.length - 1} className={studioGhostButtonClassName}>撤销快照</button>
                <button type="button" onClick={onRedoVersion} disabled={versionCursor < 0} className={studioGhostButtonClassName}>重做快照</button>
                <span className={studioPillClassName(false)}><FaHistory aria-hidden="true" /> 本地</span>
              </div>
            </div>
            {versions.length ? (
              <div className="space-y-2">
                {versions.slice(0, MAX_VISIBLE_VERSIONS).map((version, index) => (
                  <article key={version.versionId} className={cn(studioTileClassName, "p-3", versionCursor === index ? "border-slate-400 bg-slate-50" : "")}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <strong className="block truncate text-sm text-slate-800">{version.label}</strong>
                        <time className="mt-1 block text-xs text-slate-500" dateTime={version.createdAt}>{new Date(version.createdAt).toLocaleString("zh-CN")}</time>
                      </div>
                      <button type="button" onClick={() => onRestoreVersion(version)} className={cn(studioGhostButtonClassName, "shrink-0")}>恢复</button>
                    </div>
                    {comparison?.versionId === version.versionId && (
                      <p className="mt-2 rounded-2xl bg-slate-50 px-3 py-2 text-xs text-slate-600">已选择此快照用于与当前脚本比较。</p>
                    )}
                    <button type="button" onClick={() => setComparison(version)} className="mt-2 text-xs font-semibold text-slate-600 underline decoration-slate-300 underline-offset-4 hover:text-slate-900">查看此版本</button>
                  </article>
                ))}
              </div>
            ) : (
              <StudioEmptyState message="保存快照后，快照会显示在这里，可随时恢复到某一版。" />
            )}
            {comparison && (
              <div className={cn(studioTileClassName, "mt-3 p-3")}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="min-w-0 text-xs font-semibold text-slate-700">{comparison.label} 与当前脚本</p>
                  <button type="button" onClick={() => setComparison(null)} className="shrink-0 text-xs font-semibold text-slate-500 underline">关闭预览</button>
                </div>
                <p className="mt-1 text-xs text-slate-600 tabular-nums">
                  修改 {comparisonSummary?.changedLines ?? 0} 行，新增 {comparisonSummary?.addedLines ?? 0} 行，删除 {comparisonSummary?.removedLines ?? 0} 行。
                </p>
                <div className="mt-2 max-h-60 overflow-auto rounded-2xl border border-slate-200 bg-white font-mono text-xs" role="region" aria-label="脚本逐行差异对比">
                  {diffRows.map((row) => (
                    <div
                      key={row.key}
                      className={cn(
                        "flex items-start gap-2 px-3 py-0.5 leading-5",
                        row.kind === "removed" && "bg-rose-50 text-rose-800",
                        row.kind === "added" && "bg-emerald-50 text-emerald-800",
                        row.kind === "same" && "text-slate-600",
                      )}
                    >
                      <span className="w-8 shrink-0 select-none text-right text-[11px] opacity-60 tabular-nums">{row.lineNumber}</span>
                      <span className="w-3 shrink-0 select-none font-semibold" aria-hidden="true">
                        {row.kind === "removed" ? "-" : row.kind === "added" ? "+" : " "}
                      </span>
                      <code className="min-w-0 flex-1 whitespace-pre-wrap break-all">{row.text || " "}</code>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        <StudioEmptyState
          message="还没有本地项目。新建一个项目即可开始编写脚本。"
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <button type="button" onClick={onCreate} className={studioPrimaryButtonClassName}><FaPlus aria-hidden="true" /> 新建项目</button>
              {onImportProject && (
                <button type="button" onClick={() => fileInputRef.current?.click()} className={studioGhostButtonClassName}><FaFileImport aria-hidden="true" /> 导入脚本/JSON</button>
              )}
            </div>
          }
        />
      )}
    </section>
  );
}

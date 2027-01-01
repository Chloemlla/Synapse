import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  FaCheck,
  FaCopy,
  FaDownload,
  FaExpand,
  FaCompress,
  FaLock,
  FaPlay,
  FaRedo,
  FaSave,
  FaStop,
  FaUnlock,
} from "react-icons/fa";
import { useAuth } from "../../hooks/useAuth";
import { cn } from "../../utils/cn";
import {
  studioAccentBlobBlueClassName,
  studioAccentBlobSkyClassName,
  studioGhostButtonClassName,
  studioHeroCardClassName,
  studioPageClassName,
  studioPanelClassName,
  studioPrimaryButtonClassName,
} from "../studioTheme";
import {
  StudioErrorNote,
  StudioModal,
  StudioModalHeader,
  StudioSuccessNote,
} from "../studioFeedback";
import { getGeoGebraProject, listGeoGebraVersions } from "../../api/geogebra";
import GeoGebraApplet, { type GeoGebraHandle } from "./GeoGebraApplet";
import GeoGebraAiPanel from "./GeoGebraAiPanel";
import GeoGebraExportPanel from "./GeoGebraExportPanel";
import GeoGebraCloudPanel from "./GeoGebraCloudPanel";
import GeoGebraCommentsPanel from "./GeoGebraCommentsPanel";
import GeoGebraEditor, { type GeoGebraEditorHandle, type GeoGebraEditorIssue } from "./GeoGebraEditor";
import GeoGebraDiagnosticsPanel from "./GeoGebraDiagnosticsPanel";
import GeoGebraProjectPanel from "./GeoGebraProjectPanel";
import {
  analyzeGeoGebraUsage,
  applyAllGeoGebraLineFixes,
  applyGeoGebraLineFix,
  type GeoGebraUsageDiagnostic,
} from "./diagnostics";
import GeoGebraSharePanel from "./GeoGebraSharePanel";
import GeoGebraTabBar from "./GeoGebraTabBar";
import {
  GeoGebraActivityPanel,
  GeoGebraLessonPanel,
  GeoGebraParametersPanel,
  GeoGebraShortcutsPanel,
  GeoGebraStructurePanel,
  GeoGebraStylePanel,
  type GeoGebraActivityLogEntry,
  type GeoGebraActivityRunSummary,
  type GeoGebraPlaybackSpeed,
} from "./GeoGebraToolsPanels";
import { resolveGeoGebraWorkbenchTab, type GeoGebraWorkbenchTabId } from "./workbenchTabs";
import {
  CANVAS_MODES,
  DEFAULT_CODE,
  STARTER_SNIPPETS,
  type GeoGebraStarterSnippet,
} from "./starterSnippets";
import {
  createLocalGeoGebraProject,
  createLocalGeoGebraVersion,
  readLocalGeoGebraProjects,
  upsertLocalGeoGebraProject,
  writeLocalGeoGebraProjects,
} from "./localProjects";
import {
  analyzeGeoGebraVariables,
  describeGeoGebraPointChanges,
  extractGeoGebraControls,
  formatGeoGebraScript,
  mergeFreePointStates,
  prepareGeoGebraScript,
  replaceGeoGebraAssignment,
  summarizeGeoGebraDiff,
  type GeoGebraMode,
  type GeoGebraPointState,
  type GeoGebraScalar,
} from "./script";
import type { GeoGebraLocalProject, GeoGebraLocalVersion, GeoGebraProject } from "../../types/geogebra";

type ConfirmAction = { title: string; message: string; action: () => void } | null;

type RunOptions = {
  /** 成功后是否记一份版本快照；全屏重建的自动运行不记，否则切一次全屏就多一份版本。 */
  snapshot?: boolean;
  /** 是否写运行日志；自动重建不写，日志只反映用户主动操作。 */
  log?: boolean;
  /** 成功后按这些坐标放回自由点（重建前抓到的拖动结果）。 */
  restorePoints?: GeoGebraPointState[];
  /** 成功后是否清空未保存的拖动记录（手动运行要清，重建要保留，用户之后还能保存）。 */
  clearDrift?: boolean;
  /** 自定义成功提示。 */
  completionNotice?: string;
};

export default function GeoGebraPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedProjectId = searchParams.get("projectId");
  const requestedShareSlug = searchParams.get("share");
  // GEO-17：`?share=<slug>` 是「从别处打开这份公开分享」的入口。
  // 工作台本身不内嵌别人的画布（避免把分享态混进本地编辑/自动同步），统一转到只读分享页。
  useEffect(() => {
    const slug = (requestedShareSlug ?? "").trim();
    if (!/^[a-z0-9-]{10,100}$/i.test(slug)) return;
    navigate(`/geogebra/share/${encodeURIComponent(slug)}`, { replace: true });
  }, [navigate, requestedShareSlug]);
  const [initialProjects] = useState(() => {
    const saved = readLocalGeoGebraProjects();
    return saved.length ? saved : [createLocalGeoGebraProject({ code: DEFAULT_CODE, title: "几何草稿", tags: ["示例"] })];
  });
  const [projects, setProjects] = useState<GeoGebraLocalProject[]>(initialProjects);
  const [currentProjectId, setCurrentProjectId] = useState(() => initialProjects[0]?.projectId ?? "");
  const currentProject = useMemo(() => projects.find((item) => item.projectId === currentProjectId) ?? projects[0] ?? null, [currentProjectId, projects]);
  const appletRef = useRef<GeoGebraHandle | null>(null);
  const editorRef = useRef<GeoGebraEditorHandle | null>(null);
  const editorSectionRef = useRef<HTMLElement | null>(null);
  const runHandlerRef = useRef<((ignoreDrift?: boolean, codeOverride?: string) => Promise<void>) | null>(null);
  const snapshotHandlerRef = useRef<(() => void) | null>(null);
  const [logs, setLogs] = useState<GeoGebraActivityLogEntry[]>([]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [runReport, setRunReport] = useState<GeoGebraActivityRunSummary | null>(null);
  const [canvasObjects, setCanvasObjects] = useState<string[]>([]);
  const [canvasMovedNames, setCanvasMovedNames] = useState<string[]>([]);
  const [selectedMovedNames, setSelectedMovedNames] = useState<string[]>([]);
  const driftBaselineRef = useRef<string | null>(null);
  const [locked, setLocked] = useState(() => typeof window !== "undefined" && window.innerWidth <= 480);
  const [compact, setCompact] = useState(() => typeof window !== "undefined" && window.innerWidth <= 1024);
  const [phone, setPhone] = useState(() => typeof window !== "undefined" && window.innerWidth <= 480);
  const [windowHeight, setWindowHeight] = useState(() => (typeof window !== "undefined" ? window.innerHeight : 760));
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);
  const [versionCursor, setVersionCursor] = useState(-1);
  const versionDraftRef = useRef<{ code: string; canvasMode: GeoGebraMode } | null>(null);
  const [selectedStyleNames, setSelectedStyleNames] = useState<string[]>([]);
  const [parameterValues, setParameterValues] = useState<Record<string, GeoGebraScalar>>({});
  const [liveAutoRun, setLiveAutoRun] = useState(false);
  const liveApplyPendingRef = useRef(false);
  const [lectureCommands, setLectureCommands] = useState<string[]>([]);
  const [lectureStep, setLectureStep] = useState(0);
  const [lecturePlaying, setLecturePlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<GeoGebraPlaybackSpeed>(1);
  const playbackSpeedRef = useRef<GeoGebraPlaybackSpeed>(1);
  playbackSpeedRef.current = playbackSpeed;
  const lectureTokenRef = useRef(0);
  const [presentationMode, setPresentationMode] = useState(false);
  const presentationModeRef = useRef(false);
  presentationModeRef.current = presentationMode;
  const confirmOpenRef = useRef(false);
  confirmOpenRef.current = Boolean(confirmAction);
  // 画布全屏：只把画布本身铺满屏幕（不是整个页面）。浏览器不支持 Fullscreen API 时
  // 退回 CSS 覆盖层，表现一致、只是不占系统全屏。
  const [canvasFullscreen, setCanvasFullscreen] = useState(false);
  const canvasStageRef = useRef<HTMLDivElement | null>(null);
  // 全屏进出时整块重建画布：GeoGebra 的响应式缩放只缩不放，全屏后画布会停在旧尺寸。
  // 令牌变化时 Applet 重新注入，注入完成后自动把当前脚本重跑一遍（见 handleAppletReady）。
  const [canvasRevision, setCanvasRevision] = useState(0);
  const canvasFullscreenRef = useRef(false);
  const canvasRebuildTimerRef = useRef<number | null>(null);
  // null = 没有待处理的重建；数组 = 重建前抓到的拖动点坐标，新画布就绪后要放回去。
  const pendingRebuildPointsRef = useRef<GeoGebraPointState[] | null>(null);
  const canvasMovedNamesRef = useRef<string[]>([]);
  canvasMovedNamesRef.current = canvasMovedNames;
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [workbenchTab, setWorkbenchTab] = useState<GeoGebraWorkbenchTabId>(() => resolveGeoGebraWorkbenchTab(searchParams.get("tab")));
  const [mobileCodeTab, setMobileCodeTab] = useState(true);
  // 功能区标签同步进 URL（replace，不堆历史记录）：刷新/分享链接能回到同一个面板。
  const selectWorkbenchTab = useCallback((id: string) => {
    const next = resolveGeoGebraWorkbenchTab(id);
    setWorkbenchTab(next);
    setSearchParams((params) => {
      const updated = new URLSearchParams(params);
      if (next === "project") updated.delete("tab");
      else updated.set("tab", next);
      return updated;
    }, { replace: true });
  }, [setSearchParams]);
  const currentCode = currentProject?.code ?? DEFAULT_CODE;
  const currentMode = currentProject?.canvasMode ?? "geometry";
  const prepared = useMemo(() => prepareGeoGebraScript(currentCode), [currentCode]);
  const failedRunStep = useMemo(() => {
    if (!runReport || runReport.stopped) return null;
    const failed = runReport.steps.find((step) => step.status === "failed");
    if (!failed) return null;
    // runReport.steps 中的 lineNumber 为指令序号；优先按命令原文反查脚本真实行号。
    const sourceLines = currentCode.split("\n");
    const matchedIdx = sourceLines.findIndex((line) => line.trim() === failed.command.trim());
    const sourceLineNumber = matchedIdx >= 0 ? matchedIdx + 1 : failed.lineNumber;
    return { lineNumber: sourceLineNumber, command: failed.command, message: failed.message };
  }, [currentCode, runReport]);
  const usageDiagnostics = useMemo(
    () => analyzeGeoGebraUsage(currentCode, currentMode, failedRunStep),
    [currentCode, currentMode, failedRunStep],
  );
  const editorIssues = useMemo<GeoGebraEditorIssue[]>(() => {
    const merged: GeoGebraEditorIssue[] = [];
    const seen = new Set<string>();
    const pushIssue = (lineNumber: number, message: string, severity: "error" | "warning") => {
      const key = `${lineNumber}:${severity}:${message}`;
      if (seen.has(key)) return;
      seen.add(key);
      merged.push({ lineNumber, message, severity });
    };
    for (const item of prepared.errors) pushIssue(item.lineNumber, item.message, "error");
    for (const item of prepared.warnings) pushIssue(item.lineNumber, item.message, "warning");
    for (const diag of usageDiagnostics) {
      pushIssue(diag.lineNumber, `${diag.title}：${diag.suggestion}`, diag.severity);
    }
    return merged;
  }, [prepared.errors, prepared.warnings, usageDiagnostics]);
  const controls = useMemo(() => extractGeoGebraControls(currentCode), [currentCode]);
  const variableReport = useMemo(() => analyzeGeoGebraVariables(currentCode), [currentCode]);
  const [movedPointStates, setMovedPointStates] = useState<GeoGebraPointState[]>([]);
  // before 从当前脚本现算（脚本可能又改过），不缓存历史文本；只缓存本次拖动的画布坐标。
  const movedPointChanges = useMemo(
    () => describeGeoGebraPointChanges(currentCode, movedPointStates.filter((point) => canvasMovedNames.includes(point.name))),
    [canvasMovedNames, currentCode, movedPointStates],
  );
  const canvasDrift = canvasMovedNames.length > 0;
  const driftConflict = canvasDrift && driftBaselineRef.current !== null && driftBaselineRef.current !== currentCode;

  const pushLog = useCallback((message: string, tone: GeoGebraActivityLogEntry["tone"] = "info") => {
    setLogs((items) => [{ id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, message, tone, at: new Date().toISOString() }, ...items].slice(0, 100));
  }, []);

  const updateProject = useCallback((transform: (project: GeoGebraLocalProject) => GeoGebraLocalProject) => {
    setProjects((items) => items.map((item) => item.projectId === currentProjectId ? transform(item) : item));
  }, [currentProjectId]);

  const updateCode = useCallback((code: string) => {
    versionDraftRef.current = null;
    setVersionCursor(-1);
    updateProject((project) => ({ ...project, code: code.slice(0, 50_000), updatedAt: new Date().toISOString() }));
  }, [updateProject]);

  const appendSnapshot = useCallback((label: string, trigger: string, codeOverride?: string, modeOverride?: GeoGebraMode) => {
    if (!currentProject) return;
    const snapshot = { ...currentProject, code: codeOverride ?? currentProject.code, canvasMode: modeOverride ?? currentProject.canvasMode };
    const version = createLocalGeoGebraVersion(snapshot, label, trigger);
    versionDraftRef.current = null;
    setVersionCursor(-1);
    updateProject((project) => ({ ...project, versions: [version, ...project.versions].slice(0, 24), updatedAt: new Date().toISOString() }));
  }, [currentProject, updateProject]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!writeLocalGeoGebraProjects(projects)) setNotice("本地存储空间不足，请导出重要项目后清理浏览器空间。");
    }, 250);
    return () => window.clearTimeout(timer);
  }, [projects]);

  useEffect(() => {
    const onResize = () => {
      setCompact(window.innerWidth <= 1024);
      setPhone(window.innerWidth <= 480);
      setWindowHeight(window.innerHeight);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    setParameterValues({});
    liveApplyPendingRef.current = false;
    setCanvasObjects([]);
    setSelectedStyleNames([]);
    setCanvasMovedNames([]);
    setSelectedMovedNames([]);
    setMovedPointStates([]);
    driftBaselineRef.current = null;
    setRunReport(null);
    setVersionCursor(-1);
    versionDraftRef.current = null;
    lectureTokenRef.current += 1;
    setLecturePlaying(false);
    setLectureCommands([]);
    setLectureStep(0);
  }, [currentProjectId]);

  const openCloudProject = useCallback(async (project: GeoGebraProject) => {
    const localVersions = await listGeoGebraVersions(project.projectId).catch(() => []);
    const local: GeoGebraLocalProject = {
      projectId: project.projectId,
      title: project.title,
      folder: project.folder,
      tags: project.tags,
      isFavorite: project.isFavorite,
      workspaceId: project.workspaceId,
      cloudRevision: project.revision,
      canvasMode: project.canvasMode,
      code: project.code,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
      lastOpenedAt: new Date().toISOString(),
      versions: localVersions.map(({ versionId, label, code, canvasMode, trigger, createdAt }) => ({ versionId, label, code, canvasMode, trigger, createdAt })),
    };
    setProjects((items) => upsertLocalGeoGebraProject(items, local));
    setCurrentProjectId(project.projectId);
    setError("");
    setNotice("云端项目已打开。");
  }, []);

  useEffect(() => {
    if (!requestedProjectId || !user?.id) return;
    let active = true;
    void getGeoGebraProject(requestedProjectId).then(async (project) => {
      if (active) await openCloudProject(project);
    }).catch(() => {
      if (active) setError("云端项目暂时无法打开。");
    });
    return () => { active = false; };
  }, [openCloudProject, requestedProjectId, user?.id]);

  // 运行脚本的唯一实现：手动「运行脚本」与全屏重建后的自动重跑都走这里。
  // 自动重建只关心把画布按新尺寸画回来，所以不记版本、不写日志、保留未保存的拖动记录。
  const executeCommands = useCallback(async (source: string, options: RunOptions = {}): Promise<boolean> => {
    const runPrepared = prepareGeoGebraScript(source);
    if (runPrepared.errors.length) {
      setError(runPrepared.errors.map((item) => `第 ${item.lineNumber} 行：${item.message}`).join("\n"));
      setRunReport({ success: false, successCount: 0, errorCount: runPrepared.errors.length, duration: 0, steps: [] });
      return false;
    }
    if (!runPrepared.commands.length) {
      setError("请先输入脚本内容。");
      return false;
    }
    setError("");
    setNotice("");
    setRunning(true);
    setProgress(0);
    const started = Date.now();
    try {
      const report = await appletRef.current?.run(
        runPrepared.commands,
        (current, total) => setProgress(total ? Math.round(current / total * 100) : 0),
        options.restorePoints,
      );
      if (!report) throw new Error("画布暂时无法运行。");
      setRunReport({
        success: report.success,
        successCount: report.successCount,
        errorCount: report.errorCount,
        duration: report.executionTime,
        steps: report.steps,
        stopped: report.stopped,
      });
      if (report.stopped) {
        setError("");
        setNotice("运行已停止。");
        if (options.log !== false) pushLog("运行已停止。", "warning");
      } else if (report.success) {
        setError("");
        setNotice(options.completionNotice ?? `运行完成：${report.successCount} 条指令。`);
        setCanvasObjects(appletRef.current?.getObjectNames() ?? []);
        if (options.snapshot !== false) appendSnapshot("运行脚本", "execution", source, currentProject?.canvasMode);
        if (options.log !== false) pushLog("脚本运行完成。", "success");
      } else {
        const message = `第 ${report.error?.lineNumber ?? 1} 行暂时无法运行，请检查该行内容。`;
        setError(message);
        if (options.log !== false) pushLog(message, "error");
      }
      return report.success;
    } catch {
      setError("画布暂时无法运行，请重试。");
      setRunReport({ success: false, successCount: 0, errorCount: 1, duration: Date.now() - started, steps: [] });
      return false;
    } finally {
      setRunning(false);
      setProgress(100);
      if (options.clearDrift !== false) {
        setCanvasMovedNames([]);
        setSelectedMovedNames([]);
        driftBaselineRef.current = null;
      }
    }
  }, [appendSnapshot, currentProject?.canvasMode, pushLog]);

  const handleRun = useCallback(async (ignoreDrift = false, codeOverride?: string) => {
    if (running) return;
    if (canvasDrift && !ignoreDrift) {
      setConfirmAction({ title: "重新运行脚本", message: "画布上的点位有尚未保存的调整。重新运行后将按脚本重新绘制。", action: () => { void runHandlerRef.current?.(true, codeOverride); } });
      return;
    }
    await executeCommands(codeOverride ?? currentCode, { snapshot: true, log: true, clearDrift: true });
  }, [canvasDrift, currentCode, executeCommands, running]);
  runHandlerRef.current = handleRun;

  const handleStopRun = useCallback(() => {
    appletRef.current?.stop();
    setNotice("已请求停止，正在结束当前指令…");
    pushLog("已请求停止运行。", "warning");
  }, [pushLog]);

  const handlePointsMoved = useCallback((names: string[]) => {
    // 只有自由点能写回脚本（readFreePoints 按 isIndependent && isMoveable 过滤）。
    // 路径上的点（如示例里的 Point(f)）拖动后也能落到这里，但它不能被重定义成坐标，
    // 若把它记进「画布调整」，用户点「保存所选点位」只会得到「所选点位暂时无法读取」的死路。
    const points = appletRef.current?.readFreePoints(names) ?? [];
    if (!points.length) return;
    const freeNames = points.map((point) => point.name);
    driftBaselineRef.current ??= currentCode;
    setCanvasMovedNames((previous) => [...new Set([...previous, ...freeNames])]);
    setSelectedMovedNames((previous) => [...new Set([...previous, ...freeNames])]);
    setMovedPointStates((previous) => {
      const merged = new Map(previous.map((point) => [point.name, point]));
      for (const point of points) merged.set(point.name, point);
      return [...merged.values()];
    });
    setNotice("画布上的点位已调整，可选择要保留的变化。");
  }, [currentCode]);

  const handleModeChange = (mode: GeoGebraMode) => {
    if (mode === currentProject?.canvasMode) return;
    const change = () => {
      if (currentProject) updateProject((project) => ({ ...project, canvasMode: mode, updatedAt: new Date().toISOString() }));
      setCanvasMovedNames([]);
      setSelectedMovedNames([]);
      driftBaselineRef.current = null;
      setRunReport(null);
    };
    if (canvasDrift) setConfirmAction({ title: "切换画布类型", message: "未保存的拖动调整将会清除。是否继续？", action: change });
    else change();
  };

  const handleSyncMovedPoints = () => {
    if (!appletRef.current || selectedMovedNames.length === 0) {
      setError("请选择要保留的点位。");
      return;
    }
    const sync = () => {
      try {
        const points = appletRef.current?.readFreePoints(selectedMovedNames) ?? [];
        if (!points.length) {
          setError("所选点位暂时无法读取。");
          return;
        }
        const nextCode = mergeFreePointStates(currentCode, points);
        updateCode(nextCode);
        setCanvasMovedNames((items) => items.filter((name) => !selectedMovedNames.includes(name)));
        setSelectedMovedNames([]);
        driftBaselineRef.current = null;
        appendSnapshot("同步自由点", "canvas_sync", nextCode);
        setNotice("所选点位已保存到脚本。");
        setError("");
      } catch {
        setError("点位暂时无法同步，请重试。");
      }
    };
    if (driftConflict) {
      const pending = appletRef.current.readFreePoints(selectedMovedNames);
      const diff = summarizeGeoGebraDiff(currentCode, mergeFreePointStates(currentCode, pending));
      const sample = diff.samples.slice(0, 3).map((item) => `第 ${item.lineNumber} 行：${item.before ?? "（空）"} → ${item.after ?? "（删除）"}`).join("；");
      setConfirmAction({
        title: "同步点位",
        message: `你在拖动点位后也修改了脚本。保存会调整 ${diff.changedLines + diff.addedLines + diff.removedLines} 行${sample ? `：${sample}` : ""}。`,
        action: sync,
      });
    } else sync();
  };

  const handleNewProject = () => {
    const next = createLocalGeoGebraProject();
    setProjects((items) => upsertLocalGeoGebraProject(items, next));
    setCurrentProjectId(next.projectId);
    setCanvasMovedNames([]);
    setSelectedMovedNames([]);
    driftBaselineRef.current = null;
    versionDraftRef.current = null;
    setVersionCursor(-1);
    setError("");
    setNotice("新项目已创建。");
  };

  const handleDeleteLocalProject = (projectId: string) => {
    const target = projects.find((item) => item.projectId === projectId);
    if (!target) return;
    const nextProjects = projects.filter((item) => item.projectId !== projectId);
    const fallback = nextProjects[0] ?? createLocalGeoGebraProject({ code: DEFAULT_CODE, title: "几何草稿", tags: ["示例"] });
    setConfirmAction({
      title: "删除本地项目",
      message: "此浏览器中的项目和快照将被移除；已保存的云端项目不会受到影响。",
      action: () => {
        setProjects(nextProjects.length ? nextProjects : [fallback]);
        if (currentProjectId === projectId) setCurrentProjectId(fallback.projectId);
        setNotice("本地项目已删除。");
      },
    });
  };

  const applySnippet = (snippet: GeoGebraStarterSnippet) => {
    if (!currentProject) return;
    updateProject((project) => ({ ...project, code: snippet.code, canvasMode: snippet.mode, updatedAt: new Date().toISOString() }));
    setCanvasMovedNames([]);
    setSelectedMovedNames([]);
    driftBaselineRef.current = null;
    versionDraftRef.current = null;
    setVersionCursor(-1);
    setRunReport(null);
    setError("");
    setNotice(`已载入示例：${snippet.title}`);
  };

  const handleLoadSnippet = (snippet: GeoGebraStarterSnippet) => {
    if (!currentProject || !currentProject.code.trim() || currentProject.code === snippet.code) {
      applySnippet(snippet);
      return;
    }
    setConfirmAction({ title: "载入示例", message: "当前脚本会被示例替换。", action: () => applySnippet(snippet) });
  };

  const handleApplyDiagnosticFix = (diagnostic: GeoGebraUsageDiagnostic) => {
    if (typeof diagnostic.afterLine !== "string") return;
    const nextCode = applyGeoGebraLineFix(currentCode, diagnostic.lineNumber, diagnostic.afterLine);
    if (nextCode === currentCode) return;
    updateCode(nextCode);
    appendSnapshot("采纳建议修正", "diagnostic_fix", nextCode);
    setError("");
    setNotice(`已按建议修正第 ${diagnostic.lineNumber} 行，可点击「运行脚本」查看效果。`);
  };

  const handleApplyAllDiagnosticFixes = () => {
    const result = applyAllGeoGebraLineFixes(currentCode, currentMode);
    if (result.appliedCount === 0 || result.code === currentCode) return;
    updateCode(result.code);
    appendSnapshot("一键修正全部建议", "diagnostic_fix", result.code);
    setError("");
    setNotice(`已一键改正 ${result.appliedCount} 处脚本问题，可点击「运行脚本」查看效果。`);
  };

  const handleResetWorkbench = () => {
    setConfirmAction({
      title: "重置工作台",
      message: "当前画布和脚本将恢复为初始示例，项目资料仍会保留。",
      action: () => {
        if (currentProject) updateProject((project) => ({ ...project, code: DEFAULT_CODE, canvasMode: "geometry", updatedAt: new Date().toISOString() }));
        appletRef.current?.reset();
        setRunReport(null);
        setCanvasObjects([]);
        setCanvasMovedNames([]);
        setSelectedMovedNames([]);
        driftBaselineRef.current = null;
        versionDraftRef.current = null;
        setVersionCursor(-1);
        lectureTokenRef.current += 1;
        setLecturePlaying(false);
        setLectureCommands([]);
        setLectureStep(0);
        setNotice("工作台已重置。");
        setError("");
      },
    });
  };

  const handleDuplicateProject = () => {
    if (!currentProject) return;
    const baseTitle = currentProject.title.trim() || "未命名项目";
    const cloned = createLocalGeoGebraProject({
      title: `${baseTitle}（副本）`,
      folder: currentProject.folder,
      tags: [...currentProject.tags],
      canvasMode: currentProject.canvasMode,
      code: currentProject.code,
    });
    setProjects((items) => upsertLocalGeoGebraProject(items, cloned));
    setCurrentProjectId(cloned.projectId);
    setError("");
    setNotice("已创建项目副本。");
  };

  const handleImportProject = (imported: {
    title: string;
    code: string;
    canvasMode?: GeoGebraMode;
    folder?: string;
    tags?: string[];
  }) => {
    const next = createLocalGeoGebraProject({
      title: imported.title.trim() || "导入项目",
      code: imported.code.slice(0, 50_000),
      canvasMode: imported.canvasMode ?? "geometry",
      folder: imported.folder?.trim() || "个人空间",
      tags: imported.tags?.slice(0, 20) ?? [],
    });
    setProjects((items) => upsertLocalGeoGebraProject(items, next));
    setCurrentProjectId(next.projectId);
    setError("");
    setNotice(`已导入项目：${next.title}`);
  };

  const handleOpenLocalProject = (project: GeoGebraLocalProject) => {
    setCurrentProjectId(project.projectId);
    setProjects((items) => items.map((item) => item.projectId === project.projectId ? { ...item, lastOpenedAt: new Date().toISOString() } : item));
    setCanvasMovedNames([]);
    setSelectedMovedNames([]);
    driftBaselineRef.current = null;
    setError("");
    setNotice("项目已打开。");
  };

  const handleSaveLocal = () => {
    if (!currentProject) return;
    updateProject((project) => ({ ...project, updatedAt: new Date().toISOString() }));
    setNotice("项目已保存在此浏览器。");
  };

  const handleSnapshot = useCallback(() => {
    appendSnapshot("手动快照", "manual");
    setNotice("快照已保存。");
  }, [appendSnapshot]);
  snapshotHandlerRef.current = handleSnapshot;

  const handleFormatScript = useCallback(() => {
    const formatted = formatGeoGebraScript(currentCode);
    if (formatted === currentCode) {
      setNotice("脚本格式已整齐，无需调整。");
      return;
    }
    updateCode(formatted);
    setError("");
    setNotice("脚本已格式化。");
  }, [currentCode, updateCode]);

  const handleRevealLine = useCallback((lineNumber: number) => {
    const switchTab = compact && !mobileCodeTab;
    if (switchTab) setMobileCodeTab(true);
    window.setTimeout(() => {
      editorSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      editorRef.current?.revealLine(lineNumber);
    }, switchTab ? 60 : 0);
  }, [compact, mobileCodeTab]);

  const applyVersion = (version: GeoGebraLocalVersion, cursor: number) => {
    if (!currentProject) return;
    versionDraftRef.current ??= { code: currentProject.code, canvasMode: currentProject.canvasMode };
    updateProject((project) => ({ ...project, code: version.code, canvasMode: version.canvasMode, updatedAt: new Date().toISOString() }));
    setVersionCursor(cursor);
    setCanvasMovedNames([]);
    setSelectedMovedNames([]);
    driftBaselineRef.current = null;
    setNotice(`已恢复到快照「${version.label}」。`);
  };

  const handleRestoreVersion = (version: GeoGebraLocalVersion) => {
    const index = currentProject?.versions.findIndex((item) => item.versionId === version.versionId) ?? -1;
    if (index < 0) return;
    setConfirmAction({ title: "恢复项目快照", message: "当前脚本会替换为所选快照。", action: () => applyVersion(version, index) });
  };

  const handleUndoVersion = () => {
    const versions = currentProject?.versions ?? [];
    const next = Math.min(versionCursor + 1, versions.length - 1);
    if (!versions[next] || next === versionCursor) return;
    applyVersion(versions[next], next);
  };

  const handleRedoVersion = () => {
    const versions = currentProject?.versions ?? [];
    if (versionCursor < 0) return;
    if (versionCursor === 0 && versionDraftRef.current) {
      const draft = versionDraftRef.current;
      versionDraftRef.current = null;
      setVersionCursor(-1);
      updateProject((project) => ({ ...project, code: draft.code, canvasMode: draft.canvasMode, updatedAt: new Date().toISOString() }));
      setNotice("已恢复到当前编辑内容。");
      return;
    }
    const next = versionCursor - 1;
    if (versions[next]) applyVersion(versions[next], next);
  };

  const handleOpenCloudProject = useCallback((project: GeoGebraProject) => {
    void openCloudProject(project).catch(() => setError("云端项目暂时无法打开。"));
  }, [openCloudProject]);

  const updateSyncedProject = useCallback((projectId: string, revision: number, workspaceId: string | null) => {
    setProjects((items) => items.map((item) => item.projectId === projectId ? { ...item, cloudRevision: revision, workspaceId, updatedAt: new Date().toISOString() } : item));
  }, []);

  const updateWorkspace = useCallback((workspaceId: string | null) => {
    if (currentProject) updateProject((project) => ({ ...project, workspaceId, updatedAt: new Date().toISOString() }));
  }, [currentProject, updateProject]);

  // 云端历史版本：应用前必须确认，因为它会直接覆盖编辑器里的当前脚本。
  const handleApplyCloudVersion = useCallback((code: string, canvasMode: GeoGebraMode) => {
    setConfirmAction({
      title: "应用云端版本",
      message: "当前脚本会被该版本替换，未保存的改动将丢失。",
      action: () => {
        updateProject((project) => ({ ...project, code, canvasMode, updatedAt: new Date().toISOString() }));
        appendSnapshot("应用云端版本", "cloud_restore", code, canvasMode);
        setNotice("已应用云端版本。");
        setError("");
      },
    });
  }, [appendSnapshot, updateProject]);

  // AI 写回：先预检，再落盘；预检不过就不写回也不执行（GEO-15/16）。
  const handleApplyAiCommands = useCallback(async (commands: string[], mode: "replace" | "append") => {
    if (!commands.length) return { ok: false, message: "没有可写入的指令。" };
    const body = commands.join("\n");
    const nextCode = mode === "replace"
      ? `${body}\n`
      : `${currentCode.trimEnd()}${currentCode.trim() ? "\n\n" : ""}// 来自 AI 的建议\n${body}\n`;
    const checked = prepareGeoGebraScript(nextCode);
    if (checked.errors.length) {
      return {
        ok: false,
        message: `生成结果未通过预检：${checked.errors.slice(0, 3).map((item) => `第 ${item.lineNumber} 行 ${item.message}`).join("；")}`,
      };
    }
    updateCode(nextCode);
    appendSnapshot(mode === "replace" ? "AI 替换脚本" : "AI 追加脚本", "ai_writeback", nextCode);
    return { ok: true, message: mode === "replace" ? "已替换编辑器内容，建议先运行确认。" : "已追加到脚本末尾，建议先运行确认。" };
  }, [appendSnapshot, currentCode, updateCode]);

  const handleParameterValueChange = (name: string, value: GeoGebraScalar) => {
    liveApplyPendingRef.current = true;
    setParameterValues((previous) => ({ ...previous, [name]: value }));
  };

  const handleResetParameters = () => {
    liveApplyPendingRef.current = false;
    setParameterValues({});
    setNotice("参数已还原为脚本中的数值。");
  };

  const applyParameters = async (runAfter: boolean) => {
    if (!currentProject) return;
    liveApplyPendingRef.current = false;
    let code = currentProject.code;
    for (const control of controls) {
      const value = parameterValues[control.name] ?? control.value;
      code = replaceGeoGebraAssignment(code, control.name, value);
    }
    updateCode(code);
    appendSnapshot("参数调节", "parameter_change", code);
    setNotice("参数已更新。");
    if (runAfter) await handleRun(true, code);
  };

  // 开启「拖动实时重绘」时防抖 300ms 自动应用参数并重跑，且不产生噪声快照与日志。
  useEffect(() => {
    if (!liveAutoRun || !liveApplyPendingRef.current || !currentProject || !controls.length) return undefined;
    const timer = window.setTimeout(() => {
      if (!liveApplyPendingRef.current || running) return;
      liveApplyPendingRef.current = false;
      let code = currentProject.code;
      for (const control of controls) {
        const value = parameterValues[control.name] ?? control.value;
        code = replaceGeoGebraAssignment(code, control.name, value);
      }
      if (code === currentProject.code) return;
      updateCode(code);
      void executeCommands(code, {
        snapshot: false,
        log: false,
        clearDrift: true,
        completionNotice: "参数已实时重绘。",
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [controls, currentProject, executeCommands, liveAutoRun, parameterValues, running, updateCode]);

  const [styleColor, setStyleColor] = useState("#0284c7");
  const [lineThickness, setLineThickness] = useState(3);
  const [pointSize, setPointSize] = useState(5);
  const [labelsVisible, setLabelsVisible] = useState(true);
  const [gridVisible, setGridVisible] = useState(false);
  const [axesVisible, setAxesVisible] = useState(true);
  const gridVisibleRef = useRef(gridVisible);
  gridVisibleRef.current = gridVisible;
  const axesVisibleRef = useRef(axesVisible);
  axesVisibleRef.current = axesVisible;
  const [styleScope, setStyleScope] = useState<"all" | "selected">("all");
  const handleToggleGrid = useCallback(() => {
    const next = !gridVisibleRef.current;
    setGridVisible(next);
    appletRef.current?.setGridVisible(next);
  }, []);
  const handleToggleAxes = useCallback(() => {
    const next = !axesVisibleRef.current;
    setAxesVisible(next);
    appletRef.current?.setAxesVisible(next);
  }, []);
  const handleResetView = useCallback(() => {
    appletRef.current?.resetView();
    setNotice("画布视角已重置。");
  }, []);
  const applyStyles = () => {
    const names = styleScope === "all" ? canvasObjects : selectedStyleNames;
    if (!names.length || !appletRef.current) {
      setError("请先运行脚本并选择要设置的对象。");
      return;
    }
    const result = appletRef.current.applyStyles({ names, color: styleColor, lineThickness, pointSize, labelVisible: labelsVisible, showGrid: gridVisible, showAxes: axesVisible });
    setNotice(`已更新 ${result.changed.length} 个对象的显示效果。`);
    setError(result.skipped.length
      ? `有 ${result.skipped.length} 个对象没有生效：${result.skipped.slice(0, 3).map((item) => `${item.name}（${item.reason}）`).join("；")}${result.skipped.length > 3 ? " 等" : ""}`
      : "");
  };

  const runLectureStep = async (step: number, commands: string[]) => {
    if (!appletRef.current) return;
    if (step <= 0) {
      appletRef.current.clear();
      setLectureStep(0);
      return;
    }
    const report = await appletRef.current.run(commands.slice(0, step));
    if (report.success) setLectureStep(step);
    else setError(`第 ${report.error?.lineNumber ?? step} 步暂时无法展示。`);
  };
  const prepareLecture = () => {
    if (prepared.errors.length || prepared.commands.length === 0) {
      setError("请先准备一份可运行的脚本。");
      return;
    }
    lectureTokenRef.current += 1;
    setLectureCommands(prepared.commands);
    setLectureStep(0);
    setLecturePlaying(false);
    setNotice("讲解内容已准备好。");
  };
  const playLecture = async () => {
    const commands = lectureCommands.length ? lectureCommands : prepared.commands;
    if (!commands.length || prepared.errors.length) {
      setError("请先准备一份可运行的脚本。");
      return;
    }
    const token = ++lectureTokenRef.current;
    const startStep = lectureStep >= commands.length ? 0 : lectureStep;
    setLectureCommands(commands);
    if (startStep === 0 && lectureStep >= commands.length) setLectureStep(0);
    setLecturePlaying(true);
    for (let step = startStep + 1; step <= commands.length; step += 1) {
      if (lectureTokenRef.current !== token) break;
      await runLectureStep(step, commands);
      await new Promise<void>((resolve) => window.setTimeout(resolve, Math.round(900 / playbackSpeedRef.current)));
    }
    if (lectureTokenRef.current === token) setLecturePlaying(false);
  };
  const stopLecture = () => {
    lectureTokenRef.current += 1;
    setLecturePlaying(false);
  };
  const togglePresentation = useCallback(async () => {
    const next = !presentationModeRef.current;
    setPresentationMode(next);
    try {
      if (next) await document.documentElement.requestFullscreen?.();
      else if (document.fullscreenElement) await document.exitFullscreen?.();
    } catch {
      setNotice(next ? "演示模式已开启。" : "已退出演示模式。");
    }
  }, []);

  // 全局快捷键：Ctrl/Cmd+S 保存快照，Escape 退出演示模式（弹窗开启时交由弹窗处理）。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (confirmOpenRef.current) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('[role="dialog"], [aria-modal="true"]')) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        snapshotHandlerRef.current?.();
        return;
      }
      if (event.key === "Escape" && presentationModeRef.current) {
        event.preventDefault();
        void togglePresentation();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [togglePresentation]);

  // 全屏切换会同时改布局并走 Fullscreen API，按钮回调与 fullscreenchange 可能各触发一次；
  // 用一次短延时把它们收敛成一次重建，也让新布局先落到 DOM 上、注入时量到的是新尺寸。
  const requestCanvasRebuild = useCallback(() => {
    if (canvasRebuildTimerRef.current !== null) window.clearTimeout(canvasRebuildTimerRef.current);
    canvasRebuildTimerRef.current = window.setTimeout(() => {
      canvasRebuildTimerRef.current = null;
      let points: GeoGebraPointState[] = [];
      if (canvasMovedNamesRef.current.length) {
        try {
          // 重建会销毁旧 applet，拖动过的点位必须先抓在手里，就绪后再放回新画布。
          points = appletRef.current?.readFreePoints(canvasMovedNamesRef.current) ?? [];
        } catch {
          points = [];
        }
      }
      pendingRebuildPointsRef.current = points;
      setCanvasRevision((value) => value + 1);
    }, 120);
  }, []);

  useEffect(() => () => {
    if (canvasRebuildTimerRef.current !== null) window.clearTimeout(canvasRebuildTimerRef.current);
  }, []);

  // 真实全屏走 Fullscreen API（画布容器自身成为全屏元素）；不支持或调用被拒时用 CSS 覆盖层，
  // 两种情况下 `canvasFullscreen` 都驱动同一套「画布铺满屏幕」的样式。
  const applyCanvasFullscreen = async (next: boolean) => {
    const stage = canvasStageRef.current;
    canvasFullscreenRef.current = next;
    setCanvasFullscreen(next);
    if (next) {
      if (stage?.requestFullscreen) {
        try {
          await stage.requestFullscreen();
        } catch {
          // 用户拒绝或浏览器策略限制：保留覆盖层模式，画布同样是全屏铺满。
        }
      }
    } else if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // 退出失败时状态已经复位，覆盖层已经收起。
      }
    }
    // 全屏元素/覆盖层的尺寸落定后整块重建画布，并（由 handleAppletReady）重跑脚本。
    requestCanvasRebuild();
  };

  const toggleCanvasFullscreen = () => void applyCanvasFullscreen(!canvasFullscreen);

  // ESC / 浏览器自带退出全屏时同步状态，否则界面会停在「已全屏」的样子。
  // 这条路径不经过 applyCanvasFullscreen，重建也要跟着走一遍。
  useEffect(() => {
    const onFullscreenChange = () => {
      if (document.fullscreenElement) return;
      if (!canvasFullscreenRef.current) return;
      canvasFullscreenRef.current = false;
      setCanvasFullscreen(false);
      requestCanvasRebuild();
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, [requestCanvasRebuild]);

  // 画布重建后由 Applet 重新注入并回调：有待处理的重建时，把当前脚本按新尺寸重跑一遍。
  // 初次挂载 pending 为 null，不会自动运行（保持「点运行脚本才开始画」的原有行为）。
  const handleAppletReady = () => {
    setNotice("画布已准备好。");
    setError("");
    const restorePoints = pendingRebuildPointsRef.current;
    if (restorePoints === null) return;
    pendingRebuildPointsRef.current = null;
    void executeCommands(currentCode, {
      snapshot: false,
      log: false,
      restorePoints,
      clearDrift: false,
      completionNotice: "画布已按新尺寸重绘，脚本已自动重新运行。",
    });
  };

  // 全屏期间锁滚动，退出后恢复（覆盖层模式下页面本来还能滚）。
  useEffect(() => {
    if (!canvasFullscreen) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [canvasFullscreen]);

  const projectFileBase = () => currentProject?.title.trim().replace(/\s+/g, "-") || "geogebra";

  const exportData = (dataUrl: string | null, filename: string) => {
    if (!dataUrl) {
      setError("导出暂时不可用，请先运行画布。");
      return;
    }
    const anchor = document.createElement("a");
    anchor.href = dataUrl;
    anchor.download = filename;
    anchor.click();
  };

  const exportPng = () => exportData(appletRef.current?.exportPng() ?? null, `${projectFileBase()}.png`);
  const exportSvg = () => exportData(appletRef.current?.exportSvg() ?? null, `${projectFileBase()}.svg`);
  const exportGgb = () => exportData(appletRef.current?.exportGgb() ?? null, `${projectFileBase()}.ggb`);

  const exportScript = () => {
    if (!currentProject) return;
    const blob = new Blob([currentProject.code], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${projectFileBase()}.ggs.txt`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const copyScript = async () => {
    try {
      await navigator.clipboard.writeText(currentProject?.code ?? "");
      setNotice("脚本已复制。");
      setError("");
    } catch {
      setError("无法复制脚本，请手动选择编辑器内容。");
    }
  };

  const exportProjectJson = () => {
    if (!currentProject) return;
    downloadTextFile(`${projectFileBase()}.json`, JSON.stringify(currentProject, null, 2));
  };

  const workbenchTabs = [
    { id: "project", label: "项目与版本", hint: "本地项目、云端同步与历史快照", badge: String(projects.length) },
    { id: "collab", label: "协作与分享", hint: "团队评论与公开分享" },
    { id: "tools", label: "参数与样式", hint: "参数调节、脚本结构与画布样式", badge: controls.length ? String(controls.length) : undefined },
    { id: "ai", label: "AI 与导出", hint: "AI 辅助与后台打包" },
    { id: "learn", label: "讲解与记录", hint: "课堂讲解与最近运行记录", badge: lectureCommands.length ? `${lectureStep}/${lectureCommands.length}` : undefined },
  ];

  return (
    <div className={cn(studioPageClassName, "min-w-0 overflow-x-hidden")}>
      <div className="mx-auto w-full min-w-0 max-w-7xl space-y-4 sm:space-y-6">
        {!presentationMode && (
          <section className={cn("relative overflow-hidden", studioHeroCardClassName)}>
            <div className={cn(studioAccentBlobBlueClassName, "-right-12 top-0")} aria-hidden="true" />
            <div className={cn(studioAccentBlobSkyClassName, "-left-10 bottom-0")} aria-hidden="true" />
            <div className="relative flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-slate-500">GeoGebra Studio</p>
                <h1 className="mt-2 text-[2rem] font-semibold leading-tight text-slate-900 sm:text-4xl">几何脚本工作台</h1>
                <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">编写脚本、调整画布并保存项目，逐步探索数学关系。</p>
                {currentProject && <p className="mt-2 truncate text-xs text-slate-500">当前项目：{currentProject.title || "未命名项目"} · {currentProject.folder || "个人空间"}</p>}
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <div className="rounded-2xl border border-slate-200 bg-slate-50/80 px-3 py-2"><span className="text-[10px] uppercase tracking-[0.2em] text-slate-400">画布</span><strong className="mt-1 block text-sm text-slate-800">{CANVAS_MODES.find((item) => item.id === currentProject?.canvasMode)?.label ?? "平面几何"}</strong></div>
                <div className="rounded-2xl border border-slate-200 bg-slate-50/80 px-3 py-2"><span className="text-[10px] uppercase tracking-[0.2em] text-slate-400">脚本行数</span><strong className="mt-1 block text-sm text-slate-800">{prepared.stats.commandLines}</strong></div>
                <div className={cn("rounded-2xl border px-3 py-2", running ? "border-sky-200 bg-sky-50/80" : "border-emerald-200 bg-emerald-50/80")}><span className="text-[10px] uppercase tracking-[0.2em] text-slate-400">运行状态</span><strong className="mt-1 block text-sm text-slate-800">{running ? `运行中 ${progress}%` : runReport?.stopped ? "已停止" : runReport?.success ? "运行成功" : "等待运行"}</strong></div>
              </div>
            </div>
          </section>
        )}

        {!presentationMode && notice && <StudioSuccessNote>{notice}</StudioSuccessNote>}
        {!presentationMode && error && <StudioErrorNote className="whitespace-pre-line">{error}</StudioErrorNote>}

        {compact && !presentationMode && (
          <div className="flex gap-2 rounded-2xl border border-slate-200 bg-white/80 p-2" role="tablist" aria-label="工作台面板">
            <button type="button" role="tab" aria-selected={mobileCodeTab} onClick={() => setMobileCodeTab(true)} className={cn(studioGhostButtonClassName, mobileCodeTab && "border-slate-900 bg-slate-900 text-white hover:bg-slate-800 hover:text-white")}>脚本</button>
            <button type="button" role="tab" aria-selected={!mobileCodeTab} onClick={() => setMobileCodeTab(false)} className={cn(studioGhostButtonClassName, !mobileCodeTab && "border-slate-900 bg-slate-900 text-white hover:bg-slate-800 hover:text-white")}>画布</button>
          </div>
        )}

        <div className={cn("grid min-w-0 gap-4 xl:grid-cols-2", presentationMode && "grid-cols-1")}>
          {!presentationMode && currentProject && (
            <section ref={editorSectionRef} className={cn(studioPanelClassName, "min-w-0", compact && !mobileCodeTab && "hidden")} aria-labelledby="geogebra-editor-heading">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-slate-500">Script Editor</p>
                  <h2 id="geogebra-editor-heading" className="mt-1 truncate text-lg font-semibold text-slate-900">{currentProject.title || "未命名项目"}</h2>
                </div>
                <select className="min-h-11 shrink-0 rounded-2xl border border-slate-200 bg-white px-3 text-sm text-slate-700" value={currentProject.canvasMode} onChange={(event) => handleModeChange(event.target.value as GeoGebraMode)} aria-label="画布类型">
                  {CANVAS_MODES.map((mode) => <option key={mode.id} value={mode.id}>{mode.label}</option>)}
                </select>
              </div>

              <div className="mb-3 flex flex-wrap items-center gap-2">
                <span className="shrink-0 text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-400">示例</span>
                <div className="flex min-w-0 flex-wrap gap-1.5">
                  {STARTER_SNIPPETS.map((snippet) => {
                    const description = (snippet as GeoGebraStarterSnippet & { description?: string }).description;
                    const modeLabel = CANVAS_MODES.find((item) => item.id === snippet.mode)?.label ?? "平面几何";
                    return (
                      <button
                        key={snippet.title}
                        type="button"
                        onClick={() => handleLoadSnippet(snippet)}
                        title={description || `${modeLabel}示例`}
                        className={cn(studioGhostButtonClassName, "min-h-9 px-3 py-1 text-xs tracking-[0.06em]")}
                      >
                        {snippet.title}
                      </button>
                    );
                  })}
                </div>
              </div>

              <GeoGebraEditor
                ref={editorRef}
                value={currentProject.code}
                onChange={updateCode}
                onRun={() => void handleRun()}
                issues={editorIssues}
                onFormat={handleFormatScript}
                canvasMode={currentProject.canvasMode}
              />

              <div className="mt-3 flex flex-wrap items-center gap-2.5">
                <div className="flex flex-wrap items-center gap-2" role="group" aria-label="主操作">
                  <button type="button" onClick={() => running ? handleStopRun() : void handleRun()} className={studioPrimaryButtonClassName}>
                    {running ? <><FaStop className="shrink-0" aria-hidden="true" /> 停止运行</> : <><FaPlay className="shrink-0" aria-hidden="true" /> 运行脚本</>}
                  </button>
                  <button type="button" onClick={handleSnapshot} disabled={running} className={studioGhostButtonClassName}><FaSave className="shrink-0" aria-hidden="true" /> 保存快照</button>
                </div>

                <span className="hidden h-5 w-px bg-slate-200 sm:block" aria-hidden="true" />

                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="画布操作">
                  <button type="button" onClick={() => setConfirmAction({ title: "清空画布", message: "当前图形将被移除，但脚本不会更改。", action: () => { appletRef.current?.clear(); setCanvasObjects([]); setNotice("画布已清空。"); } })} disabled={running} className={studioGhostButtonClassName}>清空画布</button>
                  <button type="button" onClick={handleResetWorkbench} disabled={running} className={studioGhostButtonClassName}><FaRedo className="shrink-0" aria-hidden="true" /> 重置</button>
                  <button type="button" onClick={() => setLocked((value) => !value)} className={studioGhostButtonClassName}>{locked ? <FaLock className="shrink-0" aria-hidden="true" /> : <FaUnlock className="shrink-0" aria-hidden="true" />} {locked ? "解锁拖动" : "锁定拖动"}</button>
                  <button type="button" onClick={() => void togglePresentation()} className={studioGhostButtonClassName}><FaExpand className="shrink-0" aria-hidden="true" /> 演示模式</button>
                </div>

                <span className="hidden h-5 w-px bg-slate-200 sm:block" aria-hidden="true" />

                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="导出操作">
                  <button type="button" onClick={exportPng} disabled={running} className={studioGhostButtonClassName}><FaDownload className="shrink-0" aria-hidden="true" /> PNG</button>
                  <button type="button" onClick={exportSvg} disabled={running} className={studioGhostButtonClassName}><FaDownload className="shrink-0" aria-hidden="true" /> SVG</button>
                  <button type="button" onClick={exportGgb} disabled={running} className={studioGhostButtonClassName}><FaDownload className="shrink-0" aria-hidden="true" /> GGB</button>
                  <button type="button" onClick={() => void copyScript()} className={studioGhostButtonClassName}><FaCopy className="shrink-0" aria-hidden="true" /> 复制脚本</button>
                </div>
              </div>
              <GeoGebraDiagnosticsPanel
                diagnostics={usageDiagnostics}
                onRevealLine={handleRevealLine}
                onApplyFix={handleApplyDiagnosticFix}
                onApplyAllFixes={handleApplyAllDiagnosticFixes}
                onSwitchMode={handleModeChange}
              />
              {prepared.warnings.length > 0 && <p className="mt-3 rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">部分脚本指令可能需要较长时间运行，请确认内容后再继续。</p>}
              {runReport && !runReport.stopped && <p className={cn("mt-3 rounded-2xl border px-3 py-2 text-xs tabular-nums", runReport.success ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-rose-200 bg-rose-50 text-rose-700")}>{runReport.success ? `最近运行成功：${runReport.successCount} 条指令，${runReport.duration} ms。` : `最近运行未完成：${runReport.errorCount} 处需要检查。`}</p>}
              {runReport?.stopped && <p className="mt-3 rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">最近一次运行已由你停止。</p>}
            </section>
          )}

          <section
            ref={canvasStageRef}
            aria-label="GeoGebra 画布区域"
            className={cn(
              "min-w-0",
              // 全屏与常规布局是两套互斥的容器样式，所以用三元而不是叠加 class：
              // space-y / sticky 这类工具类没有固定优先级，叠加会按样式表顺序决定胜负。
              canvasFullscreen
                ? "fixed inset-0 z-[60] flex h-full w-full flex-col bg-white"
                : "space-y-4",
              !canvasFullscreen && compact && mobileCodeTab && !presentationMode && "hidden",
              !canvasFullscreen && !compact && !presentationMode && "xl:sticky xl:top-4 xl:self-start",
            )}
          >
            <div className={cn("min-w-0", canvasFullscreen && "flex min-h-0 flex-1 flex-col")}>
              <GeoGebraApplet
                key={currentProject?.canvasMode ?? "geometry"}
                ref={appletRef}
                mode={currentProject?.canvasMode ?? "geometry"}
                height={phone ? 390 : presentationMode ? Math.max(480, windowHeight - 120) : 560}
                fill={canvasFullscreen}
                hideHeader={canvasFullscreen}
                objectCount={canvasObjects.length}
                gridVisible={gridVisible}
                axesVisible={axesVisible}
                onToggleGrid={handleToggleGrid}
                onToggleAxes={handleToggleAxes}
                onResetView={handleResetView}
                headerAction={(
                  <button
                    type="button"
                    onClick={() => void toggleCanvasFullscreen()}
                    className={cn(studioGhostButtonClassName, "min-h-8 px-2.5 py-1 text-xs")}
                    aria-label="全屏展示画布"
                  >
                    <FaExpand size={12} aria-hidden="true" /> 全屏
                  </button>
                )}
                locked={locked}
                revision={canvasRevision}
                onReady={handleAppletReady}
                onError={(message) => {
                  // 注入失败时丢掉待重跑的标记：重试成功后不该悄悄跑一遍脚本。
                  pendingRebuildPointsRef.current = null;
                  setError(message);
                }}
                onPointsMoved={handlePointsMoved}
              />
            </div>
            {canvasFullscreen && (
              <button
                type="button"
                onClick={() => void toggleCanvasFullscreen()}
                className={cn(studioGhostButtonClassName, "absolute right-3 top-3 z-10 shadow-sm backdrop-blur")}
                aria-label="退出全屏画布"
              >
                <FaCompress /> 退出全屏
              </button>
            )}
            {!presentationMode && !canvasFullscreen && canvasDrift && (
              <section className={studioPanelClassName}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0"><p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-amber-700">画布调整</p><h2 className="mt-1 text-sm font-semibold text-slate-900">选择要保存的点位</h2><p className="mt-1 text-xs text-slate-500">未保存的点位会在重新运行或切换画布时恢复到脚本中的位置。</p></div>
                  <div className="flex shrink-0 gap-2">
                    <button type="button" onClick={handleSyncMovedPoints} className={studioPrimaryButtonClassName}><FaCheck /> 保存所选点位</button>
                    <button type="button" onClick={() => { setCanvasMovedNames([]); setSelectedMovedNames([]); driftBaselineRef.current = null; setNotice("未保存的点位调整已忽略。"); }} className={studioGhostButtonClassName}>忽略调整</button>
                  </div>
                </div>
                {driftConflict && <p className="mt-3 rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">脚本内容也有更新，保存点位前会再次确认。</p>}
                {movedPointChanges.length > 0 && (
                  <ul className="mt-3 space-y-2">
                    {movedPointChanges.slice(0, 6).map((change) => (
                      <li key={change.name} className="rounded-2xl border border-slate-200 bg-white/80 px-3 py-2 text-xs text-slate-600">
                        <span className="font-semibold text-slate-700">{change.name}</span>
                        <span className="mt-1 block font-mono text-[11px] text-slate-500">{change.before ?? "脚本里还没有这条定义，保存后会新增。"}</span>
                        <span className="mt-1 block font-mono text-[11px] text-sky-700">保存后：{change.after}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  {canvasMovedNames.map((name) => <label key={name} className="inline-flex min-h-10 items-center gap-2 rounded-full border border-slate-200 bg-white px-3 text-sm text-slate-700"><input type="checkbox" checked={selectedMovedNames.includes(name)} onChange={() => setSelectedMovedNames((items) => items.includes(name) ? items.filter((item) => item !== name) : [...items, name])} />{name}</label>)}
                </div>
              </section>
            )}
          </section>
        </div>

        {!presentationMode && (
          <>
            <GeoGebraTabBar tabs={workbenchTabs} value={workbenchTab} onChange={selectWorkbenchTab} ariaLabel="工作台功能区" />

            <div role="tabpanel" id="geogebra-workbench-panel-project" aria-labelledby="geogebra-workbench-tab-project" hidden={workbenchTab !== "project"} className="space-y-4">
              <GeoGebraProjectPanel
                projects={projects}
                currentProject={currentProject}
                currentCode={currentCode}
                onCreate={handleNewProject}
                onUpdateMetadata={(patch) => currentProject && updateProject((project) => ({ ...project, ...patch, updatedAt: new Date().toISOString() }))}
                onSave={handleSaveLocal}
                onSnapshot={handleSnapshot}
                onOpen={handleOpenLocalProject}
                onRestoreVersion={handleRestoreVersion}
                onUndoVersion={handleUndoVersion}
                onRedoVersion={handleRedoVersion}
                versionCursor={versionCursor}
                onExport={exportScript}
                onExportProject={exportProjectJson}
                onDuplicate={handleDuplicateProject}
                onImportProject={handleImportProject}
                onDelete={handleDeleteLocalProject}
              />
              <GeoGebraCloudPanel
                project={currentProject}
                onProjectSynced={updateSyncedProject}
                onOpenProject={handleOpenCloudProject}
                onProjectDeleted={(projectId) => setProjects((items) => items.map((item) => item.projectId === projectId ? { ...item, cloudRevision: undefined, workspaceId: null } : item))}
                onWorkspaceChange={updateWorkspace}
                onApplyVersion={handleApplyCloudVersion}
              />
            </div>

            <div role="tabpanel" id="geogebra-workbench-panel-collab" aria-labelledby="geogebra-workbench-tab-collab" hidden={workbenchTab !== "collab"} className="space-y-4">
              <GeoGebraCommentsPanel project={currentProject} objectNames={canvasObjects} />
              <GeoGebraSharePanel project={currentProject} onGetCover={() => appletRef.current?.exportPng() ?? null} />
            </div>

            <div role="tabpanel" id="geogebra-workbench-panel-tools" aria-labelledby="geogebra-workbench-tab-tools" hidden={workbenchTab !== "tools"} className="grid min-w-0 gap-4 xl:grid-cols-2">
              <GeoGebraParametersPanel
                controls={controls}
                values={parameterValues}
                liveAutoRun={liveAutoRun}
                running={running}
                onToggleLiveAutoRun={setLiveAutoRun}
                onChange={handleParameterValueChange}
                onResetValues={handleResetParameters}
                onApply={(runAfter) => void applyParameters(runAfter)}
              />
              <GeoGebraStructurePanel
                report={variableReport}
                onRevealLine={handleRevealLine}
              />
              <GeoGebraStylePanel
                color={styleColor}
                lineThickness={lineThickness}
                pointSize={pointSize}
                labelsVisible={labelsVisible}
                gridVisible={gridVisible}
                axesVisible={axesVisible}
                styleScope={styleScope}
                canvasObjects={canvasObjects}
                selectedStyleNames={selectedStyleNames}
                onColorChange={setStyleColor}
                onLineThicknessChange={setLineThickness}
                onPointSizeChange={setPointSize}
                onLabelsVisibleChange={setLabelsVisible}
                onGridVisibleChange={setGridVisible}
                onAxesVisibleChange={setAxesVisible}
                onScopeChange={setStyleScope}
                onToggleObject={(name) => setSelectedStyleNames((items) => items.includes(name) ? items.filter((item) => item !== name) : [...items, name])}
                onApply={applyStyles}
              />
              <GeoGebraShortcutsPanel
                onExportPng={exportPng}
                onExportSvg={exportSvg}
                onExportGgb={exportGgb}
                onExportScript={exportScript}
                onCopyScript={() => void copyScript()}
                onFormatScript={handleFormatScript}
              />
            </div>

            <div role="tabpanel" id="geogebra-workbench-panel-ai" aria-labelledby="geogebra-workbench-tab-ai" hidden={workbenchTab !== "ai"} className="grid min-w-0 gap-4 xl:grid-cols-2">
              <GeoGebraAiPanel
                project={currentProject}
                canvasMode={currentProject?.canvasMode ?? "geometry"}
                code={currentCode}
                objectNames={canvasObjects}
                onApplyCommands={handleApplyAiCommands}
              />
              <GeoGebraExportPanel
                project={currentProject}
                onExportPng={exportPng}
                onExportSvg={exportSvg}
                onExportGgb={exportGgb}
                onExportScript={exportScript}
              />
            </div>

            <div role="tabpanel" id="geogebra-workbench-panel-learn" aria-labelledby="geogebra-workbench-tab-learn" hidden={workbenchTab !== "learn"} className="grid min-w-0 gap-4 xl:grid-cols-2">
              <GeoGebraLessonPanel
                lectureCommands={lectureCommands}
                lectureStep={lectureStep}
                lecturePlaying={lecturePlaying}
                playbackSpeed={playbackSpeed}
                onSpeedChange={setPlaybackSpeed}
                onPrepare={prepareLecture}
                onJumpStep={(step) => void runLectureStep(step, lectureCommands)}
                onTogglePlay={() => lecturePlaying ? stopLecture() : void playLecture()}
              />
              <GeoGebraActivityPanel
                runReport={runReport}
                logs={logs}
                onRevealLine={handleRevealLine}
                onClearLogs={() => setLogs([])}
              />
            </div>
          </>
        )}

        {presentationMode && <div className="fixed inset-x-0 top-0 z-50 flex flex-wrap items-center justify-between gap-2 bg-white/90 px-4 py-3 shadow-sm backdrop-blur"><span className="min-w-0 text-sm font-semibold text-slate-700">演示模式</span><div className="flex shrink-0 flex-wrap gap-2"><button type="button" onClick={() => void handleRun(true)} className={studioGhostButtonClassName}>重新运行</button><button type="button" onClick={exportPng} className={studioGhostButtonClassName}>导出 PNG</button><button type="button" onClick={exportSvg} className={studioGhostButtonClassName}>导出 SVG</button><button type="button" onClick={exportGgb} className={studioGhostButtonClassName}>导出 GGB</button><button type="button" onClick={() => void togglePresentation()} className={studioPrimaryButtonClassName}>退出演示</button></div></div>}

        <StudioModal
          open={Boolean(confirmAction)}
          onClose={() => setConfirmAction(null)}
          titleId="geogebra-confirm-title"
          maxWidthClassName="max-w-md"
          footer={(
            <>
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className={cn(studioGhostButtonClassName, "flex-1")}
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  const action = confirmAction?.action;
                  setConfirmAction(null);
                  action?.();
                }}
                className={cn(studioPrimaryButtonClassName, "flex-1")}
              >
                继续
              </button>
            </>
          )}
        >
          {confirmAction && (
            <StudioModalHeader
              titleId="geogebra-confirm-title"
              title={confirmAction.title}
              description={confirmAction.message}
              onClose={() => setConfirmAction(null)}
            />
          )}
        </StudioModal>
      </div>
    </div>
  );
}

function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

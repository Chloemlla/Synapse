import {
  FaAlignLeft,
  FaCheck,
  FaChevronLeft,
  FaChevronRight,
  FaCode,
  FaCopy,
  FaDownload,
  FaListUl,
  FaPause,
  FaPlay,
  FaRedo,
  FaTrash,
} from "react-icons/fa";
import { cn } from "../../utils/cn";
import {
  studioEyebrowClassName,
  studioGhostButtonClassName,
  studioPanelClassName,
  studioPillClassName,
  studioPrimaryButtonClassName,
} from "../studioTheme";
import { StudioEmptyState } from "../studioFeedback";
import type { GeoGebraRunStep } from "./GeoGebraApplet";
import type { GeoGebraControl, GeoGebraScalar, GeoGebraVariableReport } from "./script";

export type GeoGebraPlaybackSpeed = 0.5 | 1 | 1.5 | 2;

export type GeoGebraActivityLogEntry = {
  id: string;
  message: string;
  tone: "info" | "success" | "warning" | "error";
  at: string;
};

export type GeoGebraActivityRunSummary = {
  success: boolean;
  successCount: number;
  errorCount: number;
  duration: number;
  steps: GeoGebraRunStep[];
  stopped?: boolean;
};

const STYLE_COLOR_SWATCHES = [
  { hex: "#0f172a", label: "墨黑" },
  { hex: "#0284c7", label: "天蓝" },
  { hex: "#059669", label: "翠绿" },
  { hex: "#d97706", label: "赭橙" },
  { hex: "#e11d48", label: "朱红" },
  { hex: "#0d9488", label: "青黛" },
] as const;

const PLAYBACK_SPEEDS: GeoGebraPlaybackSpeed[] = [0.5, 1, 1.5, 2];

export type GeoGebraParametersPanelProps = {
  controls: GeoGebraControl[];
  values: Record<string, GeoGebraScalar>;
  liveAutoRun: boolean;
  running: boolean;
  onToggleLiveAutoRun: (next: boolean) => void;
  onChange: (name: string, value: GeoGebraScalar) => void;
  onResetValues: () => void;
  onApply: (runAfter: boolean) => void;
};

export function GeoGebraParametersPanel({
  controls,
  values,
  liveAutoRun,
  running,
  onToggleLiveAutoRun,
  onChange,
  onResetValues,
  onApply,
}: GeoGebraParametersPanelProps) {
  const hasOverrides = controls.some(
    (control) => Object.prototype.hasOwnProperty.call(values, control.name) && values[control.name] !== control.value,
  );

  return (
    <section className={studioPanelClassName}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className={studioEyebrowClassName}>Parameters</p>
          <h2 className="mt-1 text-lg font-semibold text-slate-900">参数调节</h2>
          <p className="mt-1 text-sm text-slate-500">识别脚本里的简单数字、开关与文本，支持拖动实时重绘或手动应用。</p>
        </div>
        <label className={cn(
          "inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold transition",
          liveAutoRun
            ? "border-sky-300 bg-sky-50 text-sky-800"
            : "border-slate-200 bg-white/80 text-slate-600 hover:border-slate-300",
        )}>
          <input
            type="checkbox"
            className="h-3.5 w-3.5 accent-sky-600"
            checked={liveAutoRun}
            onChange={(event) => onToggleLiveAutoRun(event.target.checked)}
          />
          <span>拖动实时重绘</span>
        </label>
      </div>

      {controls.length ? (
        <div className="space-y-3">
          {controls.map((control) => {
            const currentValue = values[control.name] ?? control.value;
            return (
              <div key={control.name} className="rounded-2xl border border-slate-200 bg-white/80 p-3">
                <div className="mb-2 flex items-center justify-between gap-2 text-xs font-semibold text-slate-600">
                  <span className="min-w-0 truncate font-mono text-slate-800">{control.name}</span>
                  <span className="shrink-0 tabular-nums text-slate-400">第 {control.lineNumber} 行</span>
                </div>

                {control.type === "number" ? (
                  <div className="space-y-2">
                    <div className="flex items-center gap-3">
                      <input
                        className="min-w-0 flex-1 accent-slate-900"
                        type="range"
                        min={control.min}
                        max={control.max}
                        step={control.step}
                        value={Number(currentValue)}
                        aria-label={`${control.name} 滑块`}
                        onChange={(event) => onChange(control.name, Number(event.target.value))}
                      />
                      <input
                        className="w-24 shrink-0 rounded-2xl border border-slate-200 bg-white px-2.5 py-2 text-right text-sm tabular-nums text-slate-900 outline-none transition focus:border-slate-400 focus:ring-2 focus:ring-slate-300"
                        type="number"
                        step={control.step}
                        value={Number(currentValue)}
                        aria-label={`${control.name} 数值`}
                        onChange={(event) => {
                          const parsed = Number(event.target.value);
                          if (Number.isFinite(parsed)) onChange(control.name, parsed);
                        }}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums text-slate-400">
                      <span className="min-w-0">最小 {control.min ?? "-"}</span>
                      <span className="min-w-0 text-center">脚本值 {String(control.value)}</span>
                      <span className="shrink-0">最大 {control.max ?? "-"}</span>
                    </div>
                  </div>
                ) : control.type === "boolean" ? (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(currentValue)}
                    onClick={() => onChange(control.name, !Boolean(currentValue))}
                    className={cn(
                      "inline-flex min-h-10 items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-medium transition",
                      Boolean(currentValue)
                        ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                        : "border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300",
                    )}
                  >
                    <span className={cn(
                      "inline-flex h-4 w-7 items-center rounded-full p-0.5 transition",
                      Boolean(currentValue) ? "justify-end bg-emerald-600" : "justify-start bg-slate-300",
                    )} aria-hidden="true">
                      <span className="h-3 w-3 rounded-full bg-white" />
                    </span>
                    <span>{Boolean(currentValue) ? "已启用 (true)" : "已关闭 (false)"}</span>
                  </button>
                ) : (
                  <input
                    className="w-full rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition focus:border-slate-400 focus:ring-2 focus:ring-slate-300"
                    value={String(currentValue)}
                    aria-label={`${control.name} 文本`}
                    onChange={(event) => onChange(control.name, event.target.value)}
                  />
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <StudioEmptyState
          className="px-4 py-6 text-sm text-slate-500"
          message="脚本中还没有可调节的简单参数（例如 r = 2 或 show = true）。"
        />
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" onClick={onResetValues} disabled={!hasOverrides} className={cn(studioGhostButtonClassName, "disabled:cursor-not-allowed disabled:opacity-50")}>
          <FaRedo className="shrink-0" aria-hidden="true" /> 还原脚本值
        </button>
        <button type="button" onClick={() => onApply(false)} disabled={!controls.length} className={cn(studioGhostButtonClassName, "disabled:cursor-not-allowed disabled:opacity-50")}>
          应用参数
        </button>
        <button type="button" onClick={() => onApply(true)} disabled={!controls.length || running} className={studioPrimaryButtonClassName}>
          <FaPlay className="shrink-0" aria-hidden="true" /> 应用并运行
        </button>
      </div>
    </section>
  );
}

export type GeoGebraStructurePanelProps = {
  report: GeoGebraVariableReport;
  onRevealLine?: (lineNumber: number) => void;
};

export function GeoGebraStructurePanel({ report, onRevealLine }: GeoGebraStructurePanelProps) {
  return (
    <section className={studioPanelClassName}>
      <div className="mb-3">
        <p className={studioEyebrowClassName}>Script Structure</p>
        <h2 className="mt-1 text-lg font-semibold text-slate-900">脚本结构</h2>
        <p className="mt-1 text-sm text-slate-500">确认变量是否已定义、在哪里被用到；点击条目可定位到对应代码行。</p>
      </div>

      <div className="flex flex-wrap gap-2 text-xs">
        <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 tabular-nums text-slate-700">定义 {report.stats.definitions}</span>
        <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 tabular-nums text-slate-700">引用 {report.stats.references}</span>
        <span className={cn(
          "rounded-full border px-3 py-1 tabular-nums",
          report.stats.unused > 0 ? "border-slate-300 bg-slate-100 text-slate-700" : "border-slate-200 bg-slate-50 text-slate-500",
        )}>未使用 {report.stats.unused}</span>
        <span className={cn(
          "rounded-full border px-3 py-1 tabular-nums",
          report.stats.undefined > 0 ? "border-rose-200 bg-rose-50 text-rose-700" : "border-slate-200 bg-slate-50 text-slate-500",
        )}>未定义 {report.stats.undefined}</span>
        <span className={cn(
          "rounded-full border px-3 py-1 tabular-nums",
          report.stats.duplicates > 0 ? "border-amber-200 bg-amber-50 text-amber-700" : "border-slate-200 bg-slate-50 text-slate-500",
        )}>重复 {report.stats.duplicates}</span>
      </div>

      {report.undefinedNames.length > 0 && (
        <p className="mt-3 rounded-2xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          这些名字在脚本里没有定义：{report.undefinedNames.slice(0, 8).join("、")}。请检查拼写或补上定义行。
        </p>
      )}
      {report.duplicateNames.length > 0 && (
        <p className="mt-3 rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
          这些名字定义了多次，后一次会覆盖前一次：{report.duplicateNames.slice(0, 8).join("、")}。
        </p>
      )}
      {report.unusedNames.length > 0 && (
        <p className="mt-3 rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          这些定义暂时没有被引用：{report.unusedNames.slice(0, 8).join("、")}。
        </p>
      )}

      {report.definitions.length ? (
        <ul className="mt-3 max-h-72 space-y-2 overflow-y-auto pr-1">
          {report.definitions.map((item) => {
            const isUnused = report.unusedNames.includes(item.name);
            const isDuplicate = report.duplicateNames.includes(item.name);
            return (
              <li key={`${item.name}-${item.lineNumber}`}>
                <button
                  type="button"
                  onClick={() => onRevealLine?.(item.lineNumber)}
                  disabled={!onRevealLine}
                  className={cn(
                    "w-full rounded-2xl border px-3 py-2.5 text-left transition",
                    onRevealLine && "cursor-pointer hover:border-sky-300 hover:bg-sky-50/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300",
                    isDuplicate
                      ? "border-amber-200 bg-amber-50/40"
                      : isUnused
                        ? "border-slate-200 bg-slate-50/70"
                        : "border-slate-200 bg-white/80",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono text-sm font-semibold text-slate-800">{item.name}</span>
                      <span className="ml-2 text-xs tabular-nums text-slate-400">
                        第 {item.lineNumber} 行 · {item.kind === "function" ? "函数" : "值"}
                      </span>
                    </div>
                    {onRevealLine && <span className="shrink-0 text-[11px] font-medium text-sky-700">定位</span>}
                  </div>
                  <span className="mt-1 block text-xs text-slate-500">
                    {item.usedAtLines.length ? `在第 ${item.usedAtLines.slice(0, 6).join("、")} 行被使用` : "暂时没有被引用"}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <StudioEmptyState
          className="mt-3 px-4 py-6 text-sm text-slate-500"
          message="脚本里还没有可分析的变量。"
        />
      )}
    </section>
  );
}

export type GeoGebraStylePanelProps = {
  color: string;
  lineThickness: number;
  pointSize: number;
  labelsVisible: boolean;
  gridVisible: boolean;
  axesVisible: boolean;
  styleScope: "all" | "selected";
  canvasObjects: string[];
  selectedStyleNames: string[];
  onColorChange: (color: string) => void;
  onLineThicknessChange: (value: number) => void;
  onPointSizeChange: (value: number) => void;
  onLabelsVisibleChange: (visible: boolean) => void;
  onGridVisibleChange: (visible: boolean) => void;
  onAxesVisibleChange: (visible: boolean) => void;
  onScopeChange: (scope: "all" | "selected") => void;
  onToggleObject: (name: string) => void;
  onApply: () => void;
};

export function GeoGebraStylePanel({
  color,
  lineThickness,
  pointSize,
  labelsVisible,
  gridVisible,
  axesVisible,
  styleScope,
  canvasObjects,
  selectedStyleNames,
  onColorChange,
  onLineThicknessChange,
  onPointSizeChange,
  onLabelsVisibleChange,
  onGridVisibleChange,
  onAxesVisibleChange,
  onScopeChange,
  onToggleObject,
  onApply,
}: GeoGebraStylePanelProps) {
  const normalizedColor = color.toLowerCase();

  return (
    <section className={studioPanelClassName}>
      <div className="mb-3">
        <p className={studioEyebrowClassName}>Canvas Style</p>
        <h2 className="mt-1 text-lg font-semibold text-slate-900">画布样式</h2>
        <p className="mt-1 text-sm text-slate-500">挑选推荐配色或自定义颜色，并调整线条粗细、点大小与辅助显示。</p>
      </div>

      <div className="space-y-4">
        <div className="rounded-2xl border border-slate-200 bg-white/80 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 text-xs font-semibold text-slate-600">对象颜色</span>
            <span className="shrink-0 font-mono text-xs tabular-nums text-slate-500">{normalizedColor}</span>
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            {STYLE_COLOR_SWATCHES.map((swatch) => {
              const active = normalizedColor === swatch.hex;
              return (
                <button
                  key={swatch.hex}
                  type="button"
                  onClick={() => onColorChange(swatch.hex)}
                  aria-label={`选择颜色 ${swatch.label}`}
                  aria-pressed={active}
                  title={`${swatch.label} (${swatch.hex})`}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs font-medium transition",
                    active
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:border-slate-300",
                  )}
                >
                  <span
                    className="h-3.5 w-3.5 shrink-0 rounded-full border border-slate-900/15"
                    style={{ backgroundColor: swatch.hex }}
                    aria-hidden="true"
                  />
                  <span>{swatch.label}</span>
                  {active && <FaCheck className="shrink-0 text-[10px]" aria-hidden="true" />}
                </button>
              );
            })}
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-600 hover:border-slate-300">
              <span>自定义</span>
              <input
                type="color"
                value={color}
                onChange={(event) => onColorChange(event.target.value)}
                aria-label="自定义对象颜色"
                className="h-6 w-6 cursor-pointer rounded-full border-0 bg-transparent p-0"
              />
            </label>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-white/80 p-3">
            <div className="mb-2 flex items-center justify-between gap-2 text-xs font-semibold text-slate-600">
              <span className="min-w-0">线宽（1–13）</span>
              <span className="shrink-0 tabular-nums text-slate-800">{lineThickness}</span>
            </div>
            <div className="flex items-center gap-2.5">
              <input
                type="range"
                min={1}
                max={13}
                value={lineThickness}
                aria-label="线宽滑块"
                onChange={(event) => onLineThicknessChange(Math.max(1, Math.min(13, Number(event.target.value) || 1)))}
                className="min-w-0 flex-1 accent-slate-900"
              />
              <input
                type="number"
                min={1}
                max={13}
                value={lineThickness}
                aria-label="线宽数值"
                onChange={(event) => onLineThicknessChange(Math.max(1, Math.min(13, Number(event.target.value) || 1)))}
                className="w-16 shrink-0 rounded-2xl border border-slate-200 bg-white px-2 py-1.5 text-center text-sm tabular-nums text-slate-900"
              />
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white/80 p-3">
            <div className="mb-2 flex items-center justify-between gap-2 text-xs font-semibold text-slate-600">
              <span className="min-w-0">点大小（1–12）</span>
              <span className="shrink-0 tabular-nums text-slate-800">{pointSize}</span>
            </div>
            <div className="flex items-center gap-2.5">
              <input
                type="range"
                min={1}
                max={12}
                value={pointSize}
                aria-label="点大小滑块"
                onChange={(event) => onPointSizeChange(Math.max(1, Math.min(12, Number(event.target.value) || 1)))}
                className="min-w-0 flex-1 accent-slate-900"
              />
              <input
                type="number"
                min={1}
                max={12}
                value={pointSize}
                aria-label="点大小数值"
                onChange={(event) => onPointSizeChange(Math.max(1, Math.min(12, Number(event.target.value) || 1)))}
                className="w-16 shrink-0 rounded-2xl border border-slate-200 bg-white px-2 py-1.5 text-center text-sm tabular-nums text-slate-900"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {[
            { label: "显示标签", checked: labelsVisible, onToggle: onLabelsVisibleChange },
            { label: "显示网格", checked: gridVisible, onToggle: onGridVisibleChange },
            { label: "显示坐标轴", checked: axesVisible, onToggle: onAxesVisibleChange },
          ].map((item) => (
            <button
              key={item.label}
              type="button"
              role="switch"
              aria-checked={item.checked}
              onClick={() => item.onToggle(!item.checked)}
              className={studioPillClassName(item.checked)}
            >
              {item.checked ? "● " : "○ "}{item.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onScopeChange("all")}
            className={cn(studioGhostButtonClassName, styleScope === "all" && "border-slate-900 bg-slate-900 text-white hover:bg-slate-800 hover:text-white")}
          >
            全部对象 ({canvasObjects.length})
          </button>
          <button
            type="button"
            onClick={() => onScopeChange("selected")}
            className={cn(studioGhostButtonClassName, styleScope === "selected" && "border-slate-900 bg-slate-900 text-white hover:bg-slate-800 hover:text-white")}
          >
            选择对象 ({selectedStyleNames.length})
          </button>
        </div>

        {styleScope === "selected" && (
          <div className="flex flex-wrap gap-2 rounded-2xl border border-slate-200 bg-slate-50/70 p-3">
            {canvasObjects.length ? (
              canvasObjects.map((name) => {
                const selected = selectedStyleNames.includes(name);
                return (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => onToggleObject(name)}
                    className={cn(
                      "inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition",
                      selected
                        ? "border-sky-300 bg-sky-50 text-sky-800"
                        : "border-slate-200 bg-white text-slate-700 hover:border-slate-300",
                    )}
                  >
                    {selected && <FaCheck className="shrink-0 text-[10px]" aria-hidden="true" />}
                    <span className="font-mono">{name}</span>
                  </button>
                );
              })
            ) : (
              <p className="text-xs text-slate-500">运行脚本后可以在这里选择要调整的对象。</p>
            )}
          </div>
        )}

        <button type="button" onClick={onApply} className={studioPrimaryButtonClassName}>
          应用样式
        </button>
      </div>
    </section>
  );
}

export type GeoGebraShortcutsPanelProps = {
  onExportPng: () => void;
  onExportSvg: () => void;
  onExportGgb: () => void;
  onExportScript: () => void;
  onCopyScript: () => void;
  onFormatScript: () => void;
};

export function GeoGebraShortcutsPanel({
  onExportPng,
  onExportSvg,
  onExportGgb,
  onExportScript,
  onCopyScript,
  onFormatScript,
}: GeoGebraShortcutsPanelProps) {
  const actions = [
    { label: "下载 PNG 图片", icon: FaDownload, onClick: onExportPng },
    { label: "下载 SVG 矢量图", icon: FaDownload, onClick: onExportSvg },
    { label: "下载 GGB 文件", icon: FaDownload, onClick: onExportGgb },
    { label: "导出脚本文本", icon: FaCode, onClick: onExportScript },
    { label: "复制脚本内容", icon: FaCopy, onClick: onCopyScript },
    { label: "格式化脚本", icon: FaAlignLeft, onClick: onFormatScript },
  ];

  return (
    <section className={studioPanelClassName}>
      <div className="mb-3">
        <p className={studioEyebrowClassName}>Shortcuts</p>
        <h2 className="mt-1 text-lg font-semibold text-slate-900">快捷操作</h2>
        <p className="mt-1 text-sm text-slate-500">常用导出与脚本整理操作，也可使用 Ctrl/Cmd+S 快速保存快照。</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {actions.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.label}
              type="button"
              onClick={item.onClick}
              className={cn(studioGhostButtonClassName, "min-h-11 justify-start px-3.5 text-xs tracking-[0.08em]")}
            >
              <Icon className="shrink-0" aria-hidden="true" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

export type GeoGebraLessonPanelProps = {
  lectureCommands: string[];
  lectureStep: number;
  lecturePlaying: boolean;
  playbackSpeed: GeoGebraPlaybackSpeed;
  onSpeedChange: (speed: GeoGebraPlaybackSpeed) => void;
  onPrepare: () => void;
  onJumpStep: (step: number) => void;
  onTogglePlay: () => void;
};

export function GeoGebraLessonPanel({
  lectureCommands,
  lectureStep,
  lecturePlaying,
  playbackSpeed,
  onSpeedChange,
  onPrepare,
  onJumpStep,
  onTogglePlay,
}: GeoGebraLessonPanelProps) {
  const total = lectureCommands.length;
  const percent = total ? Math.round((lectureStep / total) * 100) : 0;

  return (
    <section className={studioPanelClassName}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className={studioEyebrowClassName}>Lesson Mode</p>
          <h2 className="mt-1 text-lg font-semibold text-slate-900">课堂讲解</h2>
          <p className="mt-1 text-sm text-slate-500">逐步展示脚本如何组成图形，点击任意步骤即可直达对应画面。</p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-1.5 text-xs">
          <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 tabular-nums text-slate-700">
            步骤 {lectureStep}/{total}
          </span>
          <span className={cn(
            "rounded-full border px-3 py-1",
            lecturePlaying ? "border-sky-200 bg-sky-50 text-sky-700" : "border-slate-200 bg-slate-50 text-slate-600",
          )}>
            {lecturePlaying ? "自动播放中" : "等待讲解"}
          </span>
        </div>
      </div>

      <div className="mb-3 space-y-1.5">
        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
          <span className="min-w-0">播放进度</span>
          <span className="shrink-0 tabular-nums">{percent}%</span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
          <div
            className="h-full rounded-full bg-sky-600 transition-all duration-200"
            style={{ width: `${percent}%` }}
          />
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-slate-500">倍速</span>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="讲解播放倍速">
          {PLAYBACK_SPEEDS.map((speed) => (
            <button
              key={speed}
              type="button"
              aria-pressed={playbackSpeed === speed}
              onClick={() => onSpeedChange(speed)}
              className={cn(
                "rounded-full border px-2.5 py-1 text-xs font-semibold tabular-nums transition",
                playbackSpeed === speed
                  ? "border-slate-900 bg-slate-900 text-white"
                  : "border-slate-200 bg-white text-slate-600 hover:border-slate-300",
              )}
            >
              {speed}x
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={onPrepare} className={studioGhostButtonClassName}>
          <FaListUl className="shrink-0" aria-hidden="true" /> 准备讲解
        </button>
        <button
          type="button"
          onClick={() => onJumpStep(Math.max(0, lectureStep - 1))}
          disabled={!total || lecturePlaying || lectureStep <= 0}
          className={cn(studioGhostButtonClassName, "disabled:cursor-not-allowed disabled:opacity-50")}
        >
          <FaChevronLeft className="shrink-0" aria-hidden="true" /> 上一步
        </button>
        <button
          type="button"
          onClick={() => onJumpStep(Math.min(total, lectureStep + 1))}
          disabled={!total || lecturePlaying || lectureStep >= total}
          className={cn(studioGhostButtonClassName, "disabled:cursor-not-allowed disabled:opacity-50")}
        >
          下一步 <FaChevronRight className="shrink-0" aria-hidden="true" />
        </button>
        <button type="button" onClick={onTogglePlay} className={studioPrimaryButtonClassName}>
          {lecturePlaying ? (
            <>
              <FaPause className="shrink-0" aria-hidden="true" /> 停止
            </>
          ) : (
            <>
              <FaPlay className="shrink-0" aria-hidden="true" /> 自动播放
            </>
          )}
        </button>
      </div>

      <div className="mt-4">
        <p className="mb-2 text-xs font-semibold text-slate-500">步骤时间轴</p>
        {total > 0 ? (
          <ol className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
            {lectureCommands.map((command, index) => {
              const stepNumber = index + 1;
              const isCurrent = lectureStep === stepNumber;
              const isDone = lectureStep > stepNumber;
              return (
                <li key={`${stepNumber}-${command}`}>
                  <button
                    type="button"
                    disabled={lecturePlaying}
                    onClick={() => onJumpStep(stepNumber)}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-2xl border px-3 py-2 text-left text-xs transition",
                      !lecturePlaying && "cursor-pointer hover:border-sky-300",
                      isCurrent
                        ? "border-sky-400 bg-sky-50 text-sky-900"
                        : isDone
                          ? "border-emerald-200 bg-emerald-50/60 text-slate-700"
                          : "border-slate-200 bg-white/80 text-slate-600",
                    )}
                  >
                    <span className={cn(
                      "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums",
                      isCurrent
                        ? "bg-sky-600 text-white"
                        : isDone
                          ? "bg-emerald-600 text-white"
                          : "bg-slate-100 text-slate-600",
                    )}>
                      {stepNumber}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-mono">{command}</span>
                    {isCurrent && <span className="shrink-0 text-[10px] font-semibold text-sky-700">当前</span>}
                  </button>
                </li>
              );
            })}
          </ol>
        ) : (
          <StudioEmptyState
            className="px-4 py-6 text-sm text-slate-500"
            message="点击「准备讲解」或「自动播放」，即可生成可跳转的步骤时间轴。"
          />
        )}
      </div>
    </section>
  );
}

export type GeoGebraActivityPanelProps = {
  runReport: GeoGebraActivityRunSummary | null;
  logs: GeoGebraActivityLogEntry[];
  onRevealLine?: (lineNumber: number) => void;
  onClearLogs: () => void;
};

export function GeoGebraActivityPanel({
  runReport,
  logs,
  onRevealLine,
  onClearLogs,
}: GeoGebraActivityPanelProps) {
  return (
    <section className={studioPanelClassName}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className={studioEyebrowClassName}>Run History</p>
          <h2 className="mt-1 text-lg font-semibold text-slate-900">最近活动</h2>
          <p className="mt-1 text-sm text-slate-500">点击运行步骤可在编辑器中定位到对应代码行。</p>
        </div>
        <button
          type="button"
          onClick={onClearLogs}
          disabled={!logs.length}
          className={cn(studioGhostButtonClassName, "shrink-0 disabled:cursor-not-allowed disabled:opacity-50")}
        >
          <FaTrash className="shrink-0" aria-hidden="true" /> 清空记录
        </button>
      </div>

      {runReport && runReport.steps.length > 0 && (
        <ul className="mb-3 max-h-56 space-y-1.5 overflow-y-auto pr-1">
          {runReport.steps.slice(0, 60).map((step) => (
            <li key={`${step.lineNumber}-${step.command}`}>
              <button
                type="button"
                disabled={!onRevealLine}
                onClick={() => onRevealLine?.(step.lineNumber)}
                className={cn(
                  "flex w-full items-start justify-between gap-2 rounded-2xl border px-3 py-2 text-left text-xs transition",
                  onRevealLine && "cursor-pointer hover:border-sky-300",
                  step.status === "ok"
                    ? "border-slate-200 bg-white/80 text-slate-700"
                    : "border-rose-200 bg-rose-50 text-rose-700",
                )}
              >
                <div className="min-w-0 flex-1">
                  <span className="font-semibold tabular-nums">第 {step.lineNumber} 行</span>
                  <span className="ml-2 break-all font-mono text-[11px]">{step.command}</span>
                  {step.message && <span className="mt-1 block text-[11px] opacity-90">{step.message}</span>}
                </div>
                <span className="shrink-0 tabular-nums opacity-70">{step.durationMs} ms</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {logs.length ? (
        <ul className="max-h-64 space-y-2 overflow-y-auto pr-1">
          {logs.slice(0, 20).map((entry) => (
            <li
              key={entry.id}
              className={cn(
                "flex items-baseline justify-between gap-2 rounded-2xl border px-3 py-2 text-sm",
                entry.tone === "error"
                  ? "border-rose-200 bg-rose-50 text-rose-700"
                  : entry.tone === "success"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                    : entry.tone === "warning"
                      ? "border-amber-200 bg-amber-50 text-amber-700"
                      : "border-slate-200 bg-white/80 text-slate-600",
              )}
            >
              <span className="min-w-0 flex-1">{entry.message}</span>
              <time className="shrink-0 text-xs tabular-nums opacity-70">
                {new Date(entry.at).toLocaleTimeString("zh-CN")}
              </time>
            </li>
          ))}
        </ul>
      ) : (
        <StudioEmptyState
          className="px-4 py-6 text-sm text-slate-500"
          message="运行后会显示最近结果。"
        />
      )}
    </section>
  );
}

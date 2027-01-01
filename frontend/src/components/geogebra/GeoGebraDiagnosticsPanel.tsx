import { useState } from "react";
import { FaCheckCircle, FaChevronDown, FaExclamationTriangle, FaMagic, FaWrench } from "react-icons/fa";
import { cn } from "../../utils/cn";
import { studioGhostButtonClassName } from "../studioTheme";
import type { GeoGebraMode } from "./script";
import type { GeoGebraUsageDiagnostic } from "./diagnostics";

type Props = {
  diagnostics: GeoGebraUsageDiagnostic[];
  onRevealLine: (lineNumber: number) => void;
  onApplyFix: (diagnostic: GeoGebraUsageDiagnostic) => void;
  onApplyAllFixes: () => void;
  onSwitchMode: (mode: GeoGebraMode) => void;
};

export default function GeoGebraDiagnosticsPanel({
  diagnostics,
  onRevealLine,
  onApplyFix,
  onApplyAllFixes,
  onSwitchMode,
}: Props) {
  const [expanded, setExpanded] = useState(true);

  if (diagnostics.length === 0) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="mt-3 flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2 text-xs font-medium text-emerald-800"
      >
        <FaCheckCircle className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
        <span className="min-w-0 truncate">脚本体检通过 · 未发现 GeoGebra 用法错误</span>
      </div>
    );
  }

  const errorCount = diagnostics.filter((item) => item.severity === "error").length;
  const warningCount = diagnostics.length - errorCount;
  const fixableCount = diagnostics.filter((item) => typeof item.afterLine === "string").length;

  return (
    <section
      aria-label="GeoGebra 用法检查与修正建议"
      className="mt-3 overflow-hidden rounded-2xl border border-slate-200 bg-slate-50/70"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-left"
        >
          <FaExclamationTriangle
            className={cn("h-3.5 w-3.5 shrink-0", errorCount > 0 ? "text-rose-600" : "text-amber-600")}
            aria-hidden="true"
          />
          <span className="text-xs font-semibold text-slate-900">用法检查与修正建议</span>
          {errorCount > 0 && (
            <span className="inline-flex shrink-0 items-center rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-rose-700">
              {errorCount} 错误
            </span>
          )}
          {warningCount > 0 && (
            <span className="inline-flex shrink-0 items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-amber-800">
              {warningCount} 建议
            </span>
          )}
          <FaChevronDown
            className={cn("h-3 w-3 shrink-0 text-slate-400 transition-transform", expanded && "rotate-180")}
            aria-hidden="true"
          />
        </button>

        {fixableCount > 0 && (
          <button
            type="button"
            onClick={onApplyAllFixes}
            className="inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-full bg-slate-900 px-3 py-1 text-xs font-semibold text-white transition hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300"
          >
            <FaMagic className="h-3 w-3 shrink-0" aria-hidden="true" />
            一键改正全部 ({fixableCount})
          </button>
        )}
      </div>

      {expanded && (
        <ul className="max-h-80 space-y-2 overflow-y-auto border-t border-slate-200/80 p-3">
          {diagnostics.map((diag) => {
            const isError = diag.severity === "error";
            return (
              <li
                key={diag.id}
                className={cn(
                  "rounded-2xl border border-l-4 bg-white p-3",
                  isError ? "border-slate-200 border-l-rose-500" : "border-slate-200 border-l-amber-400",
                )}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                    <span
                      className={cn(
                        "inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                        isError
                          ? "border-rose-200 bg-rose-50 text-rose-700"
                          : "border-amber-200 bg-amber-50 text-amber-800",
                      )}
                    >
                      {isError ? "用法错误" : "建议优化"}
                    </span>
                    <button
                      type="button"
                      onClick={() => onRevealLine(diag.lineNumber)}
                      className="inline-flex shrink-0 items-center rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-slate-700 transition hover:border-slate-400 hover:text-slate-900"
                      title="跳转到编辑器对应行"
                    >
                      第 {diag.lineNumber} 行
                    </button>
                    <strong className="min-w-0 break-words text-xs font-semibold text-slate-900">
                      {diag.title}
                    </strong>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {typeof diag.afterLine === "string" && (
                      <button
                        type="button"
                        onClick={() => onApplyFix(diag)}
                        className="inline-flex min-h-7 shrink-0 items-center gap-1 rounded-full bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-slate-800"
                      >
                        <FaWrench className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                        {diag.fixLabel || "一键改正"}
                      </button>
                    )}
                    {diag.recommendedMode && (
                      <button
                        type="button"
                        onClick={() => onSwitchMode(diag.recommendedMode!)}
                        className={cn(studioGhostButtonClassName, "min-h-7 px-2.5 py-1 text-[11px] tracking-[0.06em]")}
                      >
                        {diag.fixLabel || "切换画布模式"}
                      </button>
                    )}
                  </div>
                </div>

                <p className="mt-1.5 break-words text-xs leading-5 text-slate-600">{diag.message}</p>
                <p className="mt-0.5 break-words text-[11px] leading-5 text-slate-500">建议：{diag.suggestion}</p>

                {typeof diag.beforeLine === "string" && typeof diag.afterLine === "string" && (
                  <div className="mt-2 overflow-hidden rounded-2xl border border-slate-200 font-mono text-[11px] leading-5">
                    <div className="flex items-start gap-2 bg-rose-50/80 px-2.5 py-1 text-rose-800">
                      <span className="shrink-0 select-none font-semibold" aria-hidden="true">-</span>
                      <code className="min-w-0 flex-1 whitespace-pre-wrap break-all">{diag.beforeLine}</code>
                    </div>
                    <div className="flex items-start gap-2 bg-emerald-50/80 px-2.5 py-1 text-emerald-800">
                      <span className="shrink-0 select-none font-semibold" aria-hidden="true">+</span>
                      <code className="min-w-0 flex-1 whitespace-pre-wrap break-all">{diag.afterLine}</code>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

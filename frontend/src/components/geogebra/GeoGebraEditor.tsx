import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { cn } from "../../utils/cn";
import { studioEyebrowClassName, studioSurfaceClassName } from "../studioTheme";
import { extractTopLevelAssignment, type GeoGebraMode } from "./script";

// monaco-editor 0.57 的 exports 只有 "."、"./*" 与 "./*.js"，且 "./*" 指向 "./esm/vs/*.js"：
// 所以裸 "esm/vs/..." 前缀会被再拼一次（TS2307 / vite 解析失败），必须写 "./editor/*"。
// editor.api 是不含语言贡献的轻量入口，CSS 由 ESM 模块自己 import（min/** 已不在 exports 内）。
//
// 性能（FD-071）：编辑器与 worker 都改成动态 import —— monaco 是重依赖，不能让脚本编辑器的代码
// 进 GeoGebra 页面首屏的静态闭包；只有真的需要脚本编辑器时才下载。
import type * as MonacoTypes from "monaco-editor/editor/editor.api.js";

type MonacoModule = typeof import("monaco-editor/editor/editor.api.js");

let monacoPromise: Promise<MonacoModule> | null = null;

function loadMonaco(): Promise<MonacoModule> {
  if (!monacoPromise) {
    monacoPromise = Promise.all([
      import("monaco-editor/editor/editor.api.js"),
      import("monaco-editor/editor/editor.worker?worker"),
    ])
      .then(([monaco, worker]) => {
        const environment = window as MonacoWindow;
        environment.MonacoEnvironment ??= { getWorker: () => new worker.default() };
        return monaco;
      })
      .catch((error: unknown) => {
        monacoPromise = null;
        throw error;
      });
  }
  return monacoPromise;
}

export type GeoGebraEditorIssue = {
  lineNumber: number;
  message: string;
  severity: "error" | "warning";
};

export type GeoGebraEditorHandle = {
  insertText: (snippet: string) => void;
  revealLine: (lineNumber: number) => void;
  focus: () => void;
};

type Props = {
  value: string;
  onChange: (value: string) => void;
  onRun: () => void;
  readOnly?: boolean;
  issues?: GeoGebraEditorIssue[];
  onFormat?: () => void;
  canvasMode?: GeoGebraMode;
};

type MonacoWindow = Window & {
  MonacoEnvironment?: { getWorker: (_workerId: string, _label: string) => Worker };
};

type CommandMeta = {
  label: string;
  snippet: string;
  detail: string;
  documentation: string;
};

const GEOGEBRA_COMMANDS: CommandMeta[] = [
  { label: "Point", snippet: "Point(${1:0}, ${2:0})", detail: "创建点", documentation: "在指定坐标或对象上创建点。" },
  { label: "Segment", snippet: "Segment(${1:A}, ${2:B})", detail: "创建线段", documentation: "连接两个点生成线段。" },
  { label: "Line", snippet: "Line(${1:A}, ${2:B})", detail: "创建直线", documentation: "过两点或过一点沿指定方向构造直线。" },
  { label: "Ray", snippet: "Ray(${1:A}, ${2:B})", detail: "创建射线", documentation: "以第一点为端点、过第二点构造射线。" },
  { label: "Vector", snippet: "Vector(${1:A}, ${2:B})", detail: "创建向量", documentation: "构造从起点到终点的向量。" },
  { label: "Polygon", snippet: "Polygon(${1:A}, ${2:B}, ${3:C})", detail: "创建多边形", documentation: "按给定顶点顺序构造封闭多边形。" },
  { label: "RegularPolygon", snippet: "RegularPolygon(${1:A}, ${2:B}, ${3:5})", detail: "创建正多边形", documentation: "以两点为一边构造指定边数的正多边形。" },
  { label: "Circle", snippet: "Circle(${1:O}, ${2:2})", detail: "创建圆", documentation: "按圆心与半径（或圆上点）构造圆。" },
  { label: "Arc", snippet: "Arc(${1:c}, ${2:A}, ${3:B})", detail: "创建弧", documentation: "在圆锥曲线上截取两点之间的弧。" },
  { label: "Sector", snippet: "Sector(${1:c}, ${2:A}, ${3:B})", detail: "创建扇形", documentation: "在圆或椭圆上构造两点对应的扇形。" },
  { label: "Ellipse", snippet: "Ellipse(${1:F1}, ${2:F2}, ${3:A})", detail: "创建椭圆", documentation: "由两个焦点与椭圆上一点（或半长轴）构造椭圆。" },
  { label: "Parabola", snippet: "Parabola(${1:F}, ${2:d})", detail: "创建抛物线", documentation: "由焦点与准线构造抛物线。" },
  { label: "Hyperbola", snippet: "Hyperbola(${1:F1}, ${2:F2}, ${3:A})", detail: "创建双曲线", documentation: "由两个焦点与曲线上一点（或半实轴）构造双曲线。" },
  { label: "Midpoint", snippet: "Midpoint(${1:A}, ${2:B})", detail: "求中点", documentation: "计算两点或线段的中点。" },
  { label: "Intersect", snippet: "Intersect(${1:obj1}, ${2:obj2})", detail: "求交点", documentation: "求两条线、曲线或函数的交点。" },
  { label: "PerpendicularLine", snippet: "PerpendicularLine(${1:A}, ${2:l})", detail: "作垂线", documentation: "过指定点作已知直线或线段的垂线。" },
  { label: "ParallelLine", snippet: "ParallelLine(${1:A}, ${2:l})", detail: "作平行线", documentation: "过指定点作已知直线或线段的平行线。" },
  { label: "PerpendicularBisector", snippet: "PerpendicularBisector(${1:A}, ${2:B})", detail: "作垂直平分线", documentation: "构造两点连线或线段的垂直平分线。" },
  { label: "AngleBisector", snippet: "AngleBisector(${1:A}, ${2:B}, ${3:C})", detail: "作角平分线", documentation: "构造角 ABC 或两条直线的角平分线。" },
  { label: "Angle", snippet: "Angle(${1:A}, ${2:B}, ${3:C})", detail: "测量角度", documentation: "计算并标注三点或两条线之间的夹角。" },
  { label: "Distance", snippet: "Distance(${1:A}, ${2:B})", detail: "计算距离", documentation: "计算两点之间或点到直线/对象的距离。" },
  { label: "Area", snippet: "Area(${1:poly})", detail: "计算面积", documentation: "计算多边形或圆的面积。" },
  { label: "Length", snippet: "Length(${1:obj})", detail: "计算长度", documentation: "计算线段、向量、弧或曲线的长度。" },
  { label: "Perimeter", snippet: "Perimeter(${1:poly})", detail: "计算周长", documentation: "计算多边形或圆的周长。" },
  { label: "Slope", snippet: "Slope(${1:l})", detail: "求斜率", documentation: "计算直线或线段的斜率。" },
  { label: "Translate", snippet: "Translate(${1:obj}, (${2:2}, ${3:1}))", detail: "平移变换", documentation: "按给定向量平移对象。" },
  { label: "Rotate", snippet: "Rotate(${1:obj}, ${2:45°}, ${3:A})", detail: "旋转变换", documentation: "绕指定点将对象旋转给定角度。" },
  { label: "Reflect", snippet: "Reflect(${1:obj}, ${2:l})", detail: "反射变换", documentation: "关于点、直线或圆作对称变换。" },
  { label: "Dilate", snippet: "Dilate(${1:obj}, ${2:2}, ${3:O})", detail: "位似缩放", documentation: "以中心点和比例系数对对象缩放。" },
  { label: "Tangent", snippet: "Tangent(${1:A}, ${2:c})", detail: "作切线", documentation: "过点作曲线或圆的切线（函数图形模式请改用导数斜率直线）。" },
  { label: "Integral", snippet: "Integral(${1:f}, ${2:0}, ${3:2})", detail: "定积分/不定积分", documentation: "计算函数的积分并在区间内着色。" },
  { label: "Derivative", snippet: "Derivative(${1:f})", detail: "求导函数", documentation: "计算函数的导数曲线。" },
  { label: "Extremum", snippet: "Extremum(${1:f})", detail: "求极值点", documentation: "查找函数在定义域内的局部极值点。" },
  { label: "Root", snippet: "Root(${1:f})", detail: "求零点", documentation: "查找函数与横轴的交点（根）。" },
  { label: "Text", snippet: 'Text("${1:说明}", (${2:0}, ${3:0}))', detail: "添加文字标注", documentation: "在画布指定位置放置文本说明。" },
  { label: "Sphere", snippet: "Sphere(${1:O}, ${2:2})", detail: "创建球体", documentation: "在三维视图中按球心与半径创建球体。" },
  { label: "Cube", snippet: "Cube(${1:A}, ${2:B})", detail: "创建正方体", documentation: "在三维视图中以两点为棱长构造正方体。" },
  { label: "Pyramid", snippet: "Pyramid(${1:base}, ${2:D})", detail: "创建棱锥", documentation: "在三维视图中由底面多边形和顶点构造棱锥。" },
  { label: "Prism", snippet: "Prism(${1:base}, ${2:height})", detail: "创建棱柱", documentation: "在三维视图中由底面和高度（或顶面点）构造棱柱。" },
  { label: "Cylinder", snippet: "Cylinder(${1:A}, ${2:B}, ${3:2})", detail: "创建圆柱", documentation: "在三维视图中按底面圆心、顶面圆心与半径构造圆柱。" },
  { label: "Cone", snippet: "Cone(${1:A}, ${2:B}, ${3:2})", detail: "创建圆锥", documentation: "在三维视图中按底面圆心、顶点与半径构造圆锥。" },
  { label: "Plane", snippet: "Plane(${1:A}, ${2:B}, ${3:C})", detail: "创建平面", documentation: "在三维视图中过三点或线与点构造平面。" },
];

const GEOGEBRA_COMMAND_NAMES = new Set(GEOGEBRA_COMMANDS.map((item) => item.label));

const QUICK_COMMAND_GROUPS: Array<{
  id: "basic" | "construct" | "function" | "solid";
  label: string;
  items: Array<{ label: string; snippet: string }>;
}> = [
  {
    id: "basic",
    label: "基础",
    items: [
      { label: "Point", snippet: "P = Point(0, 0)" },
      { label: "Segment", snippet: "s = Segment(A, B)" },
      { label: "Line", snippet: "l = Line(A, B)" },
      { label: "Ray", snippet: "r = Ray(A, B)" },
      { label: "Vector", snippet: "v = Vector(A, B)" },
      { label: "Polygon", snippet: "poly = Polygon(A, B, C)" },
      { label: "Circle", snippet: "c = Circle(O, 2)" },
      { label: "Text", snippet: 'label = Text("标注", (0, 0))' },
    ],
  },
  {
    id: "construct",
    label: "构造",
    items: [
      { label: "Midpoint", snippet: "M = Midpoint(A, B)" },
      { label: "Intersect", snippet: "I = Intersect(l1, l2)" },
      { label: "PerpendicularLine", snippet: "perp = PerpendicularLine(A, l)" },
      { label: "ParallelLine", snippet: "para = ParallelLine(A, l)" },
      { label: "AngleBisector", snippet: "bis = AngleBisector(A, B, C)" },
      { label: "Angle", snippet: "ang = Angle(A, B, C)" },
      { label: "Distance", snippet: "d = Distance(A, B)" },
      { label: "Area", snippet: "area = Area(poly)" },
      { label: "Translate", snippet: "shifted = Translate(poly, (2, 1))" },
      { label: "Rotate", snippet: "rotated = Rotate(poly, 45°, A)" },
    ],
  },
  {
    id: "function",
    label: "函数",
    items: [
      { label: "f(x)", snippet: "f(x) = x^2 - 2" },
      { label: "Derivative", snippet: "df = Derivative(f)" },
      { label: "Integral", snippet: "area = Integral(f, 0, 2)" },
      { label: "Extremum", snippet: "ext = Extremum(f)" },
      { label: "Root", snippet: "r = Root(f)" },
      { label: "Slope", snippet: "m = Slope(l)" },
    ],
  },
  {
    id: "solid",
    label: "三维",
    items: [
      { label: "Cube", snippet: "cube = Cube((0, 0, 0), (4, 0, 0))" },
      { label: "Sphere", snippet: "sphere = Sphere((2, 2, 2), 2)" },
      { label: "Pyramid", snippet: "pyramid = Pyramid(base, D)" },
      { label: "Prism", snippet: "prism = Prism(base, 3)" },
      { label: "Cylinder", snippet: "cyl = Cylinder((0, 0, 0), (0, 0, 4), 1.5)" },
      { label: "Cone", snippet: "cone = Cone((0, 0, 0), (0, 0, 4), 1.5)" },
      { label: "Plane", snippet: "pl = Plane(A, B, C)" },
    ],
  },
];

let configuredMonaco: MonacoModule | null = null;

function modeBadgeLabel(mode: GeoGebraMode): string {
  switch (mode) {
    case "geometry": return "平面几何";
    case "3d": return "立体几何";
    case "graphing": return "函数图形";
    case "classic": return "综合工作台";
  }
}

function collectLocalSymbols(source: string): Array<{ name: string; isFunction: boolean }> {
  const seen = new Set<string>();
  const symbols: Array<{ name: string; isFunction: boolean }> = [];
  for (const rawLine of source.split("\n")) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("//")) continue;
    const commentIndex = trimmed.indexOf("//");
    const cleaned = commentIndex >= 0 ? trimmed.slice(0, commentIndex).trim() : trimmed;
    const assignment = extractTopLevelAssignment(cleaned);
    if (!assignment) continue;
    const match = /^([_\p{L}][_\p{L}\p{N}'’]*)(?:\s*\([^()]*\))?$/u.exec(assignment.left.trim());
    if (!match) continue;
    const name = match[1];
    if (seen.has(name) || GEOGEBRA_COMMAND_NAMES.has(name)) continue;
    seen.add(name);
    symbols.push({ name, isFunction: assignment.left.includes("(") });
  }
  return symbols;
}

function configureGeoGebraLanguage(monaco: MonacoModule): void {
  if (configuredMonaco === monaco) return;
  monaco.languages.register({ id: "geogebra" });
  monaco.languages.setMonarchTokensProvider("geogebra", {
    defaultToken: "",
    tokenizer: {
      root: [
        [/\/\/.*$/, "comment"],
        [/"([^"\\]|\\.)*$/, "string.invalid"],
        [/"/, { token: "string.quote", bracket: "@open", next: "@string" }],
        [/\b\d+(?:\.\d+)?\b/, "number"],
        [/\b(Point|Segment|Line|Ray|Vector|Polygon|RegularPolygon|Circle|Arc|Sector|Ellipse|Parabola|Hyperbola|Midpoint|Intersect|PerpendicularLine|ParallelLine|PerpendicularBisector|AngleBisector|Angle|Distance|Area|Length|Perimeter|Slope|Translate|Rotate|Reflect|Dilate|Tangent|Integral|Derivative|Extremum|Root|Text|Sphere|Cube|Pyramid|Prism|Cylinder|Cone|Plane)\b/, "keyword"],
        [/[\p{L}_][\p{L}\p{N}_'’]*(?=\s*\()/u, "type.identifier"],
        [/[\p{L}_][\p{L}\p{N}_'’]*(?=\s*=)/u, "variable"],
        [/[=+\-*/^]/, "operator"],
        [/[()[\]{}]/, "@brackets"],
      ],
      string: [
        [/[^\\"]+/, "string"],
        [/\\./, "string.escape"],
        [/"/, { token: "string.quote", bracket: "@close", next: "@pop" }],
      ],
    },
  });
  monaco.languages.registerCompletionItemProvider("geogebra", {
    provideCompletionItems(model, position) {
      const word = model.getWordUntilPosition(position);
      const range: MonacoTypes.IRange = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };
      const commandItems: MonacoTypes.languages.CompletionItem[] = GEOGEBRA_COMMANDS.map((cmd) => ({
        label: cmd.label,
        kind: monaco.languages.CompletionItemKind.Function,
        insertText: cmd.snippet,
        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
        detail: cmd.detail,
        documentation: cmd.documentation,
        range,
      }));
      const localItems: MonacoTypes.languages.CompletionItem[] = collectLocalSymbols(model.getValue()).map((symbol) => ({
        label: symbol.name,
        kind: symbol.isFunction
          ? monaco.languages.CompletionItemKind.Function
          : monaco.languages.CompletionItemKind.Variable,
        insertText: symbol.name,
        detail: symbol.isFunction ? "当前脚本函数" : "当前脚本变量",
        range,
      }));
      return { suggestions: [...localItems, ...commandItems] };
    },
  });
  monaco.editor.defineTheme("synapse-geogebra", {
    base: "vs",
    inherit: true,
    rules: [
      { token: "comment", foreground: "64748B" },
      { token: "string", foreground: "047857" },
      { token: "number", foreground: "0369A1" },
      { token: "keyword", foreground: "0F172A", fontStyle: "bold" },
      { token: "variable", foreground: "0F172A" },
      { token: "type.identifier", foreground: "0284C7" },
      { token: "operator", foreground: "334155" },
    ],
    colors: {
      "editor.background": "#F8FAFC",
      "editor.foreground": "#0F172A",
      "editor.lineHighlightBackground": "#F1F5F9",
      "editorLineNumber.foreground": "#94A3B8",
      "editorLineNumber.activeForeground": "#334155",
      "editor.selectionBackground": "#BFDBFE",
      "editorCursor.foreground": "#0F172A",
      "editorIndentGuide.background1": "#E2E8F0",
      "editorIndentGuide.activeBackground1": "#CBD5E1",
      "editorWidget.background": "#FFFFFF",
      "editorWidget.border": "#CBD5E1",
      "editorGutter.background": "#F8FAFC",
    },
  });
  configuredMonaco = monaco;
}

const GeoGebraEditor = forwardRef<GeoGebraEditorHandle, Props>(function GeoGebraEditor(
  { value, onChange, onRun, readOnly = false, issues, onFormat, canvasMode },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<MonacoTypes.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<MonacoModule | null>(null);
  const changeRef = useRef(onChange);
  const runRef = useRef(onRun);
  const readOnlyRef = useRef(readOnly);
  const fontSizeRef = useRef(14);
  const externalUpdateRef = useRef(false);
  const valueRef = useRef(value);
  changeRef.current = onChange;
  runRef.current = onRun;
  readOnlyRef.current = readOnly;
  valueRef.current = value;

  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [fontSize, setFontSize] = useState(14);
  const [quickOpen, setQuickOpen] = useState(true);
  const [activeGroup, setActiveGroup] = useState<"basic" | "construct" | "function" | "solid">("basic");
  fontSizeRef.current = fontSize;

  const insertSnippet = (snippet: string, asNewLineWhenOccupied = false) => {
    if (readOnlyRef.current) return;
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco) {
      const current = valueRef.current;
      const prefix = current && !current.endsWith("\n") ? "\n" : "";
      changeRef.current(`${current}${prefix}${snippet}`);
      return;
    }
    const model = editor.getModel();
    if (!model) return;
    const selection = editor.getSelection();
    const lastLine = model.getLineCount();
    const lastCol = model.getLineMaxColumn(lastLine);
    const range = selection ?? new monaco.Range(lastLine, lastCol, lastLine, lastCol);
    let text = snippet;
    if (asNewLineWhenOccupied) {
      const lineText = model.getLineContent(range.startLineNumber);
      if (lineText.trim().length > 0) {
        const endOfLineCol = model.getLineMaxColumn(range.startLineNumber);
        const lineEndRange = new monaco.Range(
          range.startLineNumber,
          endOfLineCol,
          range.startLineNumber,
          endOfLineCol,
        );
        editor.executeEdits("geogebra-quick-command", [
          { range: lineEndRange, text: `\n${snippet}`, forceMoveMarkers: true },
        ]);
        editor.revealLineInCenter(range.startLineNumber + 1);
        editor.focus();
        return;
      }
      text = snippet;
    }
    editor.executeEdits("geogebra-quick-command", [
      { range, text, forceMoveMarkers: true },
    ]);
    editor.focus();
  };

  useImperativeHandle(ref, () => ({
    insertText(snippet: string) {
      insertSnippet(snippet, false);
    },
    revealLine(lineNumber: number) {
      const editor = editorRef.current;
      if (!editor) return;
      const model = editor.getModel();
      const maxLine = Math.max(1, model?.getLineCount() ?? 1);
      const targetLine = Math.min(Math.max(1, Math.round(lineNumber)), maxLine);
      editor.revealLineInCenter(targetLine);
      editor.setPosition({ lineNumber: targetLine, column: 1 });
      editor.focus();
    },
    focus() {
      editorRef.current?.focus();
    },
  }));

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;

    let cancelled = false;
    let editor: MonacoTypes.editor.IStandaloneCodeEditor | null = null;
    let changeSubscription: { dispose: () => void } | null = null;
    setStatus("loading");
    setLoadError("");

    void loadMonaco()
      .then((monaco) => {
        if (cancelled) return;
        monacoRef.current = monaco;
        configureGeoGebraLanguage(monaco);
        monaco.editor.setTheme("synapse-geogebra");

        editor = monaco.editor.create(host, {
          // 用 ref 里的最新值：动态加载期间内容可能已被用户或自动保存改过。
          value: valueRef.current,
          language: "geogebra",
          theme: "synapse-geogebra",
          readOnly: readOnlyRef.current,
          fontSize: fontSizeRef.current,
          fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
          lineNumbers: "on",
          lineNumbersMinChars: 3,
          minimap: { enabled: false },
          folding: true,
          wordWrap: "on",
          scrollBeyondLastLine: false,
          automaticLayout: true,
          tabSize: 2,
          insertSpaces: true,
          smoothScrolling: true,
          renderLineHighlight: "line",
          bracketPairColorization: { enabled: true },
          padding: { top: 16, bottom: 16 },
          ariaLabel: "GeoGebra 脚本编辑器",
          scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10 },
        });
        editorRef.current = editor;
        changeSubscription = editor.onDidChangeModelContent(() => {
          if (!externalUpdateRef.current && editor) changeRef.current(editor.getValue());
        });
        editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => runRef.current());
        setStatus("ready");
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        console.error("[GeoGebraEditor] 编辑器加载失败:", error);
        setLoadError("编辑器加载失败，请检查网络后重试。");
        setStatus("error");
      });

    return () => {
      cancelled = true;
      changeSubscription?.dispose();
      editor?.dispose();
      editorRef.current = null;
    };
  }, [attempt]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || editor.getValue() === value) return;
    externalUpdateRef.current = true;
    editor.setValue(value);
    externalUpdateRef.current = false;
  }, [value]);

  useEffect(() => {
    editorRef.current?.updateOptions({ readOnly });
  }, [readOnly]);

  useEffect(() => {
    editorRef.current?.updateOptions({ fontSize });
  }, [fontSize]);

  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco || status !== "ready") return;
    const model = editor.getModel();
    if (!model) return;
    const maxLine = Math.max(1, model.getLineCount());
    const markers: MonacoTypes.editor.IMarkerData[] = (issues ?? []).map((issue) => {
      const lineNumber = Math.min(Math.max(1, Math.round(issue.lineNumber)), maxLine);
      const endColumn = Math.max(2, model.getLineMaxColumn(lineNumber));
      return {
        severity: issue.severity === "error" ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning,
        message: issue.message,
        startLineNumber: lineNumber,
        startColumn: 1,
        endLineNumber: lineNumber,
        endColumn,
      };
    });
    monaco.editor.setModelMarkers(model, "geogebra-precheck", markers);
  }, [issues, status, value]);

  const currentGroup = QUICK_COMMAND_GROUPS.find((group) => group.id === activeGroup) ?? QUICK_COMMAND_GROUPS[0];

  return (
    <div className={cn(studioSurfaceClassName, "overflow-hidden bg-slate-50")}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white/80 px-4 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className={studioEyebrowClassName}>GeoGebra Script</span>
          {canvasMode && (
            <span className="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
              {modeBadgeLabel(canvasMode)}
            </span>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <div className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-1 py-0.5">
            <button
              type="button"
              onClick={() => setFontSize((current) => Math.max(12, current - 1))}
              disabled={fontSize <= 12}
              aria-label="减小字号"
              className="rounded-full px-2 py-0.5 text-xs font-semibold text-slate-600 transition hover:bg-white hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40"
            >
              A-
            </button>
            <span className="min-w-[2.2rem] text-center text-[11px] font-semibold tabular-nums text-slate-500">
              {fontSize}px
            </span>
            <button
              type="button"
              onClick={() => setFontSize((current) => Math.min(20, current + 1))}
              disabled={fontSize >= 20}
              aria-label="增大字号"
              className="rounded-full px-2 py-0.5 text-xs font-semibold text-slate-600 transition hover:bg-white hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40"
            >
              A+
            </button>
          </div>
          {!readOnly && onFormat && (
            <button
              type="button"
              onClick={onFormat}
              className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700 transition hover:border-slate-300 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300"
            >
              格式化
            </button>
          )}
          <span className="hidden text-xs text-slate-400 sm:inline">Ctrl/Cmd + Enter 运行</span>
        </div>
      </div>

      {!readOnly && (
        <div className="border-b border-slate-200 bg-slate-50/90 px-3 py-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
              {QUICK_COMMAND_GROUPS.map((group) => {
                const active = group.id === activeGroup;
                return (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => {
                      setActiveGroup(group.id);
                      if (!quickOpen) setQuickOpen(true);
                    }}
                    className={cn(
                      "shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold transition",
                      active && quickOpen
                        ? "bg-slate-900 text-white"
                        : "text-slate-600 hover:bg-white hover:text-slate-900",
                    )}
                  >
                    {group.label}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => setQuickOpen((open) => !open)}
              className="shrink-0 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-500 transition hover:border-slate-300 hover:text-slate-800"
            >
              {quickOpen ? "收起" : "快捷指令"}
            </button>
          </div>
          {quickOpen && (
            <div className="mt-2 flex gap-1.5 overflow-x-auto pb-0.5">
              {currentGroup.items.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  title={`插入：${item.snippet}`}
                  onClick={() => insertSnippet(item.snippet, true)}
                  className="shrink-0 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:border-slate-400 hover:text-slate-900"
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div ref={hostRef} className="relative min-h-[320px] w-full sm:min-h-[440px]">
        {status !== "ready" ? (
          <div
            className="absolute inset-0 grid place-items-center bg-slate-50/80 px-4 text-center text-sm text-slate-500"
            role={status === "error" ? "alert" : "status"}
            aria-live="polite"
          >
            {status === "error" ? (
              <div className="flex max-w-md flex-col items-center gap-3">
                <p className="text-sm text-rose-700">{loadError}</p>
                <button
                  type="button"
                  onClick={() => {
                    setLoadError("");
                    setStatus("loading");
                    setAttempt((current) => current + 1);
                  }}
                  className="rounded-full border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-slate-400 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300"
                >
                  重试
                </button>
              </div>
            ) : "编辑器加载中…"}
          </div>
        ) : null}
      </div>
    </div>
  );
});

export default GeoGebraEditor;

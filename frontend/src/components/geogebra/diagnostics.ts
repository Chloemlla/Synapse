import {
  analyzeGeoGebraVariables,
  extractTopLevelAssignment,
  type GeoGebraMode,
} from "./script";

export type GeoGebraUsageDiagnostic = {
  id: string;
  rule: string;
  lineNumber: number;
  severity: "error" | "warning";
  title: string;
  message: string;
  suggestion: string;
  beforeLine?: string;
  afterLine?: string;
  fixLabel?: string;
  /** 针对画布模式不匹配（如 3D 指令或 graphing 下的 Tangent），提供一键切换模式修复。 */
  recommendedMode?: GeoGebraMode;
};

export type GeoGebraRuntimeFailure = {
  lineNumber: number;
  command: string;
  message?: string;
} | null;

const MODE_LABELS: Record<GeoGebraMode, string> = {
  geometry: "平面几何",
  "3d": "立体几何",
  graphing: "函数图形",
  classic: "综合工作台",
};

// 全角标点与常用数学符号 -> GeoGebra 可解析的 ASCII 符号。
const FULLWIDTH_MAP: Record<string, string> = {
  "（": "(",
  "）": ")",
  "，": ",",
  "；": ";",
  "＝": "=",
  "：": ":",
  "＋": "+",
  "－": "-",
  "×": "*",
  "÷": "/",
  "“": '"',
  "”": '"',
};

const FULLWIDTH_PATTERN = /[（），；＝：＋－×÷“”]/g;

// 常见指令大小写与高频拼写纠错表（小写键 -> 标准 GeoGebra 指令名）。
const CANONICAL_COMMANDS: readonly string[] = [
  "Point",
  "Segment",
  "Line",
  "Ray",
  "Vector",
  "Polygon",
  "RegularPolygon",
  "Circle",
  "Arc",
  "Sector",
  "Ellipse",
  "Parabola",
  "Hyperbola",
  "Midpoint",
  "Intersect",
  "PerpendicularLine",
  "ParallelLine",
  "PerpendicularBisector",
  "AngleBisector",
  "Angle",
  "Distance",
  "Area",
  "Length",
  "Perimeter",
  "Slope",
  "Translate",
  "Rotate",
  "Reflect",
  "Dilate",
  "Tangent",
  "Integral",
  "Derivative",
  "Extremum",
  "Root",
  "Text",
  "Sphere",
  "Cube",
  "Pyramid",
  "Prism",
  "Cylinder",
  "Cone",
  "Plane",
  "Surface",
  "Sequence",
];

const COMMAND_LOWER_MAP = new Map<string, string>(
  CANONICAL_COMMANDS.map((cmd) => [cmd.toLowerCase(), cmd]),
);

const COMMAND_TYPO_MAP: Record<string, string> = {
  cirlce: "Circle",
  circl: "Circle",
  segement: "Segment",
  sgement: "Segment",
  poligon: "Polygon",
  polygn: "Polygon",
  midpont: "Midpoint",
  midpiont: "Midpoint",
  perpendicular: "PerpendicularLine",
  perpline: "PerpendicularLine",
  parallel: "ParallelLine",
  paraline: "ParallelLine",
  intersec: "Intersect",
  intesect: "Intersect",
  tanget: "Tangent",
  tangen: "Tangent",
  translat: "Translate",
  rotat: "Rotate",
  spere: "Sphere",
  pyrmid: "Pyramid",
  cylnder: "Cylinder",
};

const ONLY_3D_COMMANDS = new Set([
  "Sphere",
  "Cube",
  "Pyramid",
  "Prism",
  "Cylinder",
  "Cone",
  "Plane",
  "Surface",
]);

const FUNCTION_ANALYSIS_COMMANDS = new Set([
  "Root",
  "Extremum",
  "Integral",
  "Derivative",
]);

const MIN_ARITY_RULES: Record<string, { min: number; example: string; reason: string }> = {
  Circle: { min: 2, example: "Circle(O, 2) 或 Circle(O, A)", reason: "圆需要至少 2 个参数（圆心与半径，或圆心与圆上一点）。" },
  Segment: { min: 2, example: "Segment(A, B)", reason: "线段需要 2 个端点。" },
  Line: { min: 2, example: "Line(A, B)", reason: "直线需要 2 个点（或一点与方向/平行对象）。" },
  Ray: { min: 2, example: "Ray(A, B)", reason: "射线需要起点和方向点。" },
  Distance: { min: 2, example: "Distance(A, B)", reason: "距离需要 2 个几何对象。" },
  Translate: { min: 2, example: "Translate(poly, (3, 1))", reason: "平移需要目标对象和平移向量。" },
  Rotate: { min: 2, example: "Rotate(poly, 45°, A)", reason: "旋转需要目标对象和旋转角度。" },
};

const IDENTIFIER_SCAN = /[_\p{L}][_\p{L}\p{N}'’]*/gu;
const OPEN_TO_CLOSE: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
const CLOSE_TO_OPEN: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

function splitInlineComment(line: string): { code: string; comment: string } {
  let inString = false;
  let escaped = false;
  for (let i = 0; i < line.length - 1; i += 1) {
    const ch = line[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "/" && line[i + 1] === "/") {
      return { code: line.slice(0, i), comment: line.slice(i) };
    }
  }
  return { code: line, comment: "" };
}

function mapOutsideDoubleQuotes(code: string, mapper: (segment: string) => string): string {
  let out = "";
  let buffer = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < code.length; i += 1) {
    const ch = code[i];
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      if (buffer) {
        out += mapper(buffer);
        buffer = "";
      }
      inString = true;
      out += ch;
      continue;
    }
    buffer += ch;
  }
  if (buffer) out += mapper(buffer);
  return out;
}

function blankDoubleQuotedStrings(code: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < code.length; i += 1) {
    const ch = code[i];
    if (inString) {
      out += " ";
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += " ";
      continue;
    }
    out += ch;
  }
  return out;
}

function splitTopLevelArgs(argText: string): string[] {
  const trimmed = argText.trim();
  if (!trimmed) return [];
  const args: string[] = [];
  let start = 0;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "]" || ch === "}") depth = Math.max(0, depth - 1);
    else if (ch === "," && depth === 0) {
      args.push(trimmed.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = trimmed.slice(start).trim();
  if (tail) args.push(tail);
  return args;
}

function findMatchingCloseParen(text: string, openIndex: number): number {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[] = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i += 1) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function replaceIdentifierOutsideStrings(code: string, fromName: string, toName: string): string {
  const pattern = new RegExp(`(?<![_\\p{L}\\p{N}])${escapeRegExp(fromName)}(?![_\\p{L}\\p{N}'’])`, "gu");
  return mapOutsideDoubleQuotes(code, (segment) => segment.replace(pattern, toName));
}

function rebuildLine(code: string, comment: string): string {
  return `${code}${comment}`;
}

function isSimple3DTuple(rightExpr: string): boolean {
  const trimmed = rightExpr.trim();
  if (!trimmed.startsWith("(") || !trimmed.endsWith(")")) return false;
  if (findMatchingCloseParen(trimmed, 0) !== trimmed.length - 1) return false;
  const parts = splitTopLevelArgs(trimmed.slice(1, -1));
  return parts.length === 3 && parts.every((part) => part.length > 0);
}

/**
 * 分析 GeoGebra 脚本中的高频用法错误、模式不匹配与拼写问题，
 * 并尽可能给出可一键应用的「最优修正行」。
 */
export function analyzeGeoGebraUsage(
  source: string,
  mode: GeoGebraMode,
  runtimeFailedStep?: GeoGebraRuntimeFailure,
): GeoGebraUsageDiagnostic[] {
  const input = typeof source === "string" ? source : "";
  const lines = input.split("\n");
  const diagnostics: GeoGebraUsageDiagnostic[] = [];
  const variableReport = analyzeGeoGebraVariables(input);
  const definedFunctions = new Set(
    variableReport.definitions.filter((item) => item.kind === "function").map((item) => item.name),
  );
  const definedNames = variableReport.definitions.map((item) => item.name);

  lines.forEach((rawLine, index) => {
    const lineNumber = index + 1;
    const { code, comment } = splitInlineComment(rawLine);
    const trimmedCode = code.trim();
    if (!trimmedCode) return;

    // 1. 全角中文标点（仅检查双引号字符串之外）。
    const hasFullwidth = FULLWIDTH_PATTERN.test(blankDoubleQuotedStrings(code));
    FULLWIDTH_PATTERN.lastIndex = 0;
    if (hasFullwidth) {
      const fixedCode = mapOutsideDoubleQuotes(code, (seg) =>
        seg.replace(FULLWIDTH_PATTERN, (ch) => FULLWIDTH_MAP[ch] ?? ch),
      );
      if (fixedCode !== code) {
        diagnostics.push({
          id: `fullwidth-${lineNumber}`,
          rule: "fullwidth-punctuation",
          lineNumber,
          severity: "error",
          title: "检测到全角中文标点",
          message: "GeoGebra 只识别英文半角括号、逗号与运算符，全角符号会导致整行解析失败。",
          suggestion: "已自动将字符串外的全角标点替换为英文半角符号。",
          beforeLine: rawLine,
          afterLine: rebuildLine(fixedCode, comment),
          fixLabel: "一键改正",
        });
      }
    }

    // 2. JS/Python 声明关键字或行尾分号。
    const declMatch = /^(\s*)(?:let|const|var)\s+(.+)$/.exec(code);
    const semiMatch = /^(.+?);(\s*)$/.exec(code);
    if (declMatch || semiMatch) {
      let fixedCode = code;
      if (declMatch) fixedCode = `${declMatch[1]}${declMatch[2]}`;
      fixedCode = fixedCode.replace(/;(\s*)$/, "$1");
      if (fixedCode !== code) {
        diagnostics.push({
          id: `syntax-habit-${lineNumber}`,
          rule: "script-syntax-habit",
          lineNumber,
          severity: "error",
          title: declMatch ? "不应使用 let / const / var 声明" : "行尾多余的分号",
          message: "GeoGebra 脚本直接写「名称 = 表达式」，不需要 JavaScript / Python 声明关键字或结尾分号。",
          suggestion: "移除声明关键字与行尾分号，直接保留赋值表达式。",
          beforeLine: rawLine,
          afterLine: rebuildLine(fixedCode, comment),
          fixLabel: "一键改正",
        });
      }
    }

    // 3. Python/JS 乘方运算符 `**` -> `^`。
    if (blankDoubleQuotedStrings(code).includes("**")) {
      const fixedCode = mapOutsideDoubleQuotes(code, (seg) => seg.replace(/\*\*/g, "^"));
      if (fixedCode !== code) {
        diagnostics.push({
          id: `power-${lineNumber}`,
          rule: "power-operator",
          lineNumber,
          severity: "error",
          title: "乘方请使用 ^ 而不是 **",
          message: "GeoGebra 中乘方运算符是 ^（例如 x^2），不支持 Python/JS 的 ** 写法。",
          suggestion: "将 ** 替换为 ^。",
          beforeLine: rawLine,
          afterLine: rebuildLine(fixedCode, comment),
          fixLabel: "一键改正",
        });
      }
    }

    // 4. Text('...') 单引号字符串 -> 双引号（避免误伤导数 f'(1.5) 与点名 A'）。
    if (/\bText\s*\(\s*'([^']*)'/.test(code)) {
      const fixedCode = code.replace(/\b(Text\s*\(\s*)'([^']*)'/g, '$1"$2"');
      if (fixedCode !== code) {
        diagnostics.push({
          id: `single-quote-${lineNumber}`,
          rule: "single-quote-string",
          lineNumber,
          severity: "error",
          title: "Text 文本必须使用双引号",
          message: "GeoGebra 中单引号 ' 用于导数（f'(x)）或撇号点名（A'），文本字符串必须使用英文双引号 \"...\"。",
          suggestion: "将 Text 中的单引号文本改为双引号。",
          beforeLine: rawLine,
          afterLine: rebuildLine(fixedCode, comment),
          fixLabel: "一键改正",
        });
      }
    }

    // 5. 指令大小写或常见拼写错误。
    const scannedCode = blankDoubleQuotedStrings(code);
    const callPattern = /(?<![_\p{L}\p{N}])([A-Za-z][A-Za-z0-9]*)\s*\(/gu;
    const seenCmdFixes = new Set<string>();
    let callMatch: RegExpExecArray | null;
    while ((callMatch = callPattern.exec(scannedCode)) !== null) {
      const calledName = callMatch[1];
      if (definedFunctions.has(calledName)) continue;
      const lower = calledName.toLowerCase();
      const canonical = COMMAND_LOWER_MAP.get(lower) ?? COMMAND_TYPO_MAP[lower];
      if (canonical && canonical !== calledName && !seenCmdFixes.has(calledName)) {
        seenCmdFixes.add(calledName);
        const fixedCode = mapOutsideDoubleQuotes(code, (seg) =>
          seg.replace(new RegExp(`(?<![_\\p{L}\\p{N}])${escapeRegExp(calledName)}(?=\\s*\\()`, "g"), canonical),
        );
        if (fixedCode !== code) {
          diagnostics.push({
            id: `cmd-typo-${lineNumber}-${calledName}`,
            rule: "command-casing-typo",
            lineNumber,
            severity: "error",
            title: `指令写法建议：${calledName} → ${canonical}`,
            message: `GeoGebra 指令区分首字母大小写，「${calledName}」可能无法识别。`,
            suggestion: `改为标准指令名「${canonical}」。`,
            beforeLine: rawLine,
            afterLine: rebuildLine(fixedCode, comment),
            fixLabel: "一键改正",
          });
        }
      }
    }

    // 6. 未闭合括号或双引号自动补全。
    const stack: string[] = [];
    let inString = false;
    let escaped = false;
    let mismatch = false;
    for (const ch of code) {
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch in OPEN_TO_CLOSE) stack.push(ch);
      else if (ch in CLOSE_TO_OPEN) {
        const expectedOpen = CLOSE_TO_OPEN[ch];
        if (stack[stack.length - 1] !== expectedOpen) {
          mismatch = true;
          break;
        }
        stack.pop();
      }
    }
    if (!mismatch && (inString || stack.length > 0)) {
      const closing = `${inString ? '"' : ""}${[...stack].reverse().map((ch) => OPEN_TO_CLOSE[ch]).join("")}`;
      const trailingSpace = code.match(/\s*$/)?.[0] ?? "";
      const coreCode = code.slice(0, code.length - trailingSpace.length);
      const fixedCode = `${coreCode}${closing}${trailingSpace}`;
      diagnostics.push({
        id: `unclosed-${lineNumber}`,
        rule: "unclosed-delimiter",
        lineNumber,
        severity: "error",
        title: `缺少闭合符号 ${closing}`,
        message: "这一行的括号或双引号没有成对闭合，运行前必须补齐。",
        suggestion: `在行尾补齐 ${closing}。`,
        beforeLine: rawLine,
        afterLine: rebuildLine(fixedCode, comment),
        fixLabel: `补齐 ${closing}`,
      });
    }

    // 7. 画布模式与指令/坐标维度不匹配。
    const modeScan = blankDoubleQuotedStrings(code);
    if (mode === "graphing" && /\bTangent\s*\(/.test(modeScan)) {
      diagnostics.push({
        id: `mode-tangent-${lineNumber}`,
        rule: "mode-mismatch",
        lineNumber,
        severity: "error",
        title: "「函数图形」模式不支持 Tangent 指令",
        message: "GeoGebra 精简版「函数图形」画布没有 Tangent 命令，直接运行会失败或少画一条线。",
        suggestion: "切换到「综合工作台」运行，或改用过切点与导数斜率的直线：Line(A, A + (1, f'(x0)))。",
        recommendedMode: "classic",
        fixLabel: `切换到${MODE_LABELS.classic}`,
      });
    }

    const assignment = extractTopLevelAssignment(trimmedCode);
    const has3DCall = [...ONLY_3D_COMMANDS].some((cmd) => new RegExp(`\\b${cmd}\\s*\\(`).test(modeScan));
    const has3DTuple = Boolean(assignment && isSimple3DTuple(assignment.right));
    if (mode !== "3d" && (has3DCall || has3DTuple)) {
      diagnostics.push({
        id: `mode-3d-${lineNumber}`,
        rule: "mode-mismatch",
        lineNumber,
        severity: "error",
        title: "三维指令需要「立体几何」画布",
        message: `当前画布为「${MODE_LABELS[mode]}」，无法直接渲染三维对象或三元坐标。`,
        suggestion: "一键切换到「立体几何」模式后再运行脚本。",
        recommendedMode: "3d",
        fixLabel: `切换到${MODE_LABELS["3d"]}`,
      });
    }

    if (mode === "geometry") {
      const fnCmd = [...FUNCTION_ANALYSIS_COMMANDS].find((cmd) => new RegExp(`\\b${cmd}\\s*\\(`).test(modeScan));
      if (fnCmd) {
        diagnostics.push({
          id: `mode-fn-${lineNumber}`,
          rule: "mode-mismatch",
          lineNumber,
          severity: "warning",
          title: `${fnCmd} 更适合「函数图形」画布`,
          message: `当前为「平面几何」模式，使用 ${fnCmd} 分析函数时建议切换画布获得完整的坐标轴与函数视图。`,
          suggestion: "可切换到「函数图形」模式查看零点、极值或导数结果。",
          recommendedMode: "graphing",
          fixLabel: `切换到${MODE_LABELS.graphing}`,
        });
      }
    }

    // 8. 常用指令参数个数不足检查。
    for (const [cmd, rule] of Object.entries(MIN_ARITY_RULES)) {
      const cmdRegex = new RegExp(`\\b${cmd}\\s*\\(`, "g");
      let match: RegExpExecArray | null;
      while ((match = cmdRegex.exec(modeScan)) !== null) {
        const openIdx = match.index + match[0].length - 1;
        const closeIdx = findMatchingCloseParen(code, openIdx);
        if (closeIdx < 0) continue;
        const args = splitTopLevelArgs(code.slice(openIdx + 1, closeIdx));
        if (args.length < rule.min) {
          diagnostics.push({
            id: `arity-${lineNumber}-${cmd}`,
            rule: "arity-too-few",
            lineNumber,
            severity: "error",
            title: `${cmd} 参数个数不足（当前 ${args.length} 个）`,
            message: rule.reason,
            suggestion: `推荐写法：${rule.example}`,
          });
        }
      }
    }

    // 9. Rotate 角度缺少 ° 符号（数值 > 2π 通常意图是角度而非弧度）。
    const rotateRegex = /\bRotate\s*\(/g;
    let rotMatch: RegExpExecArray | null;
    while ((rotMatch = rotateRegex.exec(modeScan)) !== null) {
      const openIdx = rotMatch.index + rotMatch[0].length - 1;
      const closeIdx = findMatchingCloseParen(code, openIdx);
      if (closeIdx < 0) continue;
      const rawArgSlice = code.slice(openIdx + 1, closeIdx);
      const args = splitTopLevelArgs(rawArgSlice);
      if (args.length >= 2) {
        const angleExpr = args[1];
        if (/^-?\d+(?:\.\d+)?$/.test(angleExpr) && Math.abs(Number(angleExpr)) > 6.283) {
          const updatedArgs = [...args];
          updatedArgs[1] = `${angleExpr}°`;
          const fixedCode = `${code.slice(0, openIdx + 1)}${updatedArgs.join(", ")}${code.slice(closeIdx)}`;
          diagnostics.push({
            id: `rotate-deg-${lineNumber}`,
            rule: "rotate-missing-degree",
            lineNumber,
            severity: "warning",
            title: `Rotate 角度 ${angleExpr} 缺少 ° 符号`,
            message: `GeoGebra 默认将不带 ° 的数值当作弧度计算，${angleExpr} 弧度并非 ${angleExpr}°。`,
            suggestion: `若意图为角度，请写为 ${angleExpr}°。`,
            beforeLine: rawLine,
            afterLine: rebuildLine(fixedCode, comment),
            fixLabel: "补上 °",
          });
        }
      }
    }
  });

  // 10. 未定义变量近似拼写推荐（仅复用 analyzeGeoGebraVariables 的精确集合）。
  const existingErrorLines = new Set(
    diagnostics.filter((item) => item.severity === "error").map((item) => item.lineNumber),
  );
  for (const undefinedName of variableReport.undefinedNames) {
    // 跳过标准指令名（避免把未带括号或特殊常量误报）。
    if (COMMAND_LOWER_MAP.has(undefinedName.toLowerCase())) continue;
    const matchLineIndex = lines.findIndex((rawLine) => {
      const { code } = splitInlineComment(rawLine);
      const scanned = blankDoubleQuotedStrings(code);
      const assignment = extractTopLevelAssignment(scanned.trim());
      const body = assignment ? assignment.right : scanned;
      const re = new RegExp(`(?<![_\\p{L}\\p{N}])${escapeRegExp(undefinedName)}(?![_\\p{L}\\p{N}'’])`, "u");
      return re.test(body);
    });
    if (matchLineIndex < 0) continue;
    const lineNumber = matchLineIndex + 1;
    const rawLine = lines[matchLineIndex];
    const { code, comment } = splitInlineComment(rawLine);

    let bestCandidate: string | null = null;
    let bestDist = Infinity;
    for (const candidate of definedNames) {
      if (candidate === undefinedName) continue;
      if (candidate.toLowerCase() === undefinedName.toLowerCase()) {
        bestCandidate = candidate;
        bestDist = 0;
        break;
      }
      if (undefinedName.length >= 2 && candidate.length >= 2) {
        const dist = levenshtein(undefinedName.toLowerCase(), candidate.toLowerCase());
        if (dist <= 2 && dist < bestDist) {
          bestDist = dist;
          bestCandidate = candidate;
        }
      }
    }

    if (bestCandidate) {
      const fixedCode = replaceIdentifierOutsideStrings(code, undefinedName, bestCandidate);
      if (fixedCode !== code) {
        diagnostics.push({
          id: `undef-typo-${lineNumber}-${undefinedName}`,
          rule: "undefined-symbol-typo",
          lineNumber,
          severity: "error",
          title: `未定义对象「${undefinedName}」，是否想写「${bestCandidate}」？`,
          message: `脚本中没有定义「${undefinedName}」，但发现了高度相近的已定义对象「${bestCandidate}」。`,
          suggestion: `将「${undefinedName}」替换为「${bestCandidate}」。`,
          beforeLine: rawLine,
          afterLine: rebuildLine(fixedCode, comment),
          fixLabel: `改为 ${bestCandidate}`,
        });
      }
    } else if (!existingErrorLines.has(lineNumber)) {
      diagnostics.push({
        id: `undef-${lineNumber}-${undefinedName}`,
        rule: "undefined-symbol-typo",
        lineNumber,
        severity: "warning",
        title: `对象「${undefinedName}」尚未定义`,
        message: "脚本引用了未定义的名称，可能导致画布运行中断或结果不符合预期。",
        suggestion: `请在该行之前补充定义，例如：${undefinedName} = (0, 0) 或检查拼写。`,
      });
    }
  }

  // 11. 运行时失败行归因：若该行尚无 error 级静态诊断，补一条可操作提示。
  if (runtimeFailedStep && runtimeFailedStep.lineNumber >= 1 && runtimeFailedStep.lineNumber <= lines.length) {
    const hasErrorAtLine = diagnostics.some(
      (item) => item.lineNumber === runtimeFailedStep.lineNumber && item.severity === "error",
    );
    if (!hasErrorAtLine) {
      diagnostics.push({
        id: `runtime-${runtimeFailedStep.lineNumber}`,
        rule: "runtime-failure",
        lineNumber: runtimeFailedStep.lineNumber,
        severity: "error",
        title: "画布执行该行失败",
        message: runtimeFailedStep.message || `GeoGebra 未能执行：${runtimeFailedStep.command}`,
        suggestion: "请核对该行的对象类型、参数顺序、是否依赖尚未创建的对象，以及当前画布模式是否匹配。",
      });
    }
  }

  return diagnostics.sort((a, b) => {
    if (a.lineNumber !== b.lineNumber) return a.lineNumber - b.lineNumber;
    if (a.severity !== b.severity) return a.severity === "error" ? -1 : 1;
    return a.id.localeCompare(b.id);
  });
}

/** 仅替换指定 1-based 行内容，保留其余所有行。 */
export function applyGeoGebraLineFix(source: string, lineNumber: number, afterLine: string): string {
  const lines = source.split("\n");
  const idx = Math.round(lineNumber) - 1;
  if (idx < 0 || idx >= lines.length) return source;
  lines[idx] = afterLine;
  return lines.join("\n");
}

/**
 * 多轮应用所有可自动修复的行级建议（最多 3 轮），
 * 以便同一行同时存在「全角括号 + 指令小写」时能一次全部改正。
 */
export function applyAllGeoGebraLineFixes(
  source: string,
  mode: GeoGebraMode,
): { code: string; appliedCount: number } {
  let current = source;
  let appliedCount = 0;

  for (let pass = 0; pass < 3; pass += 1) {
    const diags = analyzeGeoGebraUsage(current, mode);
    const fixable = diags.filter((item) => typeof item.afterLine === "string");
    if (fixable.length === 0) break;

    const lines = current.split("\n");
    const touchedLines = new Set<number>();
    let passCount = 0;
    for (const diag of fixable) {
      if (touchedLines.has(diag.lineNumber) || diag.afterLine === undefined) continue;
      const idx = diag.lineNumber - 1;
      if (idx < 0 || idx >= lines.length) continue;
      if (lines[idx] === diag.afterLine) continue;
      lines[idx] = diag.afterLine;
      touchedLines.add(diag.lineNumber);
      passCount += 1;
    }
    if (passCount === 0) break;
    current = lines.join("\n");
    appliedCount += passCount;
  }

  return { code: current, appliedCount };
}

export function isValidIdentifierName(value: string): boolean {
  IDENTIFIER_SCAN.lastIndex = 0;
  return IDENTIFIER_SCAN.test(value);
}

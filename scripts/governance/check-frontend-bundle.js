#!/usr/bin/env node

const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const root = path.resolve(__dirname, "..", "..");
const distDir = path.join(root, "frontend", "dist");
const manifestPath = path.join(distDir, ".vite", "manifest.json");
const entryMaxGzipBytes = Number(process.env.FRONTEND_ENTRY_MAX_GZIP_KB || 220) * 1024;
// diagrams/mermaid can exceed 1.5MB gzip even when isolated; keep it separate and budget it.
const chunkMaxGzipBytes = Number(process.env.FRONTEND_CHUNK_MAX_GZIP_KB || 1800) * 1024;
// 整包总量**不是闸门**，只做趋势提示。
//
// 2026-12-03 的教训：这个数字对依赖升级极度敏感 —— 一次 `chore: upgrade all npm
// dependencies` 就让整包 +137 KiB（4603.5 → 4740.6），而首屏闭包几乎没动
// （374.1 → 374.5）。把总量当闸门的结果是「每升一次依赖抬一次预算」，
// 预算数字越抬越没用，真正的回归反而被噪声盖住。
//
// 真正该守的两条留在下面：首屏静态闭包（用户实际要先下载的）与单个分块上限
// （单个懒加载分块大到离谱才是问题）。总量超过参考线只打印提示并给出相对
// frontend-bundle-baseline.json 的变化量，不改退出码；确属有意的增长，
// 在同一次提交里用 `--write-baseline` 更新基线即可，天然进入 review。
const totalReferenceGzipBytes = Number(process.env.FRONTEND_TOTAL_MAX_GZIP_KB || 4850) * 1024;
const totalAdvisoryGrowthRatio = Number(process.env.FRONTEND_TOTAL_ADVISORY_GROWTH || 0.10);
const totalBaselinePath = path.join(__dirname, "frontend-bundle-baseline.json");
// Require isolation for heavy deps that actually split. code-highlight may fold into other chunks depending on imports.
const heavyChunkNames = ["documents", "pdf", "mermaid", "katex", "charts", "fingerprint"];

/**
 * 首屏（entry 静态 import 闭包）预算。
 *
 * 背景：/captcha-verify 的线上 trace 显示首屏被塞进了 11 个 chunk（≈2.5 MiB gzip / 7.7 MiB 原始），
 * 其中 mermaid+katex 单包 5.43 MB，直接导致 FCP 6.7 s；随后 621 ms 的同步模块求值里
 * 有 ~200 ms 花在全量 Prism（298 个语法）注册上。
 * 见 docs/perf/2026-10-01-captcha-verify-trace-analysis.md。
 *
 * 这里用 Vite manifest 的 `imports`（静态依赖，不含 `dynamicImports`）还原首屏闭包，
 * 一旦这些重包重新回到首屏关键路径，CI 立刻红灯。
 *
 * 2026-10-01 第二轮：上一轮 mermaid 改成动态 import 后仍被 modulepreload，根因是
 * （1）DOMPurify（入口 App.tsx 需要）与（2）Vite 的 __vitePreload 助手（虚拟模块
 * `\0vite/preload-helper.js`）都被 rolldown 合并进了 mermaid chunk —— chunk 级导入无法按需取成员，
 * 于是入口被迫静态加载 1.5 MB gzip 的 mermaid。已在 vite.config.ts 里把这两者分别
 * 固定到 `utils` / `preload-helper` 分块，并把 BroadcastModal 视图层拆成 lazy 模块，
 * 因此这里收回临时放宽：预算回到 800 KiB，例外列表清空（保留机制，但新增例外必须写明理由）。
 */
const firstScreenForbiddenName =
  /^(?:mermaid|katex|diagrams|pdf|charts|code-highlight|prism|markdown|docx|swagger|hugeicons)[.-]/;
// 2026-10-01 第三轮：mermaid 寄生的根因（rolldown 分组 includeDependenciesRecursively）已在
// 40409ffb 修好，实测首屏闭包 1655.6 → **344.2 KiB gzip**（mermaid 完全离开入口），
// 因此这里收回临时放宽：预算回到 800 KiB，例外列表清空。
// 实测数据：CI run 36832134469，[perf-chunk] 显示 \0vite/preload-helper.js 已独立成 vite-runtime chunk。
const firstScreenAllowedNamePatterns = [];
const firstScreenMaxGzipBytes = Number(process.env.FRONTEND_FIRST_SCREEN_MAX_GZIP_KB || 800) * 1024;

/**
 * 从 manifest 还原入口的静态 import 闭包（不含 dynamicImports）。
 * @param {Record<string, any>} manifest
 * @returns {{ files: Set<string>, css: Set<string>, sources: Set<string> }}
 */
function collectEntryStaticClosure(manifest) {
  const files = new Set();
  const css = new Set();
  const sources = new Set();
  const visited = new Set();
  const stack = Object.entries(manifest)
    .filter(([, item]) => item && item.isEntry && item.file)
    .map(([source, item]) => [source, item]);

  while (stack.length > 0) {
    const [source, item] = stack.pop();
    if (!item || !item.file || visited.has(source)) continue;
    visited.add(source);
    sources.add(source);
    files.add(item.file);
    for (const asset of item.css || []) css.add(asset);
    for (const imported of item.imports || []) {
      if (manifest[imported]) stack.push([imported, manifest[imported]]);
    }
  }

  return { files, css, sources };
}

function assetBaseName(relative) {
  return path.basename(relative);
}

function gzipSize(file) {
  return zlib.gzipSync(fs.readFileSync(file), { level: 9 }).byteLength;
}

function listFiles(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? listFiles(file) : [file];
  });
}

if (!fs.existsSync(manifestPath)) {
  console.error(`Missing Vite manifest: ${path.relative(root, manifestPath)}`);
  console.error("Run the frontend production build before checking its budget.");
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const entries = Object.values(manifest).filter((item) => item && item.isEntry && item.file);
if (entries.length === 0) {
  console.error("Vite manifest has no entry chunk.");
  process.exit(1);
}

const assetFiles = listFiles(path.join(distDir, "assets")).filter((file) => /\.(?:js|css)$/.test(file));
const measured = assetFiles.map((file) => ({
  file,
  relative: path.relative(distDir, file).replace(/\\/g, "/"),
  gzipBytes: gzipSize(file),
}));
const failures = [];

for (const entry of entries) {
  const match = measured.find((item) => item.relative === entry.file);
  if (!match) {
    failures.push(`entry asset missing: ${entry.file}`);
  } else if (match.gzipBytes > entryMaxGzipBytes) {
    failures.push(`entry ${match.relative} is ${(match.gzipBytes / 1024).toFixed(1)} KiB gzip (budget ${entryMaxGzipBytes / 1024} KiB)`);
  }
}

for (const item of measured.filter((entry) => entry.relative.endsWith(".js"))) {
  if (item.gzipBytes > chunkMaxGzipBytes) {
    failures.push(`chunk ${item.relative} is ${(item.gzipBytes / 1024).toFixed(1)} KiB gzip (budget ${chunkMaxGzipBytes / 1024} KiB)`);
  }
}

const totalGzipBytes = measured.reduce((sum, item) => sum + item.gzipBytes, 0);

const emittedNames = measured.map((item) => path.basename(item.relative));
for (const chunkName of heavyChunkNames) {
  if (!emittedNames.some((name) => name.startsWith(`${chunkName}.`) || name.startsWith(`${chunkName}-`))) {
    failures.push(`expected isolated heavy-dependency chunk was not emitted: ${chunkName}`);
  }
}

const entryFiles = new Set(entries.map((entry) => entry.file));
for (const [source, item] of Object.entries(manifest)) {
  if (!item || !item.file || entryFiles.has(item.file)) continue;
  if (/MarkdownExportPage|Mermaid|CommandManager|NexAISecurityDashboard|fingerprint/.test(source)) {
    if (item.isEntry) failures.push(`${source} unexpectedly became an entry chunk`);
  }
}

// 首屏静态闭包：重包不得回流，且闭包总量必须有预算。
const firstScreen = collectEntryStaticClosure(manifest);
const firstScreenAssets = [...firstScreen.files, ...firstScreen.css];
const allowedLeaks = [];
for (const relative of firstScreenAssets) {
  const name = assetBaseName(relative);
  if (!firstScreenForbiddenName.test(name)) continue;
  if (firstScreenAllowedNamePatterns.some((pattern) => pattern.test(name))) {
    allowedLeaks.push(relative);
    continue;
  }
  failures.push(`heavy chunk leaked onto the first screen (static import of the entry): ${relative}`);
}
const firstScreenGzipBytes = firstScreenAssets.reduce((sum, relative) => {
  const file = path.join(distDir, relative);
  return fs.existsSync(file) ? sum + gzipSize(file) : sum;
}, 0);
if (firstScreenGzipBytes > firstScreenMaxGzipBytes) {
  failures.push(
    `first-screen static closure is ${(firstScreenGzipBytes / 1024).toFixed(1)} KiB gzip (budget ${firstScreenMaxGzipBytes / 1024} KiB): ${[...firstScreen.files].sort().join(", ")}`,
  );
}

measured
  .sort((a, b) => b.gzipBytes - a.gzipBytes)
  .slice(0, 15)
  .forEach((item) => console.log(`${item.relative}: ${(item.gzipBytes / 1024).toFixed(1)} KiB gzip`));

// 总量：趋势提示（不参与判定）。相对基线的涨幅超过阈值时给出醒目提示，
// 提示里直接说明「确认无误就更新基线」，避免下一个人再靠抬常量绕过。
const totalAdvisory = [];
totalAdvisory.push(`Total JS/CSS: ${(totalGzipBytes / 1024).toFixed(1)} KiB gzip (advisory, reference ${(totalReferenceGzipBytes / 1024).toFixed(0)} KiB)`);
let baselineTotalBytes = null;
try {
  const parsed = JSON.parse(fs.readFileSync(totalBaselinePath, "utf8"));
  if (parsed && Number.isFinite(parsed.totalGzipBytes)) baselineTotalBytes = parsed.totalGzipBytes;
} catch (error) {
  if (error && error.code !== "ENOENT") {
    console.warn(`  [advisory] 基线文件无法解析，已忽略：${path.relative(root, totalBaselinePath)}`);
  }
}
if (baselineTotalBytes !== null) {
  const deltaKiB = (totalGzipBytes - baselineTotalBytes) / 1024;
  const ratio = baselineTotalBytes > 0 ? totalGzipBytes / baselineTotalBytes - 1 : 0;
  totalAdvisory.push(
    `  vs baseline ${(baselineTotalBytes / 1024).toFixed(1)} KiB: ${deltaKiB >= 0 ? "+" : ""}${deltaKiB.toFixed(1)} KiB (${(ratio * 100).toFixed(1)}%)`,
  );
  if (ratio > totalAdvisoryGrowthRatio) {
    totalAdvisory.push(
      `  [注意] 整包比基线涨了 ${(ratio * 100).toFixed(1)}%（阈值 ${(totalAdvisoryGrowthRatio * 100).toFixed(0)}%）。` +
        "若这次增长是有意的，请在同一次提交里运行 `node scripts/governance/check-frontend-bundle.js --write-baseline` 更新基线；" +
        "否则先看首屏闭包与最大分块，确认没有把重包带进首屏。",
    );
  }
}
totalAdvisory.forEach((line) => console.log(line));
console.log(
  `First-screen static closure: ${(firstScreenGzipBytes / 1024).toFixed(1)} KiB gzip across ${firstScreen.files.size} JS + ${firstScreen.css.size} CSS asset(s)`,
);
if (allowedLeaks.length > 0) {
  console.log(
    `  [allowed] 首屏闭包内已登记的重包例外（不判失败，仍计入总量）：${allowedLeaks.sort().join(", ")}`,
  );
}
console.log(`  ${[...firstScreen.files].sort().join("\n  ")}`);
if (firstScreen.css.size > 0) {
  console.log(`  css:\n  ${[...firstScreen.css].sort().join("\n  ")}`);
}

if (process.argv.includes("--write-baseline")) {
  const baselineBody = JSON.stringify({ measuredAt: new Date().toISOString(), totalGzipBytes }, null, 2);
  fs.writeFileSync(totalBaselinePath, `${baselineBody}\n`, "utf8");
  console.log(`已更新整包基线：${path.relative(root, totalBaselinePath)}（${(totalGzipBytes / 1024).toFixed(1)} KiB gzip）`);
}

if (failures.length > 0) {
  console.error(`Frontend bundle budget failed (${failures.length} violation(s)):`);
  failures.forEach((failure) => console.error(`  - ${failure}`));
  process.exit(1);
}

console.log("Frontend bundle budget passed.");

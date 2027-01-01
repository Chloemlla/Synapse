# GeoGebra Studio 前后端体验优化、新功能与缺陷修复清单（2027-01-01）

> 本清单覆盖 `src/geogebra/` 与 `frontend/src/components/geogebra/` 的潜在缺陷修复、安全性加固、效率新功能与 UI/UX 升级。
> 约束：严格遵守 `AGENTS.md`（禁本地构建/测试/装依赖；不改 `src/routes/geogebraRoutes.ts` 以免 OpenAPI 漂移；零新增设计语言违规）与 `F:\Repositories\GitHub\verified-methodology.md`（先落盘清单再修复、并行不相交 fresh 子代理、逐份 `git diff` 核查、完成后立即关闭 idle subagent）。

## 基线信息

- 仓库：`Chloemlla/Synapse`（分支 `main`）
- 范围：`src/geogebra/`、`frontend/src/components/geogebra/`、`frontend/src/api/geogebra.ts` 及对应单测
- 不触碰：`src/routes/geogebraRoutes.ts`、`tianshi` 相关文件、`package.json`、`pnpm-lock.yaml`

## 清单（GGB-001 ～ GGB-020）

| 编号 | 文件与位置 | 类型 | 根因 / 目标 | 计划改法 | 状态 |
| --- | --- | --- | --- | --- | --- |
| GGB-001 | `src/geogebra/errors.ts`（新）、`projectService.ts`、`scriptValidation.ts` | Backend Bug (Critical) | `bracketsMatch` 把 `'` 当字符串定界符，导致含导数撇号 `f'(1.5)` 的脚本（含内置「函数与切线」）无法分享或走 AI 校验；且 `scriptValidation` 抛裸 `Error` 落成 HTTP 500 | 抽取 `GeoGebraDomainError` 到 `errors.ts`（`projectService.ts` 重导出）；`bracketsMatch` 仅将 `"` 视为引号；抛 `GeoGebraDomainError(..., 400, "GEOGEBRA_SCRIPT_INVALID")` 并保留既有错误文案子串 | 已修复（待 CI 验证） |
| GGB-002 | `src/geogebra/reviewCommentService.ts`、`controller.ts` | Security Bug + Feature | `resolveGeoGebraComment` 仅校验 `read` 权限，导致只读 `viewer` 可标记评论已处理；`commentView` 硬编码 `canResolve: true`；不支持重新打开评论 | 限制为项目所有者、工作区 `admin`/`reviewer` 或评论作者（否则 `403 GEOGEBRA_COMMENT_FORBIDDEN`）；列表按调用者计算准确 `canResolve`；支持可选 `status: "resolved" \| "open"` 重新打开 | 已修复（待 CI 验证） |
| GGB-003 | `src/geogebra/shareService.ts` | Backend Bug | `getPublicGeoGebraShareCover` 与 `forkGeoGebraShare` 跳过 slug trim 与格式校验 | 抽出统一 `normalizeSlug`（`/^[a-z0-9-]{10,100}$/i`）供三个公开入口复用 | 已修复（待 CI 验证） |
| GGB-004 | `src/geogebra/jobService.ts` | Backend Bug | 取消排队中的 AI 任务时，关联的 `input.referenceAssetId` 滞留磁盘直至 TTL 到期 | 在 `cancelGeoGebraJob` 真正把活跃任务置为 `cancelled` 后尽力删除 `referenceAssetId`（`try { await Promise.resolve(deleteGeoGebraAsset(...)); } catch {}` 兼容测试替身） | 已修复（待 CI 验证） |
| GGB-005 | `src/tests/geogebraScriptValidation.test.ts`、`geogebraAccess.test.ts` | Backend Test | 缺乏导数撇号校验、400 错误码、`viewer` 禁处理评论与 `canResolve` 单测 | 补齐上述断言，并在 mock 工厂补齐 `findOneAndUpdate` | 已修复（待 CI 验证） |
| GGB-006 | `frontend/src/components/geogebra/script.ts` | Frontend Bug + Feature | `analyzeGeoGebraVariables` 会扫描 `"..."` 字符串字面量导致文本词误报未定义变量；缺少一键格式化工具 | 扫描前剥离双引号字符串字面量；新增 `formatGeoGebraScript(source)` 整理 `=` 间距、多余空行与行尾空白 | 已修复（待 CI 验证） |
| GGB-007 | `frontend/src/components/geogebra/dependency.ts` | Frontend Bug | `stripLineComment` 与 `stripStrings` 将 `'` 当作字符串引号，破坏含导数 `f'(1.5)` 的依赖树解析 | 仅将 `"` 视为字符串引号 | 已修复（待 CI 验证） |
| GGB-008 | `frontend/src/components/geogebra/starterSnippets.ts` | Feature | 内置示例只有 4 个且缺少 `3d` 与 `classic` 示例、缺少简短说明 | 完整保留既有 4 个示例（守住 `geogebraStarterSnippets.test.ts`），新增 4 个精选模板（3D 正方体与内切球、三棱锥与截面、二次函数参数探索、圆的切线与垂径）并附 `description` | 已修复（待 CI 验证） |
| GGB-009 | `frontend/src/components/geogebra/GeoGebraEditor.tsx` | Feature + UI/UX | Monaco 缺少命令补全、行内报错波浪线、跳转/插入句柄、字号与格式化入口 | 新增 42 个 GeoGebra 命令与本地变量自动补全、`issues` 行内诊断波浪线、`forwardRef<GeoGebraEditorHandle>`（`insertText`/`revealLine`/`focus`）、字号 `A-`/`A+`、一键格式化、分类快捷命令条与加载失败重试按钮 | 已修复（待 CI 验证） |
| GGB-010 | `frontend/src/components/geogebra/GeoGebraApplet.tsx` | Feature + UI/UX | 画布头部缺少对象数徽标及快捷网格/坐标轴/重置视图按钮 | `GeoGebraHandle` 新增 `setGridVisible`/`setAxesVisible`/`resetView`；补充可选 `objectCount`/`gridVisible`/`axesVisible`/`onToggleGrid`/`onToggleAxes`/`onResetView` props 并美化状态展示（兼容 `geogebraAppletRebuild.test.tsx`） | 已修复（待 CI 验证） |
| GGB-011 | `frontend/src/components/geogebra/GeoGebraTabBar.tsx` | UI/UX + Guardrail | 存量 `rounded-xl` 违反设计语言基准 | 替换为 `rounded-2xl`，微调激活/未激活对比与徽标样式（兼容 `geogebraTabBar.test.tsx`） | 已修复（待 CI 验证） |
| GGB-012 | `frontend/src/components/geogebra/GeoGebraToolsPanels.tsx`（新） | Feature + UI/UX | 工具面板堆在 `GeoGebraPage.tsx` 导致文件逼近 1200 行，功能较基础 | 拆分出参数调节（新增「拖动实时重绘」防抖开关与还原按钮）、脚本结构（点击跳转到编辑器对应行）、画布样式（合规预设色块）、课堂讲解（倍速 `0.5x/1x/1.5x/2x`、进度条与可点击时间轴）、运行记录（点击行跳报错行、清空日志） | 已修复（待 CI 验证） |
| GGB-013 | `frontend/src/components/geogebra/GeoGebraPage.tsx` | Bug + UI/UX + Refactor | 默认色 `#2563eb` 命中禁用品牌色字面量；手写确认弹窗；切项目未重置 `selectedStyleNames` 和讲解播放；缺 `Ctrl/Cmd+S` 保存快照与 `Esc` 退出演示模式；演示模式高度不随窗口 resize 更新 | 改用 `#0284c7`；确认弹窗改用 `StudioModal` + `StudioModalHeader`；补齐切项目清理与快捷键；接线编辑器/画布/新工具面板/项目导入与复制；精简工具栏分组 | 已修复（待 CI 验证） |
| GGB-014 | `frontend/src/components/geogebra/GeoGebraProjectPanel.tsx` | Feature + UI/UX | 缺本地脚本/JSON 导入、复制项目与收藏筛选；快照对比无逐行配色 | 新增导入 `.txt`/`.ggs.txt`/`.json`、复制项目按钮、仅看收藏筛选胶囊与 rose/emerald 逐行差异高亮 | 已修复（待 CI 验证） |
| GGB-015 | `frontend/src/components/geogebra/GeoGebraCloudPanel.tsx` | Bug + UI/UX | 切换项目后 `conflict`/`status`/`lastSyncedAt` 未清理造成状态串台；存量 `rounded-xl`；缺云端项目搜索 | 随 `project?.projectId` 重置陈旧状态；`rounded-xl` → `rounded-2xl`；增加云端项目搜索框与当前打开项目高亮徽标 | 已修复（待 CI 验证） |
| GGB-016 | `frontend/src/components/geogebra/GeoGebraCommentsPanel.tsx`、`frontend/src/api/geogebra.ts` | Feature + UI/UX | API 与界面不支持重新打开已处理评论；缺对象筛选与数量汇总 | `resolveGeoGebraComment(commentId, status = "resolved")` 支持 `"open"`；按 `canResolve` 显示「重新打开」；补对象筛选下拉与待处理/已处理计数 | 已修复（待 CI 验证） |
| GGB-017 | `frontend/src/components/geogebra/GeoGebraSharePanel.tsx` | Feature + UI/UX | 缺少 iframe 嵌入代码复制、新标签打开与状态筛选 | 增加「复制 iframe 代码」按钮、「新标签打开」链接、有效/已撤销徽标及「全部 / 有效」筛选 | 已修复（待 CI 验证） |
| GGB-018 | `frontend/src/components/geogebra/GeoGebraSharePage.tsx` | Feature + UI/UX | 缺少一键复制脚本与画布模式徽标；仍使用裸 loading/error/status 块 | 增加「复制脚本」按钮、画布模式徽标，迁移至 `StudioLoadingState`/`StudioErrorState`/`StudioErrorNote`/`StudioSuccessNote` | 已修复（待 CI 验证） |
| GGB-019 | `frontend/src/components/geogebra/GeoGebraAiPanel.tsx`、`GeoGebraExportPanel.tsx` | Feature + UI/UX | `GeoGebraAiPanel` 存量 `rounded-xl`；缺快捷绘图提示芯片；未接线 `listGeoGebraJobs` 历史任务列表 | 修复 `rounded-xl` → `rounded-2xl`；新增快捷绘图提示芯片；两面板均接入 `listGeoGebraJobs(10)` 展示「最近 AI 记录」（点击回看并写回）与「最近打包记录」（刷新后仍可重下 ZIP） | 已修复（待 CI 验证） |
| GGB-021 | `frontend/src/components/geogebra/diagnostics.ts`（新）、`GeoGebraDiagnosticsPanel.tsx`（新）、`GeoGebraPage.tsx`、`frontend/src/tests/geogebraDiagnostics.test.ts`（新） | Feature + UX | 缺少面向用户的 GeoGebra 用法错误实时诊断与一键最优修正建议 | 新增 11 类高信噪比诊断（全角标点、JS/Python 声明与分号、`**` 乘方、`Text` 单引号、指令大小写/拼写、未闭合括号/引号、画布模式不匹配、常用指令参数不足、`Rotate` 缺 `°`、未定义变量近似拼写推荐、运行时失败行反查归因），支持编辑器行内波浪线、红绿差异预览、单条一键改正、多轮一键改正全部与一键切换画布模式 | 已修复（待 CI 验证） |
| GGB-020 | 跨文件核查 & CI 门禁 | Verification | 跨组契约/设计语言/单测与 CI 闭环 | 完整 `git diff` 核查、设计语言正则自检、清理全部 subagent、GPG 签名提交推送并确认 GitHub Actions push 门禁全绿 | 进行中（待 CI） |

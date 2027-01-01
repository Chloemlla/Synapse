# 「天时」组件 UI/UX 美化与缺陷修复清单（2027-01-01）

> 本清单覆盖 `frontend/src/components/tianshi/` 下的视觉统一、交互体验升级、隐藏缺陷修复与无障碍改进。
> 约束：严格遵守 `AGENTS.md`（禁本地构建/测试/装依赖，以 GitHub Actions CI 为唯一裁决者；零新增设计语言违规）与 `F:\Repositories\GitHub\verified-methodology.md`（先落盘清单再修复、并行不相交子代理落盘、逐份 `git diff` 核查、完成后立即关闭 idle subagent）。

## 基线信息

- 仓库：`Chloemlla/Synapse`（分支 `main`）
- 基线提交：`7bd0b80b`
- 范围：`frontend/src/components/tianshi/`（不改 `TianshiPage.tsx`、后端、`package.json`、`pnpm-lock.yaml`）
- 设计闸门：`scripts/governance/check-frontend-design-language.js`（只允许 `slate` + `rose/amber/emerald/sky/teal`、`rounded-2xl` / `rounded-full`、禁止禁用色族/非 slate 中性/语义色漂移/渐变/任意颜色值/非基准圆角/错误导入 `Studio*`）

## 修复清单（TS-001 ～ TS-022）

| 编号 | 文件与行号 | 类型 | 根因与症状 | 计划改法 | 状态 |
| --- | --- | --- | --- | --- | --- |
| TS-001 | `theme.tsx` (L264-279) | A11y / Visual | `TianshiReveal` 注释声称尊重「减少动态效果」但未调用 `useReducedMotion()`；子面板风格与纸墨朱印基调偶有割裂 | 接入 `useReducedMotion()`；细化纸面/眉标/界格 token（保持全部既有导出向后兼容） | 已修复（待 CI 验证） |
| TS-002 | `StageTabs.tsx` (L35-94) | A11y / UX | `role="tablist"` 缺少 `ArrowLeft`/`ArrowRight`/`Home`/`End` 键盘漫游；窄屏 `flex-wrap` 导致底线被折断；切页动画未尊重 `useReducedMotion()` | 补齐完整键盘漫游导航；改为横向平滑滚动不折行；强化当前页签与计数对比；接入 `useReducedMotion()` | 已修复（待 CI 验证） |
| TS-003 | `TodayPanel.tsx` (L64-129) | Visual / UX | 缺少节气进度可视化；接口已返回的 `almanac.moon.nextNewMoon` / `nextFullMoon` 未展示 | 增加节气进度细条、下次朔望预告行、优化书签排版与底部 CTA 质感 | 已修复（待 CI 验证） |
| TS-004 | `ShareCard.tsx` (L35-42) | UX / Visual | `confirmedCount === 0` 时标题硬编码「结果错在 0 条常识上」 | 按 `confirmedCount` 动态调整文案；优化细界格与朱印留白（保持纯静态无渐变以保证 `html2canvas` 锐利） | 已修复（待 CI 验证） |
| TS-005 | `TianshiTour.tsx` (L355-475) | Visual / UX | 顶部缺与 `TianshiSheet` 呼应的朱砂细线；进度条不可点击跳转；拖动后无法一键复位 | 补顶部朱砂细线、分段进度条支持点击跳转、微调聚光光晕、`manualPos !== null` 时显示「复位位置」按钮（100% 保留 `tianshiTour.test.tsx` 所有断言） | 已修复（待 CI 验证） |
| TS-006 | `scrub.tsx` (L145-300) | UX / Bug | 仅提供顺时针正上起算的 `radialAngle`，导致逆时针 `SolarRing` 与东向起算 `Dipper` 角度错位；`ScrubHint` 配色偏离纸墨基调且无拖动激活反馈 | 新增 `ccwMathAngle`、`cwEastAngle` 助手函数；`ScrubHint` 增强为纸墨朱印风并支持可选 `active` / `liveText` props | 已修复（待 CI 验证） |
| TS-007 | `TianshiStagePanel.tsx` (L100-237) | Visual / UX | 顶部状态条偏普通徽标，底部原理导读视觉单薄 | 顶部升级为「观测铭牌」状态条，底部导读改为书眉批注样式 | 已修复（待 CI 验证） |
| TS-008 | `MoonPhasePanel.tsx` (L154-228) | Bug / UX | 「八相全景」注释写着可点击但实际为不可交互的 `motion.div`；逐日条带横向滚动后 `Math.floor(x * total)` 坐标错位且选中日不自动居中 | 八相改为真实可点击 `<button>`（按圆周角距跳到本月最接近的日期）；逐日条带改为按钮 + `data-day-index` 命中检测，通过 `scrollLeft` 水平居中当前日（不劫持页面纵向滚动），补拖动激活态反馈 | 已修复（待 CI 验证） |
| TS-009 | `MoonDisc.tsx` (L50-134) | Visual | 缺少精致外环刻度装饰，暗面边缘对比略平 | `halo` 为真时增加极淡天文外环刻度，优化阴影边缘层次（保持几何数学与 props 不变） | 已修复（待 CI 验证） |
| TS-010 | `TidePanel.tsx` (L80-196) | Visual / UX | 曲线缺参考横线与低潮标注，拖动时缺实时偏移/目标日期反馈 | 增加淡色参考刻度线、高低潮标记、拖动激活环与游标实时偏移天数/目标日期标注；细化三张潮汐说明卡版式 | 已修复（待 CI 验证） |
| TS-011 | `SolarRing.tsx` (L46-205) | Bug / Visual / UX | 拖动使用顺时针正上 `radialAngle`，与 SVG `0°` 正右逆时针黄经坐标系差 90° 且反向；24 节气名不可点击 | 改用 `ccwMathAngle`；增加四季淡色弧轨（春 emerald / 夏 rose / 秋 amber / 冬 sky）；节气点/名可点击跳到交节日期，补拖动激活反馈与节气/中气图例 | 已修复（待 CI 验证） |
| TS-012 | `ShichenClock.tsx` (L95-215) | Visual / UX | 外圈五更弧段缺少「一更～五更」文字；表盘内缺少昼夜层次区分 | 补五更名称标注、柔和昼夜背景弧轨、精细刻线与拖动激活态；底部摘要胶囊支持直观识别当前时辰与更鼓 | 已修复（待 CI 验证） |
| TS-013 | `LunarCalendarPanel.tsx` (L42-177) | Bug / Visual / UX | 手机端 7 列网格仍按硬编码 `columns = 10` 计算拖动坐标，导致选日错位；年长对比条未尊重 `useReducedMotion()` | 改为单格可点击 + `data-day-index` 元素命中检测（任意列数精准）；强化初一（朔）/ 十五（望参考）标识；接入 `useReducedMotion()` | 已修复（待 CI 验证） |
| TS-014 | `Dipper.tsx` (L68-224) | Bug / Visual / UX | 方位字在 `r=128` 接近 `viewBox="-130 -130 260 260"` 边缘被裁切；斗柄旋转方向 `-angle`（逆时针）与 `SEASONS` 顺时针坐标冲突（夏指北冬指南） | 扩大 `viewBox="-144 -144 288 288"`；统一为顺时针东向起算（`+normalized` + `cwEastAngle`）；增加淡色星轨同心环与「春 / 夏 / 秋 / 冬」四象快切按钮 | 已修复（待 CI 验证） |
| TS-015 | `Gnomon.tsx` (L28-212) | Bug / Visual / UX | 全年影长曲线以春分 `0°` 为左端却将「冬至（最长）」标在 100% 右端（实际 270° 在 75%），且拖动换算 `onScrubDayRatio` 期望公历年比例（1 月 1 日 → 12 月 31 日），导致游标与曲线错位 | 曲线重锚定至公历年（`0 = 1月1日`，`1 = 12月31日`），按日期年积日定位游标（无 `dateString` 时由黄经兜底换算）；增加「春分 / 夏至 / 秋分 / 冬至」快切按钮；细化太阳光线与圭表刻度质感 | 已修复（待 CI 验证） |
| TS-016 | `TianshiQuiz.tsx` (L115-296) | UX / Visual | 切题生硬无过渡；「提前交卷」单击即交卷易误触；50 题答题卡常驻展开且缺「下一道未答」快捷跳转 | 接入 `AnimatePresence` + `useReducedMotion()` 柔和切题过渡；选项选中增强确认态；未答完时点「提前交卷」弹出内联二次确认条；大题量答题卡支持折叠/展开与「跳到下一道未答」按钮；未作答时提供显式「先跳过」入口 | 已修复（待 CI 验证） |
| TS-017 | `TianshiReportView.tsx` (L45-332) | Visual / UX | 分域进度条无百分比与语义色区分；误概念卡片缺优先级层级与状态筛选；逐题回顾缺展开箭头且未渲染接口已返回的 `chosenOptionId` / `answerOptionId` | 增加语义色分域进度条与百分比；误概念增加「全部 / 仅确认 / 仅疑似」筛选与朱/赭左界色条；逐题回顾增加旋转箭头与「你的选择 vs 正确答案」对照徽标 | 已修复（待 CI 验证） |
| TS-018 | `TianshiRadar.tsx` (L25-70) | Visual | 雷达图配色偏默认天蓝，与报告纸墨朱印风格衔接较弱 | 优化网格线、填充与顶点配色及标签字重/清晰度 | 已修复（待 CI 验证） |
| TS-019 | `TianshiRemedy.tsx` (L44-432) | Bug / UX / Visual | 「换今天重算」仅重刷 `localDate` 未回到原/今日日期；刷新中缺内联加载态；`submitExplanation` 误传旧 prop `date` 而非 `localDate`；底部存在两个未使用的死函数 `shadowRatioFromSunLongitude` / `seasonNameFromSolarLongitude`；追问与自述纵排过长 | 改为「前一日 / 后一日 / 回到原日期」控制条与内联刷新提示；修复 `submitExplanation` 使用 `localDate`；清理两个死函数；将「AI 追问」与「用自己的话讲一遍」整理为清爽双标签页，提供快捷提问芯片与字数进度提示 | 已修复（待 CI 验证） |
| TS-020 | `KnowledgeLibrary.tsx` (L42-118) | UX / Visual | 无动画类型筛选、无一键清空搜索、无匹配计数、卡片未标示是否含交互动画 | 增加筛选胶囊（全部 / 月相 / 节气 / 圭表 / 北斗 / 综合）、一键清空按钮、匹配计数、卡片动画徽标与当前阅读态高亮 | 已修复（待 CI 验证） |
| TS-021 | `TermCalendar.tsx` (L90-222) | Bug / Visual / UX | 接口返回的 `calendar.fullMoons` 在页脚被提及却未在朔望列表渲染；24 节气缺四季筛选与轻色标识；朔望不可点击跳日 | 节气增加四季筛选胶囊、四季色点标识与「还有 X 天」提示；右侧朔望栏按时间合并 `newMoons` 与 `fullMoons`，支持「全部 / 朔 / 望」切换并支持点击跳到该日天象 | 已修复（待 CI 验证） |
| TS-022 | 全目录跨文件核查 & CI 门禁 | Verification | 跨组导出/类型/设计语言/单测与 CI 闭环验证 | 完整 `git diff` 核查、设计语言正则自检、确认无残留 subagent、签名提交推送并确认 GitHub Actions push 门禁全绿 | 进行中（待 CI） |

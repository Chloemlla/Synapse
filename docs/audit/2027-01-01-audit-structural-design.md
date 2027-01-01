# 前后端结构设计缺陷审计与修复清单（2027-01-01）

> 本清单遵循 `F:\Repositories\GitHub\verified-methodology.md` 阶段 1 产出，基于当前仓库 `main`（基线提交 `aa09f819`）的四组并行只读审计汇总而成。
> 所有修复严格遵守 `AGENTS.md` 硬性约束：不在本机构建/测试/装依赖，以 GitHub Actions 为唯一裁决者；对外保持现有导出与 `jest.mock` / 源码扫描测试契约不破坏。

## 修复优先级与范围说明

- **批次 A（后端超大服务拆分 + 循环依赖 + 硬删除/中间件/重复定义）**
  - 目标：全部 7 个 >1500 行后端文件（`runtimeConfigService.ts`、`adminController.ts`、`libreChatService.ts`、`ecoEnchantsService.ts`、`dataCollectionService.ts`、`ipfsService.ts`、`githubBillingService.ts`）降至 <1500 行，保留原文件为薄门面/re-export barrel。
  - 修复 2 处循环依赖（`configurationNoticeService ↔ wsService`、`oauthService ↔ oidcService`）。
  - 修复 `ModlistSettingSchema` 重复定义、抽离 `src/models/` 共享模型、`emailRoutes.ts` 重复鉴权中间件、`adminController.ts` 19 组重复运行时配置处理器（工厂函数）、`slicing-and-softdelete-baseline.json` 临时缓存/幂等键硬删除标注。
  - 拆分接近上限的 `ticketController.ts`（1499 行）。
- **批次 B（前端超大模块与组件拆分）**
  - 目标：全部 12 个 >1500 行前端文件（`integrityCheck.ts`、`CDKStoreManager.tsx`、`LogShare.tsx`、`TicketSystem.tsx`、`App.tsx`、`UserProfile.tsx`、`LibreChatPage.tsx`、`ImageUploadPage.tsx`、`RuntimeConfigSections.tsx`、`EmailSender.tsx`、`CommandManager.tsx`、`CaseConverter.tsx`）降至 <1500 行。
  - 清理 `main.tsx` 中无调用方的死代码 `runDangerousExtensionCheck`。
- **批次 C（前端设计语言基线与传输层缺陷）**
  - 修复 `useFingerprintRequest.ts` 裸 `fetch` 调 `/api/admin`、`TamperDetectionDemo.tsx:295` 裸 `fetch` 调 `/api/tamper/admin/summary`。
  - 修复 `lottery.ts` 未使用重复导入。
  - 清理 `frontend-design-language-baseline.json` 中的可安全消项（`second-brand-color-literal` 1→0、`palette-forbidden-hue` 1→0、`semantic-color-drift` 19→0、`second-ui-kit-token` 18→0、`off-scale-radius` 非 UI-kit 存量）。
- **延后/低风险项（需明确记录原因）**
  - 非紧迫的 `<1500` 行渐进拆分候选（如 `lotteryController.ts`、`pixelRoutes.ts`、`fbiWantedController.ts`、`ecoEnchantsModel.ts`、`navConfig.ts`、全仓 `api/` 相对路径与 `useTts` / `turnstile` 全面迁移）按风险控制分批或挂起说明，避免一次性大爆炸重构引入隐性回归。

---

## 一、后端核心与控制器（`STR-BE-C-*`）

| 编号 | 文件与行号 | 缺陷类型 | 症状/证据与建议改法 | 状态 |
|---|---|---|---|---|
| `STR-BE-C-01` | `src/controllers/adminController.ts:1-2936` | God Controller | 混合 8+ 无关域（内联 Schema、工单附件授权、用户 CRUD、翻译日志、公告、Env/AES/安全会话、Lumen、20 组运行时配置、Webhook Secret、Bilibili 记录）。按域拆入 `src/controllers/admin/`，原文件保留薄 re-export barrel。 | 待修复（批次 A） |
| `STR-BE-C-02` | `src/controllers/adminController.ts:1974-2817` | 重复样板 / 缺抽象 | 19 组几乎一致的 get/set/delete 三元组（约 780 行），已出现复制漂移（L1973 过期注释）。抽离 `createRuntimeSettingHandlers` 工厂函数，保留各键精确错误文案与响应形状。 | 待修复（批次 A） |
| `STR-BE-C-03` | `adminController.ts:155-212`、`modlistController.ts:27-35`、`shortUrlRoutes.ts:125-134`、`logShare/store.ts:40-54` | 分层违规 / 重复 Schema | `ModlistSettingSchema` 在 `adminController.ts` 与 `modlistController.ts` 重复定义，谁先加载谁生效。迁入 `src/models/` 作为单一真相源。 | 待修复（批次 A） |
| `STR-BE-C-04` | 多控制器/路由直接依赖 `mongoose.connection.readyState` / `ObjectId.isValid` | 分层违规 / 重复校验 | 20+ 处重复 `readyState !== 1` 与 12 处 `ObjectId.isValid`。可先抽离共享辅助或按需收敛。 | 挂起（渐进治理，不扩大本批回归面） |
| `STR-BE-C-05` | `src/controllers/ticketController.ts:1-1499` | 贴近硬顶 God Controller | 正好 1499 行（再加 1 行即破 1500 闸门）。将附件处理（L1285-1499）与通知辅助抽离到独立模块，原文件保留兼容导出。 | 待修复（批次 A） |
| `STR-BE-C-06` | `src/controllers/lotteryController.ts:1-1040` | 大型控制器 | 1040 行（未超 1500）。按 actor 拆分属于后续演进项。 | 挂起（未超硬顶，低优先级） |
| `STR-BE-C-07` | `src/routes/admin/pixelRoutes.ts:1-859` | 路由层内联业务 | 859 行（未超 1500），带依赖注入 `PixelAdminRouterDeps`。 | 挂起（未超硬顶，低优先级） |
| `STR-BE-C-08` | `fbiWantedController.ts`(852)、`ecoEnchantsController.ts`(790)、`totpController.ts`(772)、`accountRiskAdminController.ts`(768) | 接近 800 行软上限 | 均有小幅重复或胖处理器，但均远低于 1500 硬顶。 | 挂起（软上限演进项） |
| `STR-BE-C-09` | `src/routes/emailRoutes.ts:74-75,525` | 重复挂载中间件 | L74-75 已全局 `router.use(authMiddleware)` 与 `adminAuthMiddleware, requireAdminScope`，L525 `/quota` 重复挂了这三者，导致每次请求跑两遍。直接移除 L525 重复项。 | 待修复（批次 A） |

---

## 二、后端服务与模型（`STR-BE-S-*`）

| 编号 | 文件与行号 | 缺陷类型 | 症状/证据与建议改法 | 状态 |
|---|---|---|---|---|
| `STR-BE-S-01` | `src/services/runtimeConfigService.ts:1-3489` | 超大 God Service | 23+ 配置域塞进单一静态类。保留 `runtimeConfigService.ts` 门面（兼容 5 处 `jest.mock` 与 11 处直接导入测试），按域拆入 `src/services/runtimeConfig/`。 | 待修复（批次 A） |
| `STR-BE-S-02` | `src/services/libreChatService.ts:1-2072` | 超大 God Service | 混合 provider 路由、结构化提取、历史双写、轮询、SSE、CRUD、管理端清理。拆入 `src/services/libreChat/`，保留单例门面及测试所需的私有转发方法。 | 待修复（批次 A） |
| `STR-BE-S-03` | `src/services/ecoEnchantsService.ts:1-1990` | 超大 God Service | 混合校验/token、授权流、遥测、管理 CRUD、Webhook。拆入 `src/services/ecoEnchants/`，保留 `ECO_ENCHANTS_PRODUCT_ID` / `verifyEcoEnchantsDownloadToken` 与静态门面。 | 待修复（批次 A） |
| `STR-BE-S-04` | `src/services/dataCollectionService.ts:1-1801` | 超大 God Service | 混合批处理队列、熔断/限流、脱敏/校验、持久化、管理端查询删除。拆入 `src/services/dataCollection/`，保留单例门面。 | 待修复（批次 A） |
| `STR-BE-S-05` | `src/services/ipfsService.ts:1-1619` | 超大 God Service | 混合 SSRF 守卫、上传管线、SVG 清洗、配置读写。拆入 `src/services/ipfs/`，保留静态门面。 | 待修复（批次 A） |
| `STR-BE-S-06` | `src/services/githubBillingService.ts:1-1584` | 超大 God Service | 混合 cURL 解析、智能缓存、单/多配置聚合。拆入 `src/services/githubBilling/`，保留静态门面。 | 待修复（批次 A） |
| `STR-BE-S-07` | `configurationNoticeService.ts:9` ↔ `wsService.ts:17` | 循环依赖 | 双向值导入。提取共享类型/注册回调打破环依赖。 | 待修复（批次 A） |
| `STR-BE-S-08` | `oauthService.ts:24` ↔ `oidcService.ts:6` | 循环依赖 | `oidcService` 仅从 `oauthService` 导入 `buildOAuthIdentityClaims`。将其提取为叶子模块 `src/services/oauthClaims.ts`，`oauthService.ts` 重导出以兼容 `auditServices2Oidc.test.ts` mock。 | 待修复（批次 A） |
| `STR-BE-S-09` | `oauthService.ts`(1492)、`nexaiAuthService.ts`(1462)、`ecoEnchantsOpsService.ts`(1452)、`accountRiskService.ts`(1351)、`smartHumanCheckService.ts`(1279) | 接近 1500 硬顶 | 其中 `accountRiskService.ts` 有 2 个 `readFileSync` 源码扫描测试约束。本批拆出 `oauthClaims.ts` 顺带缓解 `oauthService.ts`，其余保持稳定。 | 部分修复（批次 A） |
| `STR-BE-S-10` | `src/models/ecoEnchantsModel.ts:1-696+` | 过度聚合模型文件 | 16 个 Mongoose model 同处一文件（含 4 个 TTL 索引）。拆分 risk 低但非 CI 红线。 | 挂起（低优先级） |
| `STR-BE-S-11` | `slicing-and-softdelete-baseline.json` | 治理基线卫生 | `ecoEnchantsService.ts:737`（幂等占位回滚）、`githubBillingService.ts:805,1163,1178,1336,1344`（缓存驱逐与配置键清理）属于非用户数据瞬时删，可加 `// soft-delete-exempt:` 并随 `--update`（或精准更新基线）收紧。 | 待修复（批次 A） |

---

## 三、前端核心与架构（`STR-FE-A-*`）

| 编号 | 文件与行号 | 缺陷类型 | 症状/证据与建议改法 | 状态 |
|---|---|---|---|---|
| `STR-FE-A-01` | `frontend/src/App.tsx:1-1936` | God Shell | 混合路由表、meta、粒子/水印/错误边界、Clarity、TOTP 弹窗、公告弹窗。拆入 `frontend/src/app/`（`routeConfig.ts`、`AppOverlays.tsx`、`AppShells.tsx`、`useAnnouncementModal.ts`、`useClarityAnalytics.ts`、`useTotpModal.ts`）；**保留 `<Route path="..." renderAdminRoute(` 在 `App.tsx`** 以满足 `adminOnlyFeatures.test.ts` 的 `readFileSync` 断言。 | 待修复（批次 B） |
| `STR-FE-A-02` | `frontend/src/utils/integrityCheck.ts:1-2821` | God Class + 重复/死代码 | 豁免列表重复且漂移、警告弹窗 DOM 代码完全重复、注释掉的死方法、未调用的 `uninstallNetworkMonitoring`。拆入 `frontend/src/utils/integrity/`，保留 `integrityCheck.ts` 薄门面。 | 待修复（批次 B） |
| `STR-FE-A-03` | `frontend/src/main.tsx:51-687` | 死代码膨胀入口 | `runDangerousExtensionCheck` 全仓零调用方（约 635 行）。移至 `frontend/src/utils/dangerousExtensionCheck.ts` 或清理入口，让 `main.tsx` 恢复 ~50 行纯净引导。 | 待修复（批次 B） |
| `STR-FE-A-04` | `frontend/src/hooks/useFingerprintRequest.ts:68,141` | 裸 `fetch` 调 `/api/admin` | 绕过 `api` / `secureFetch`，缺失 `x-verification-token` 与统一拦截。改为 `secureFetch`。 | 待修复（批次 C） |
| `STR-FE-A-05` | `useTts.ts`、`api/turnstile.ts`、`api/fbi.ts`、`api/lottery.ts:17` | 碎片化 HTTP 客户端 / 死导入 | 本批先修复 `lottery.ts:17` 未使用重复导入 `namedGetApiBaseUrl`；`useTts`/`turnstile`/`fbi` 全面迁移涉及运行时行为变化，挂起或另批处理。 | 部分修复（批次 C） |
| `STR-FE-A-06` | `api/api.ts:12`、`api/secureFetch.ts:1`、`api/cdict.ts:2-3` | 分层倒置 | `api/` 反向导入 `hooks/useSecuritySession` 与 `components/translate/*`。无运行时环依赖。 | 挂起（低风险演进项） |
| `STR-FE-A-07` | `api/cdks.ts`、`resources.ts`、`imageData.ts`、`passkey.ts`、`ticketInsights.ts` | 冗余 `getApiBaseUrl()` 前缀 | `api` 已配 `baseURL`，属轻微不一致。 | 挂起（低优先级） |
| `STR-FE-A-08` | `navConfig.ts`(932)、`ticketApi.ts`(586) 等 | 较长配置/API 模块 | 均远低于 1500 硬顶。 | 挂起（低优先级） |

---

## 四、前端组件与设计语言（`STR-FE-C-*`）

| 编号 | 文件与行号 | 缺陷类型 | 症状/证据与建议改法 | 状态 |
|---|---|---|---|---|
| `STR-FE-C-01` | `frontend/src/components/CDKStoreManager.tsx:1-2085` | God Component | 提取 `localDateTime` 与 3 个 Modal（`ImportCDKModal`、`GenerateCDKModal`、`EditCDKModal`）到 `components/cdk-store/`，保留默认导出与 `auditDesignP3P7P10.test.tsx` 兼容。 | 待修复（批次 B） |
| `STR-FE-C-02` | `frontend/src/components/LogShare.tsx:1-1945` | God Component + 20 处圆角漂移 | 提取 `logShareCrypto.ts` 与 3 个 Portal 弹窗到 `components/log-share/`，并将 20 处 `rounded-xl`/`rounded-lg` 收敛为 `rounded-2xl`。 | 待修复（批次 B/C） |
| `STR-FE-C-03` | `frontend/src/components/TicketSystem.tsx:1-1942` | God Component | 提取类型/辅助函数（L86-195）与左侧列表面板（L1354-1577）到已有的 `components/ticket/`。 | 待修复（批次 B） |
| `STR-FE-C-04` | `frontend/src/components/UserProfile.tsx:1-1930` | God Component | 提取侧栏（L1606-1930）及辅助段到已有的 `components/user-profile/`，保留 `UserProfileProps` 导出。 | 待修复（批次 B） |
| `STR-FE-C-05` | `frontend/src/components/LibreChatPage.tsx:1-1842` | God Component | 提取 `libreChatUtils.ts`（L59-249）与弹窗/工具栏到 `components/libre-chat/`。 | 待修复（批次 B） |
| `STR-FE-C-06` | `frontend/src/components/ImageUploadPage.tsx:1-1749` | God Component | 提取 IndexedDB 存储层、加解密与校验辅助（L46-366）到 `components/image-upload/`。 | 待修复（批次 B） |
| `STR-FE-C-07` | `frontend/src/components/RuntimeConfigSections.tsx:1-1668` | God Component | 提取 `types.ts`、`SectionPrimitives.tsx` 与 1-2 个大配置段到 `components/runtime-config/`。 | 待修复（批次 B） |
| `STR-FE-C-08` | `frontend/src/components/EmailSender.tsx:1-1583` | God Component | 提取类型/`htmlTemplates`/纯函数（L28-138）与模板预览/治理 tab 到 `components/email-sender/`，严格保留 `iframe sandbox` 属性以通过 `auditDesignP8EmailPreview.test.tsx`。 | 待修复（批次 B） |
| `STR-FE-C-09` | `frontend/src/components/CommandManager.tsx:1-1580` | God Component | 将内联在组件体内的 230 行纯资源分析/格式化函数与类型移入已有的 `components/CommandManager/resourceAnalyzers.ts`。 | 待修复（批次 B） |
| `STR-FE-C-10` | `frontend/src/components/CaseConverter.tsx:1-1564` | God Component | 提取图标/配色映射与 303 行 `t` 字典（L77-185, L231-533）到 `components/case-converter/caseConverterConfig.ts`，保留 `export { CaseConverter }`。 | 待修复（批次 B） |
| `STR-FE-C-11` | `frontend-design-language-baseline.json` | 过期基线 | `second-brand-color-literal` 实际 0 命中，基线 1 → 0。 | 待修复（批次 C） |
| `STR-FE-C-12` | `PolicyDataInventoryPanel.tsx:112` | 禁用色相 | `text-indigo-600` → `text-sky-600`，基线 `palette-forbidden-hue` 1 → 0。 | 待修复（批次 C） |
| `STR-FE-C-13` | `admin/crash-reports/constants.ts:18` | 语义色漂移 | `red-*` → `rose-*`，基线 `semantic-color-drift` 19 → 0。 | 待修复（批次 C） |
| `STR-FE-C-14` | `XiaohongshuDemo.tsx:498-842` | 次级 UI-kit token | 18 处 `--text-primary`/`--text-secondary` CSS 变量替换为明确色阶/无冲突变量名，基线 `second-ui-kit-token` 18 → 0。 | 待修复（批次 C） |
| `STR-FE-C-15` | `LogShare.tsx`(20)、`BilibiliDataAdmin.tsx`(4)、`ClientTelemetryManager.tsx`(2)、`LibreChatAdminPage.tsx`(1) | 圆角越阶 | 统一改为 `rounded-2xl`，基线 `off-scale-radius` 47 → 20。 | 待修复（批次 C） |
| `STR-FE-C-16` | `frontend/src/components/TamperDetectionDemo.tsx:295` | 裸 `fetch` 调 `/api/tamper/admin/summary` | 同文件 L315/L342 已用 `signedFetch`，L295 改为 `signedFetch`。 | 待修复（批次 C） |
| `STR-FE-C-17` | `AdminGuard.tsx:37`、`MobileNav.tsx:166`、`UserProfile.tsx:599`、`profileHelpers.ts` | 自助/自检端点裸 `fetch` | 当前均在 `adminSecurityGate.ts` 放行表内，风险低。 | 挂起（低优先级） |

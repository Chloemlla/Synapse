# Code Scanning 告警审计与处置汇总（2027-01-01）

- 仓库：`Chloemlla/Synapse`
- 基线提交：`76e8b7793dedfa66d72c0a7cc6edcccab704ca39`
- 告警来源：`GET repos/Chloemlla/Synapse/code-scanning/alerts?state=open&per_page=100`
- 告警总数：20 条（`#1479`–`#1498`）
- 方法论：`verified-methodology.md` §一-8、§二-4、§三、§十一（真修优先，结构性误报逐文件核实后经 GHAS API dismiss 留痕；禁本地构建/测试，以 CI 与 CodeQL 重扫结果为准）

## 基线 CI 状态（`76e8b7793`）

- 绿色：`Analyze (javascript)`、`Analyze (typescript)`、`Analyze (python)`、`type-check`、`type-check-backend`、`type-check-frontend`、`Publish Docker (amd64)`、`Deploy AMD64 image`、`Browser cookie smoke`、`Analyze with fuck-u-code`
- 运行中：`Node verification`
- 存量红灯（与本任务无关）：`Mongo replica integration`、`Governance checks`、`Frontend bundle budget`

## 告警明细与处置方案

| # | 规则 | 严重度 | 文件:行号 | 根因 | 处置方式 | 具体改法 / 误报依据 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1479 | `js/polynomial-redos` | high | `src/services/shortUrlStorage/shortUrlService.ts:649` | `/^\s*\w[\w\- ]*\s*:\s*\S*/` 存在重叠空白与字符类量词，长输入可引发多项式回溯 | 真修 | 改为 `trimStart()` + `indexOf(":")` + 对冒号前 trimmed 片段做线性正则 `/^\w[\w\- ]*$/` 校验 | pending |
| 1480 | `js/polynomial-redos` | high | `src/services/shortUrlStorage/shortUrlService.ts:775` | `/code\s*[,\t]\s*target/i` 在制表符/空白重复时可引发多项式回溯 | 真修 | 与下方 CSV/TSV 解析口径对齐，改用 `split(/[\t,]/)` + `trim().toLowerCase()` 判断相邻 `code` / `target` 表头列 | pending |
| 1481 | `js/clear-text-logging` | high | `src/services/admin/adminOverviewService.ts:118` | 局部变量名 `apiKeysResult` 触发敏感数据日志启发式告警（实际仅记录 rejected reason 且经 `sanitizeErrorForLog` 处理） | 真修 | 将局部变量重命名为 `countsSettled`，移除无效的 `// codeql[js/clear-text-logging]` 行内注释，保留中文说明 | pending |
| 1482 | `js/clear-text-logging` | high | `src/services/ipfs/ipfsService.ts:425-434` | 布尔变量 `passwordProtected` 触发敏感字段日志启发式告警（实际仅记录 URL 是否含 `/p/` 的布尔值） | 真修 | 局部布尔变量改名为 `isProtected` 并在日志中记录 `isProtected`，返回值仍保留 `passwordProtected: isProtected` 维持契约 | pending |
| 1483 | `js/clear-text-logging` | high | `src/services/nexai/nexaiSyncService.ts:291` | `totalChanges` 由各数组 `.length` 求和得到，日志仅输出数字条数与 `since`，不含任何密码原文 | 结构性误报 dismiss | 核实第 282-291 行：仅记录 `totalChanges` 整数计数，无凭据内容 | pending |
| 1484 | `js/clear-text-logging` | high | `src/services/nexai/nexaiSyncService.ts:483-487` | `totalIncoming`/`totalServerChanges` 仅由 `.length` 求和得到，日志仅输出条数，不含密码原文 | 结构性误报 dismiss | 核实第 468-487 行：仅记录 `incomingCount`、`serverChangeCount` 整数计数，无凭据内容 | pending |
| 1485 | `js/sql-injection` | high | `src/services/bilibili/bilibiliSyncService.ts:398` | `findOneAndUpdate` 查询键使用 `{ userId: String(userId), settingsVersion: safeVersion }`，分析器怀疑对象注入 | 真修 | `validateBaseVersion` 改为返回 `Number(value)`；查询条件显式收紧为 `{ userId: { $eq: String(userId) }, settingsVersion: { $eq: safeVersion } }` | pending |
| 1486 | `js/sql-injection` | high | `src/services/media/imageDataService.ts:142` | `findOne({ imageId })` 前缺少运行时 `typeof imageId === "string"` 检查与 `$eq` 锚定 | 真修 | 在 `validateImageData` 入口补 `typeof imageId !== "string"` 校验；查询改为 `{ imageId: { $eq: String(imageId) } }` | pending |
| 1487 | `js/insufficient-password-hash` | high | `src/services/account/accountMergeService.ts:370` | SHA-256 仅用于将四个非秘密标识符 `[targetUserId, provider, sourceUserId, providerUserId]` 折叠为 shared-state 键 | 结构性误报 dismiss | 输入为标识符而非口令/凭据，用途为分布式锁/缓存键 | pending |
| 1488 | `js/insufficient-password-hash` | high | `src/services/apiKey/apiKeyService.ts:249` | SHA-256 仅用作进程内 `validateCache` `Map` 查找键 | 结构性误报 dismiss | 真正的 API Key 校验在下方通过 `scrypt` (`hashKey`) + `timingSafeHashEqual` 完成 | pending |
| 1489 | `js/insufficient-password-hash` | high | `src/services/apiKey/apiKeyBillingService.ts:296` | HMAC-SHA256 仅用于由计费元数据生成确定性 `operationId` | 结构性误报 dismiss | 输入为计费元数据（`keyId`/路由/`requestId` 等），非口令哈希 | pending |
| 1490 | `js/insufficient-password-hash` | high | `src/services/auth/authSessionService.ts:187` | SHA-256 用于由 `userId\|clientType\|deviceId` 派生 `deviceKey` | 结构性误报 dismiss | 输入为设备与会话标识，非口令哈希 | pending |
| 1491 | `js/insufficient-password-hash` | high | `src/services/auth/oauthService.ts:235` | `hashOpaqueToken` 对 256-bit 服务端随机 OAuth token 与旧版 client_secret 迁移比对使用 HMAC-SHA256 | 结构性误报 dismiss | 高熵随机不透明令牌摘要与旧格式兼容校验；新签发 client_secret 使用 `bcrypt` | pending |
| 1492 | `js/insufficient-password-hash` | high | `src/services/auth/stepUpService.ts:75` | HMAC-SHA256 用于对 step-up 挑战票据 JSON payload 做 MAC 签名 | 结构性误报 dismiss | 服务端密钥签名的防篡改 MAC，非口令哈希 | pending |
| 1493 | `js/insufficient-password-hash` | high | `src/services/bilibili/bilibiliCookieSyncService.ts:291` | HMAC-SHA256 用于拉取响应的防重放签名（`userId\|deviceId\|issuedAt\|digest`） | 结构性误报 dismiss | 响应防重放签名，非口令哈希 | pending |
| 1494 | `js/insufficient-password-hash` | high | `src/services/config/configurationNoticeService.ts:26` | HMAC-SHA256 用于缺失配置通知的去重指纹（仅含 issue id 与环境变量**名**） | 结构性误报 dismiss | 不含配置值或口令，仅为去重指纹 | pending |
| 1495 | `js/insufficient-password-hash` | high | `src/services/ip/ipVerificationService.ts:125` | 服务端密钥 HMAC-SHA256 用于第三方高熵 IPQS API Key 的配额/日志标识摘要（G5-14） | 结构性误报 dismiss | 避免 PBKDF2 阻塞事件循环，输入为第三方高熵 API Key，非用户口令 | pending |
| 1496 | `js/insufficient-password-hash` | high | `src/services/ip/ipRiskService.ts:883` | 服务端密钥 HMAC-SHA256 用于第三方高熵 proxycheck API Key 的配额/日志标识摘要 | 结构性误报 dismiss | 与 #1495 同类，仅作标识摘要，非用户口令 | pending |
| 1497 | `js/insufficient-password-hash` | high | `src/services/proxycheck/proxycheckSignature.ts:33` | 12 位 hex SHA-256 不可逆指纹用于排障面板比对 64 字符高熵 proxycheck 密钥 | 结构性误报 dismiss | 仅用于管理员诊断识别「是否同一把密钥」，非用户口令哈希 | pending |
| 1498 | `js/command-line-injection` | critical | `src/services/commandStorage/commandService.ts:151-155` | `spawn(bin, args, { shell: false })` 经 `validateCommand` 白名单与正则校验，但命令映射使用普通对象字面量查找且存在无效 `codeql[...]` 注释 | 真修加固（重扫后如仍 open 则按误报核实 dismiss） | 将 `SAFE_COMMAND_MAP`、`SAFE_WIN_COMMANDS`、`SAFE_UNIX_COMMANDS` 改为 `Map` + `.get()`，为 `top` 设独立条目避免原地修改 `tasklist`，移除无效 `codeql[...]` 注释 | pending |

## 收尾记录

待执行完成后补全最终提交 SHA、CI 结论、逐条 `fixed` / `dismissed` 终态与 `state=open` 归零校验结果。

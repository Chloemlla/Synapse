# B 站登录态跨设备同步（部署与联调）

把「主设备已登录的 B 站 Cookie」加密托管在 Synapse，由配套 Chrome 扩展在新设备上解密注入。
本文写部署方需要做的事；代码入口见文末对照表。

> 安全边界：所有 Cookie 只以 AES-256-GCM 密文落在 `bilibili_cookie_vaults`，子密钥由主密钥
> `AES_KEY` 经 HKDF-SHA256（用途标签 `bilibili-cookie-sync`）派生。明文只出现在扩展的
> `/fetch` 响应里，响应带 `no-store`；审计只记条数与脱敏 UID。

## 1. 生成扩展密钥（固定扩展 ID）

```bash
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out synapse-extension.pem
openssl pkey -in synapse-extension.pem -pubout -outform DER | base64 -w0
```

- 第二行的输出 = `BILIBILI_EXTENSION_PUBLIC_KEY`（写进 `manifest.key`）。
- `synapse-extension.pem` 是**私钥**：只在需要给扩展签名分发时使用，不入库、不给他人。
- 扩展 ID 由公钥派生，换公钥 = 换 ID，OAuth 回调地址必须一起改。

计算扩展 ID（可选，用于核对回调白名单）：

```bash
# Chrome 用 sha256(公钥 DER) 前 16 字节按 a-p 映射成 id
node -e "const c=require('crypto');const d=Buffer.from(process.argv[1],'base64');const h=c.createHash('sha256').update(d).digest('hex').slice(0,32);console.log([...h].map(x=>String.fromCharCode(97+parseInt(x,16))).join(''))" "<公钥 base64>"
```

## 2. 在管理后台配置

### 2.1 OAuth 客户端

「管理后台 → OAuth 管理 → 新建客户端」：

| 字段 | 值 |
| --- | --- |
| 类型 | `public`（授权码 + PKCE，无 client_secret） |
| 回调地址 | `https://<扩展ID>.chromiumapp.org/` |
| allowedScopes | `openid`、`profile`、`bilibili-cookie-sync` |

### 2.2 运行时配置（env-manager）

「管理后台 → 环境变量 → **B 站登录态同步扩展**」分区，三项：

| 键 | 必填 | 说明 |
| --- | --- | --- |
| `BILIBILI_EXTENSION_PUBLIC_KEY` | 是 | 第 1 步生成的公钥 base64 |
| `BILIBILI_EXTENSION_CLIENT_ID` | 是 | 2.1 创建的客户端 ID |
| `BILIBILI_EXTENSION_BASE_URL` | 否 | 站点公网地址；留空回落到 `BASE_URL` |

保存即写入运行时 `process.env`（同时落到 env 存储），**无需重启**：下载接口在请求时读这三个键。
缺少公钥、客户端 ID，或没有可用站点地址时 `/api/bilibili-cookie-sync/extension/download` 返回 503 `BILIBILI_EXTENSION_NOT_CONFIGURED`，
工作台会提示「尚未配置」——刻意 fail-closed，避免发出一个装上也连不上的包。

#### Docker 自动部署的持久配置

未持久化挂载 `/app/data` 时，后台保存的 `env.admin.json` 会随容器重建而消失。已经安装的扩展即使能打开授权页，换 token 时也会因为服务端丢了对应的扩展公钥而被 CORS 拒绝。

用 `scripts/deploy_image.js` 部署时，可在部署主机的 `/srv/<容器名>/bilibili-extension.json`（建议 `0600`）设置 `publicKey`、`clientId` 和可选的 `baseUrl`。该文件只放扩展公开配置，不放私钥。脚本在替换容器前校验文件，并用它覆盖旧容器继承的这三个环境变量；未提供 `baseUrl` 时回落到应用的 `BASE_URL`。文件缺失则沿用原来的环境变量继承方式。

保留原安装包的 `manifest.json` 中的 `key` 和 `config.js` 中的 `clientId`，现有用户无需重装或更换 OAuth 回调。有持久卷的部署也可以继续单独使用 env-manager；运行时保存的覆盖值优先于容器启动环境。

### 2.3 功能同意门禁

`bilibili-cookie-sync` 已在 `src/config/featureConsent.ts` 注册为 `account-credential` 类：
用户首次上传/拉取会收到 `403 POLICY_CONSENT_REQUIRED`，工作台据此弹出同意清单，同意后自动续跑。
不需要额外开关。

## 3. 安装与联调

1. 打开 `/bilibili-sync`，登录后点「下载扩展」，得到 `synapse-bilibili-sync.zip`；
2. 解压到任意目录，`chrome://extensions/` → 开启开发者模式 → 「加载已解压的扩展程序」；
3. 点扩展图标 →「通过 Synapse 账号授权登录」：
   - 弹出 Synapse 授权页（`/oauth/authorize`），scope 含 `bilibili-cookie-sync`；
   - 回调后扩展保存 access/refresh token，并开始 5 分钟一次心跳；
4. 主设备（已登录 B 站）点「提取并同步至 Synapse」；
5. 新设备点「一键注入 B 站登录态」→ 清空旧 Cookie → 逐条写入 → 自动刷新 B 站标签页；
6. 回到 `/bilibili-sync`，在「已授权设备」里能看到两台设备；随时可踢出。

本地不部署也能打包（无 key、无 client，只用于确认 Chrome 能加载）：

```bash
node scripts/build-bilibili-extension.mjs --out dist/synapse-bilibili-sync.zip
BILIBILI_EXTENSION_PUBLIC_KEY="$(cat key.b64)" BILIBILI_EXTENSION_CLIENT_ID=syn_client_x \
BILIBILI_EXTENSION_BASE_URL=https://chloemlla.com \
node scripts/build-bilibili-extension.mjs --out dist/synapse-bilibili-sync.zip
```

## 4. 排障

| 症状 | 先看 |
| --- | --- |
| 下载返回 503 | env-manager 分区的「已配置」状态；公钥和客户端 ID 是否已配置，站点地址是否有可用的回落值 |
| 授权页 400 `invalid_request` | 回调地址是否与 `https://<扩展ID>.chromiumapp.org/` 完全一致；PKCE 未开启（public 客户端强制 S256） |
| 授权同意后换 token 报 CORS | 确认容器重建后仍有与安装包一致的扩展公钥；检查上面的 Docker 持久配置 |
| 扩展装不上：`Value 'key' is missing or invalid` | 安装包里的 key 必须是非空合法 base64；服务端打包在无公钥时省略该键（已修） |
| 注入后 B 站仍未登录 | 云端副本是否 `status=destroyed`（软删）或全部 Cookie 已过期；看 `/bilibili-sync` 状态卡 |
| 设备被踢后仍能拉取 | 不应发生：吊销同时把 OAuth token 与该 token 建的会话一起作废；检查 `bilibili_sync_devices.status` |

## 5. 代码对照

| 层 | 文件 |
| --- | --- |
| 模型 | `src/models/bilibiliCookieVaultModel.ts`、`src/models/bilibiliSyncDeviceModel.ts` |
| 服务 | `src/services/bilibiliCookieSyncService.ts`（加解密/设备/吊销）、`src/services/bilibiliExtensionBundle.ts`（打包） |
| 控制器/路由 | `src/controllers/bilibiliCookieSyncController.ts`、`src/routes/bilibiliCookieSyncRoutes.ts` |
| 管理端 | `src/routes/admin/bilibiliCookieSyncAdmin.ts`（脱敏统计）、`frontend/src/components/BilibiliSyncDeviceStatsPanel.tsx` |
| 前端 | `frontend/src/components/BilibiliSyncPage.tsx`、`frontend/src/api/bilibiliCookieSync.ts`、`frontend/src/components/env-manager/BilibiliExtensionConfigSection.tsx` |
| 扩展 | `extension/bilibili-sync/`（manifest / popup / background / config 占位） |
| 密钥 | `src/config/keyDerivation.ts` 的 `KL.BILIBILI_COOKIE_SYNC` / `KL.BILIBILI_COOKIE_SYNC_SIGN` |

## 6. 数据保留

- 用户「清空云端登录态」= 软删除（`deletedAt` 置位，密文保留），读路径一律带 `deletedAt: null`；
  重新上传会把标记清回 null。
- 删号级联：`bilibili_cookie_vaults` / `bilibili_sync_devices` 已登记进
  `USER_CASCADE_COLLECTIONS`，并在 `SOFT_DELETE_MANAGED_COLLECTIONS` 中。
- 账号数据导出包含脱敏摘要与设备清单，不含 Cookie 密文。

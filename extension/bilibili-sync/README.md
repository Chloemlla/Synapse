# Synapse B 站登录态同步扩展（Manifest V3）

这份源码**不要手工打包分发**：正确路径是在 Synapse 网页工作台 `/bilibili-sync` 点「下载扩展」，
服务端会读取本目录、注入部署方配置后生成 zip：

| 注入项 | 来源 | 作用 |
| --- | --- | --- |
| `manifest.json` 的 `key` | `BILIBILI_EXTENSION_PUBLIC_KEY` | 固定扩展 ID，匹配 OAuth 回调 `https://<EXTENSION_ID>.chromiumapp.org/` |
| `config.js` 的 `baseUrl` | `BILIBILI_EXTENSION_BASE_URL` 或 `BASE_URL` | 扩展请求的 Synapse 地址 |
| `config.js` 的 `clientId` | `BILIBILI_EXTENSION_CLIENT_ID` | OAuth public client（PKCE） |

## 生成固定的扩展 key

```bash
# PKCS#8 私钥 + DER 公钥；manifest 里用的是公钥的 base64 单行形式
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out synapse-extension.pem
openssl pkey -in synapse-extension.pem -pubout -outform DER | base64 -w0
```

把最后一行输出设为 `BILIBILI_EXTENSION_PUBLIC_KEY`。**私钥不要上传仓库、不要给任何人**：
它只用于你本地给扩展签名（Web Store 或企业策略分发）；从 Synapse 下载的 zip 里只有公钥。

## 安装（开发者模式）

1. 打开 `chrome://extensions/`；
2. 右上角开启「开发者模式」；
3. 把下载的 zip 解压后拖入页面，或点「加载已解压的扩展程序」选择解压目录；
4. 点扩展图标 → 「通过 Synapse 账号授权登录」。

Chrome 不接受直接拖入 zip，需要先解压——这是浏览器限制，不是安装包的问题。

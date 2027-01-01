import type { OAuthScopeDefinition } from "./oauthService";

/**
 * utility 类 OAuth 作用域（B 站相关的两套数据）。
 *
 * 为什么单独成文件：`oauthService.ts` 已到 1500 行治理上限且只允许「不再增长」，
 * 而新增作用域不该靠压缩既有代码来挤位置。作用域只是声明，放在这里不引入循环依赖
 * （本文件只 `import type`，运行期没有反向依赖）。
 *
 * `bilibili:sync` 与 `bilibili-cookie-sync` 刻意分成两个 scope：前者是 PiliPlus 的搜索记录/
 * 设置，后者能读到解密后的登录 Cookie —— 授权页上用户可以只开其中一个。
 */
export const bilibiliSyncScopeDefinition: OAuthScopeDefinition = {
  key: "bilibili:sync",
  label: "PiliPlus 设置同步",
  description: "读取和更新当前账号绑定的 PiliPlus 搜索记录与安全设置。",
  category: "utility",
  endpoints: ["/api/bilibili-sync/*"],
  identityScope: false,
};

export const bilibiliCookieSyncScopeDefinition: OAuthScopeDefinition = {
  key: "bilibili-cookie-sync",
  label: "B 站登录态跨设备同步",
  description: "读取当前账号托管在 Synapse 的 B 站登录态，并登记/心跳同步设备；不会读取或修改 Synapse 密码。",
  category: "utility",
  endpoints: ["/api/bilibili-cookie-sync/*"],
  identityScope: false,
};

# M1-BEA-03 微信登录与会话契约


小程序接口均位于 `/api/v1`，请求与响应采用 [公共信封](api-contract.md)。不要求手机号绑定。

| 方法 | 路径                 | 请求                                       | 成功 data                              |
| ---- | -------------------- | ------------------------------------------ | -------------------------------------- |
| POST | `/auth/wechat-login` | `{ "code": "wx.login 返回的一次性 code" }` | `AuthTokens`                           |
| POST | `/auth/refresh`      | `{ "refreshToken": "上次返回的 token" }`   | `AuthTokens`                           |
| POST | `/auth/logout`       | `Authorization: Bearer <accessToken>`      | `{ "id": "uuid", "status": "ACTIVE" }` |
| GET  | `/auth/me`           | `Authorization: Bearer <accessToken>`      | `{ "id": "uuid", "status": "ACTIVE" }` |

`AuthTokens` 结构：

```json
{
  "accessToken": "<不透明令牌>",
  "refreshToken": "<不透明令牌>",
  "accessExpiresAt": "2026-11-13T06:15:00.000Z",
  "refreshExpiresAt": "2026-12-13T06:00:00.000Z",
  "user": { "id": "<uuid>", "status": "ACTIVE" }
}
```

access token 有效期 15 分钟，refresh token 有效期 30 天；刷新时两个令牌均轮换，旧令牌立即失效。`SESSION_INVALID` 时重新登录。刷新并发仅有一个请求成功，前端应串行化刷新并共享结果。用户主动退出只注销当前会话。禁用账号在同一事务内撤销全部会话；恢复账号状态后旧令牌仍失效。

**多端会话上限（2026-12-17 产品确认）**：同一用户最多保留 **3** 个未撤销且 refresh 未过期的会话。第 4 次及以后 `wechat-login` 成功时，在同一事务内按 `createdAt ASC, id ASC` 撤销最旧超额会话，保留含本次新建在内的最新 3 个；被撤销会话的 access/refresh 立即 `SESSION_INVALID`。logout 仍只撤当前会话。

微信 code 只允许使用一次，即使微信接口不可用，也必须用新的 `wx.login` code 重试。服务端只持久化 code 和 token 的带密钥哈希；不会返回微信 `session_key`。`AUTH_TOKEN_PEPPER` 应保持稳定并由密钥管理系统注入，轮换该密钥会使现有会话失效。

生产环境必须配置 `WECHAT_APP_ID`、`WECHAT_APP_SECRET` 与至少 32 字符的 `AUTH_TOKEN_PEPPER`。无真实微信凭证时，可进行本地模拟提供方的集成测试，微信真机登录待联调。

# M2-BE-05 邀请载体契约 v1（待联调）


本卡复用 M2-BE-04 的邀请及加入规则，不创建第二种加入权限。创建者在每个载体请求体传入创建邀请时收到的 43 字符 `code`；服务端验证 `inviteId`、code 哈希、创建者身份、目标状态、撤销/过期/次数后再生成。明文 code 不存库、不进入普通日志或 Outbox。所有路径要求 access token，响应使用公共信封、requestId 和严格 DTO；限流见 OpenAPI。

| 方法 | 路径 | 响应 |
| --- | --- | --- |
| POST | `/api/v1/invites/:id/carriers/card` | 微信分享卡片 `title`、`path`、`expiresAt` |
| POST | `/api/v1/invites/:id/carriers/url-link` | 微信 `urlLink`、邀请到期时间；Redis 复用已生成链接 |
| POST | `/api/v1/invites/:id/carriers/mini-code` | 小程序码临时 `assetPath`、素材到期时间 |
| POST | `/api/v1/invites/:id/carriers/poster` | Canvas 海报尺寸、标题、文案及二维码 `qrAssetPath` |
| GET | `/api/v1/invites/assets/:assetId` | 仅创建者可下载的临时 PNG，`Cache-Control: private, no-store` |
| POST | `/api/v1/invites/resolve-scene` | 扫码场景别名解析为原邀请摘要 |
| POST | `/api/v1/invites/join-scene` | 按原邀请事务与幂等规则加入或申请 |

卡片路径为 `pages/invite/index?c=<code>&ch=<channelId>`；URL Link 指向同一页面，微信 Link 失效时间不晚于邀请。小程序码 `scene` 使用 22 字符高熵别名，数据库仅存其 SHA-256 哈希；扫码前端取得 scene 后调用 `resolve-scene`，登录后可继续 `join-scene`。别名仍受目标用户、撤销、到期、次数和对象权限约束。前端不得把 code 或 scene 写入日志。M2-BE-06 的渠道标识不改变邀请身份；旧路径仍受理并归入未归因。

PNG 由微信接口返回，服务端验证 PNG 签名和最大 1 MB；在 Redis 以随机素材 ID 保存至多 10 分钟，并再次核验创建者与邀请有效性。素材不可公开缓存。海报由 M2-FE-05 在客户端 Canvas 合成，本 API 不保存成品海报。微信凭证不存在、超时、限流或凭证刷新失败返回 `WECHAT_SHARE_UNAVAILABLE` (503)；明确配置/页面错误返回 `WECHAT_SHARE_REJECTED` (409)。卡片配置不调用微信；URL Link 和小程序码需要真实凭证。

配置：`INVITE_PAGE_PATH`（默认 `pages/invite/index`，必须与已发布小程序页面一致）和 `WECHAT_SHARE_ENV_VERSION`（release/trial/develop，默认 release）。使用现有 `WECHAT_APP_ID`、`WECHAT_APP_SECRET`、Redis 配置。微信客户端凭证在进程内提前 120 秒刷新；失效码只重试一次。URL Link 首次生成后缓存至多 24 小时，二维码只短期保存；Redis 故障返回 503，调用方重新请求生成。无新增 Outbox 事件或队列；载体生成不会在业务事务提交前调用外部接口。

官方接口：[URL Link](https://developers.weixin.qq.com/miniprogram/dev/OpenApiDoc/qrcode-link/url-link/generateUrlLink.html)、[不限制的小程序码](https://developers.weixin.qq.com/miniprogram/dev/OpenApiDoc/qrcode-link/qr-code/getUnlimitedQRCode.html)。这两个微信页面在本环境无法直接读取，真实云联调必须复核接口参数、资质、页面路径和有效期规则。

M2-BE-06 兼容补充：载体请求可选 `channelCode`，响应增加 `channelId`；卡片/URL Link 增加 `ch` 参数，小程序码 scene 映射渠道。详见 `docs/invite-analytics-contract.md`。

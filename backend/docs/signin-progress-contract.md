# M4-BE-07 签到进度契约

> 2026-12-21：签到进度 HTTP 和 WebSocket gateway 已卸载，不再订阅签到进度；下文仅为历史契约。历史 Outbox 消费兼容保留。见 [关闭契约](retired-features-contract.md)。

进度以 PostgreSQL 的 `activity_members`、`group_members`、`users` 和 `signin_records` 为唯一数据来源；Redis/WebSocket 只加速通知。应签名单定义为查询时仍为 ACTIVE 的活动成员，群活动还要求群及群成员 ACTIVE，用户账号也须 ACTIVE。已签是应签名单中存在该场次签到记录的成员；未签 = 应签 − 已签。成员退出/移除后不再计入当前应签名单，历史签到记录保留。完成率为已签/应签 ×100，四舍五入到两位小数，应签为 0 时为 0。关闭或结束场次仍可读最终进度。

## HTTP 轮询

- `GET /api/v1/checkin-sessions/:id/progress`：Bearer，只有当前活动发起人且仍为有效活动/群成员可读；返回 `sessionId/status/expected/signed/unsigned/completionRate/updatedAt`。`updatedAt` 是本次计算时间，不是投影更新时间。推荐 5–10 秒轮询，断线后立即调用一次。
- `GET /api/v1/checkin-sessions/:id/members?page=1&pageSize=20&status=ALL|SIGNED|UNSIGNED`：同一权限；`page>=1`、`pageSize=1..100`；返回 `items/total/page/pageSize`。成员项只含 `userId/nickname/status/signedAt/source`，不含手机号、openid 或扫码令牌。按加入时间、userId 稳定排序。

无效 UUID/分页/枚举为 400 `VALIDATION_FAILED`；未登录为 401 `SESSION_INVALID`；非发起人或成员资格失效为 404 `RESOURCE_NOT_FOUND`。服务端对象级鉴权与 WebSocket 一致。HTTP 数据直接从原始记录重算，不依赖 Worker、Redis 或客户端本地计数。

## WebSocket

原生 WebSocket 路径 `/api/v1/ws/signin`，与 API 同域同端口，生产使用 WSS。连接后 10 秒内发送 `{"type":"auth","token":"<accessToken>"}`，收到 `{"type":"authenticated"}` 后发送 `{"type":"subscribe","sessionId":"<uuid>"}`。服务端验证当前登录会话和发起人权限，返回 `{"type":"subscribed","sessionId":"<uuid>","data":<progress>}`。每连接最多订阅 20 场；取消订阅发送 `{"type":"unsubscribe","sessionId":"<uuid>"}`。签到或关闭场次后推送 `{"type":"progress","sessionId":"<uuid>","eventId":"<uuid>","data":<progress>}`。异常返回 `{"type":"error","code":"SESSION_INVALID|RESOURCE_NOT_FOUND|VALIDATION_FAILED"}`。令牌只放在认证消息中，不能写入 URL 查询参数或普通日志。服务端定期 ping，客户端须响应 pong；断线重连后重新认证与订阅。

反向代理须透传 WebSocket Upgrade/Connection 头，并设置超过 60 秒的空闲超时；Nginx 示例为 `proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade"; proxy_read_timeout 75s;`。TLS/WSS 证书与小程序合法域名须在真机联调时验证。网关与 HTTP API 共用同一个端口，Docker 不需新增端口或环境变量。

推送消息是完整快照，可按 `eventId` 去重，但前端不应依赖每条消息都到达。每次重连、收到错误或网络不支持 WebSocket 时，调用鉴权 HTTP 进度接口恢复；持续展示期间每 5–10 秒轮询也可用作兜底。已撤权订阅者在下一次推送前再次经过登录和对象权限复核，失去订阅资格后停止接收。

## 事件、恢复与观测

既有 `Signin.Completed.v1`、`Signin.SessionClosed.v1` 在业务事务提交后由 Outbox/BullMQ Worker 消费；Worker 提交后才向 Redis `QUEUE_PREFIX:signin-progress` 频道发布 `{eventId,sessionId}`。API 实例收到信号后从 PostgreSQL 重算，不在 Worker 复制业务口径。重复消费可产生重复信号，快照与 `eventId` 保证前端可去重。Redis Pub/Sub 是非持久加速通道：进程中断或 Redis 故障可能丢失即时推送，但 HTTP 轮询和重连快照始终从原始记录恢复最终状态。事件消费者仍沿用现有重试、死信和 `npm run outbox:replay -- <eventId>`；重放会再次广播，不能创建第二条签到。

告警观察 `signin_progress_publish_failed`、`signin_progress_subscribe_failed` 和 WebSocket 连接数；这些信号不含姓名、token、完整成员列表或用户正文。按需通过 `requestId/eventId` 关联审计与 Outbox。此卡没有新增数据库表或迁移；场次成员资格和签到记录均可直接重算。当前实现使用 Node HTTP upgrade 接入 Nest 应用，无新增 npm WebSocket 依赖。

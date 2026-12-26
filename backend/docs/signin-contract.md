# M4-BE-05 一键签到契约

> 2026-12-21：签到场次、一键/扫码签到 HTTP 接口已卸载，禁止创建 SIGNIN 活动。下文仅为历史契约。见 [关闭契约](retired-features-contract.md)。

M8 内容安全增量：场次标题写入前须通过微信文本审核；拒绝、待复核或接口不可用时不创建场次。同键同参重放返回原结果，不重复送审。

`SIGNIN` 活动使用独立场次和签到记录；不写入 `checkin_submissions`，避免将无正文签到误当成 CHECKIN 内容记录。活动发起人创建场次后，活跃成员在场次开放时间内一键签到。M4-BE-06 增加动态二维码和提前关闭，现有接口与记录 ID 不变。

## API

- `POST /api/v1/activities/:id/checkin-sessions`：仅活动发起人；body 为 `title`（1–100 字符）、`startsAt`、`endsAt`（ISO 日期时间）；必须是已发布 `SIGNIN` 活动，时间落在活动起止范围内，结束时间晚于开始且晚于服务端当前时间。必须提供 8–80 位 `Idempotency-Key`。同键同参返回原场次，同键异参为 409。
- `POST /api/v1/checkin-sessions/:id/signin`：活跃活动成员及群成员；必须提供 8–80 位 `Idempotency-Key`。服务端检查活动和场次状态、起止时间；每人每场仅一条记录。重复请求返回原记录，包括首次成功后场次关闭或成员退出的网络重试。返回 `id/sessionId/activityId/targetDate/signedAt/source`，其中业务日期按活动时区从服务端时间计算，`source=ONE_TAP`。

两接口均要求 Bearer 登录；非法参数为 400 `VALIDATION_FAILED`，不可见活动或非成员为 404 `RESOURCE_NOT_FOUND`，时间/状态不满足或同键异参为 409 `CONFLICT`。数据库唯一约束分别保护 `(created_by,creation_key)` 与 `(session_id,user_id)`。请求体不接受客户端签到时间、业务日期或用户 ID。历史记录和进度查询将在后续卡片补齐，不应从打卡历史 API 推断签到结果。

## M4-BE-06 动态扫码

- `POST /api/v1/checkin-sessions/:id/qr-token`：仅当前活动发起人可取令牌。场次必须开放、当前位于活动与场次窗口；返回 `{token,expiresAt,rotationSeconds,scene,qrContent,miniCodeAssetPath?,miniCodeAssetExpiresAt?}`。动态码按 45 秒轮换，同一轮返回同一令牌与同一 `scene`，场次结束会缩短有效期。服务端尽量调用微信 `getwxacodeunlimit` 生成指向 `SIGNIN_PAGE_PATH`（默认 `pages/signin-join/index`）的小程序码，并将 `scene→token` 与图片素材写入 Redis；微信接口失败时仍返回令牌与 `qrContent`（`easyhe.signin.v1:<token>`），由前端降级 Canvas。发起人页面在 `expiresAt` 后重新请求。
- `GET /api/v1/checkin-sessions/qr-assets/:assetId`：发起人鉴权下载短期小程序码 PNG/JPEG，`Cache-Control: no-store`。
- `POST /api/v1/checkin-sessions/scan`：Bearer、`Idempotency-Key`（8–80 位）和 body `{token}` 或 `{scene}`（二选一）；可选 `X-Device-Id`（8–80 位字母数字、下划线或连字符）用于附加限流。`scene` 经 Redis 解析为当前轮令牌后再验签。令牌经 HMAC-SHA256 签名，绑定 v1、场次 ID、活动 ID、签发/过期秒数、轮次和 jti。服务端再次验证成员、活动、群、场次状态及窗口；扫码记录的 `source=QR`、`tokenJti`、`tokenRound` 与审计、`Signin.Completed.v1` 原子写入。每个 jti 可供不同成员各用一次；同成员重复扫码返回 409 `SIGNIN_TOKEN_CONSUMED`，同场一键签到后再扫码也拒绝。
- `POST /api/v1/checkin-sessions/:id/close`：仅发起人，关闭状态、审计和 `Signin.SessionClosed.v1` 在同一事务；重复请求返回首次关闭时间，不重复写事件。关闭与扫码用数据库行锁串行化。

成员用**微信扫一扫**识别小程序码后进入签到页并自动提交 `scene`；Canvas 备用码仅适合小程序内 `wx.scanCode`，系统相机扫备用码只会显示文本。

扫码限流在 Redis 中按 60 秒桶原子计数：每用户 12 次、每 IP 120 次、有效设备标识 12 次；超限为 429 `RATE_LIMITED`。Redis 故障时返回 503 `SERVICE_UNAVAILABLE`，不绕过限制。签名密钥由 `SIGNIN_QR_SECRET` 提供，至少 32 字符；本地 `.env` 配置，生产缺失则启动失败。密钥、令牌和设备标识不进入普通日志；Redis 键仅存 IP/设备标识的 SHA-256 摘要。产品口径真源：[m4-pm-02-signin-makeup-decisions.md](m4-pm-02-signin-makeup-decisions.md)：动态 45 秒轮换；截图转发风险须提示且不宣称绝对防作弊；**静态长效打印码首期不开放**。

失效、篡改或格式错误码为 400 `SIGNIN_TOKEN_INVALID`；过期为 409 `SIGNIN_TOKEN_EXPIRED`；已签到为 409 `SIGNIN_TOKEN_CONSUMED`；非成员/非发起人为 404 `RESOURCE_NOT_FOUND`；关闭/未开始/活动结束为 409 `CONFLICT`。前端仅在过期时刷新动态码，不应对篡改码重试。

## 事件与恢复

`Signin.SessionCreated.v1`：aggregateType=`CheckinSession`，payload 为 `sessionId/activityId/actorId`。`Signin.Completed.v1`：aggregateType=`SigninRecord`，payload 为 `recordId/sessionId/activityId/userId/targetDate/source`。通用信封含 eventId、eventType、version、aggregateId、occurredAt、requestId。事件与场次/签到、审计同一数据库事务；当前 Worker 使用幂等空处理器，后续 M4-BE-07/M5 消费者按 v1 增加投影，不能在 Worker 重做签到状态。Outbox 失败按现有退避、死信与 `npm run outbox:replay -- <eventId>` 重放。

`Signin.SessionClosed.v1` 以 `CheckinSession` 为 aggregate，payload 为 `sessionId/activityId/actorId`。`Signin.Completed.v1` 保持 v1 字段不变，仅既有 `source` 枚举新增 `QR` 值；消费者须识别两种来源，不能把 `tokenJti` 或签名令牌加入事件。

# M2-BE-06 邀请渠道与转化契约 v1


## 产品口径与兼容

同一邀请可按 `channelCode`（1–32 位 ASCII 字母/数字/`_`/`-`）和 `carrierType`（CARD、URL_LINK、MINI_CODE、POSTER）建立多个渠道。默认 `channelCode=default`。载体请求体新增可选 `channelCode`，返回 `channelId`；原请求仍有效。卡片路径与 URL Link 增加 `ch=<channelId>`，原 `c=<code>` 保留；小程序码 scene 映射到渠道，`resolve-scene` 响应增加 `channelId`，`join-scene` 自动归因。旧 scene 与无 `channelId` 的加入仍可用，统计归入 `unattributed`。

前端需从卡片/URL Link 读取 `ch` 并在 `POST /invites/join` 请求体传 `channelId`；扫码使用 `join-scene` 即可。`channelId` 必须属于邀请码对应邀请，否则 404。受影响：M2-FE-04、M2-FE-05、M2-BE-04/05 的兼容契约。

## 事件与统计

| 方法 | 认证 | 请求 | 结果 |
| --- | --- | --- | --- |
| POST `/api/v1/invites/:id/events/open` | 匿名 | `code` 或 `scene`，可选 `channelId`；`Idempotency-Key` 8–80 位 | `{accepted,eventId}` |
| POST `/api/v1/invites/:id/events/login` | access token | 同上 | `{accepted,eventId}` |
| GET `/api/v1/invites/:id/statistics` | 邀请创建者 | 无 | 各渠道和未归因事件计数及转化率 |

OPEN 只表示有效邀请载体打开，LOGIN 表示用户已登录且仍处在该邀请上下文；客户端只允许报这两类。JOIN_REQUEST、JOIN_SUCCESS、REJECTED 仅由加入/审核事务或既有 `Group.JoinApproved/Rejected.v1` Outbox 消费者产生。邀请失效后不接收新的 OPEN/LOGIN；已记录的历史事件保留。事件时间使用服务端时间。普通日志不得写入明文 code、scene、Idempotency-Key 或用户正文。

Idempotency-Key 只在同一邀请、渠道和事件类型内去重，数据库保存 SHA-256，不存原键。匿名 OPEN 的 `visitor_user_id` 必须为 NULL；不采集匿名 session、IP、设备指纹或 User-Agent，不关联跨场景打开与登录。LOGIN 保存已认证 user ID；统计以事件次数计，不宣称独立访客数。转化率为 `JOIN_SUCCESS / OPEN`，四位小数；没有 OPEN 时返回 null，埋点缺失时可大于 1。各渠道按加入当时绑定的渠道归因，历史不可转移。`unattributed` 单独展示。客户端可通过不同键产生多次 OPEN，现有 HTTP 限流约束滥用；该数是打开次数而非人数。

`invite_events` 为追加型事实表，统计查询直接按原始事件分组，无不可恢复计数器。群组审核通过已有 `Group.JoinApproved/Rejected.v1` 事件投影；同一 eventId 重复消费不会重复计数，失败走既有 BullMQ 重试、死信及 `npm run outbox:replay -- <eventId>`。群组审核统计可能短暂落后于群组业务状态；Worker 不修改群组或邀请 claim 的业务状态。活动审核事件在同一业务事务写入。历史已消费的群组审核事件可用 `npm run invite:analytics:rebuild` 重新投影；命令对事件去重，可重复执行。OPEN/LOGIN 不发 Outbox，因为其本身就是可重算的事实记录，无外部副作用。

## 恢复边界

迁移 `20261114100000_m2_be_06_invite_analytics` 独立新增渠道/事件表及 claim 归因字段；JOIN 事实、claim、成员和 Outbox 同一 PostgreSQL 事务提交。隔离库可用 `prisma/rollbacks/20261114100000_m2_be_06_invite_analytics.down.sql` 回退；生产库有统计数据时优先快照恢复或前向修复。Redis 中载体缓存按渠道 ID 隔离，丢失后可重新生成。

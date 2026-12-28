# Outbox 事件契约 v1


业务写入与 `outbox_events` 必须处于同一个 PostgreSQL 事务。API 不在事务提交前直接执行统计、通知、导出或其他不可回滚副作用。

```json
{
  "eventId": "uuid",
  "eventType": "Checkin.Submitted",
  "version": 1,
  "aggregateType": "CheckinSubmission",
  "aggregateId": "uuid",
  "occurredAt": "2026-11-13T05:00:00.000Z",
  "requestId": "req_uuid",
  "payload": {}
}
```

约束：

- `eventType + version` 唯一定位处理器；破坏性字段变化必须提升版本。
- `eventId` 是投递和消费幂等键，不能在重试时重新生成。
- 领域处理器的数据库副作用与 `processed_events` 去重记录处于同一事务。
- 外部系统副作用必须继续把 `eventId` 作为对方幂等键；Outbox 只能保证至少一次投递，不能替外部系统制造“恰好一次”。
- Relay 通过 `FOR UPDATE SKIP LOCKED` 领取事件；租约超时后允许其他 Worker 恢复。
- 租约恢复时先核对同 ID BullMQ 作业：仍在执行则等待下一次检查；已完成且有 `processed_events` 记录则补记 `PUBLISHED`；已失败则补记 `DEAD_LETTER` 并等待人工重放。这样即使 Worker 在失败回调写库前中断，也不会让事件永久停留在 `DISPATCHING`。
- BullMQ 使用指数退避；耗尽重试后事件进入 `DEAD_LETTER`，不得静默丢弃。
- 已提交的 `PUBLISHED` 不得被迟到的发布异常、消费失败回调或旧 failed Job 恢复覆盖；失败写入必须使用 PostgreSQL 原子条件更新保护成功状态。条件未命中时不记录该事件进入失败/死信的日志；已完成作业恢复发布状态时清除旧错误码。事件 ID、消费去重与重试预算不变。

`System.NoopRequested.v1` 用于基础设施验证。业务任务卡需显式注册对应版本处理器和契约测试。

## M1-BEA-03 Auth 事件

`Auth.SessionStarted.v1`、`Auth.SessionRotated.v1`、`Auth.SessionRevoked.v1` 的 aggregateType 为 `AuthSession`，aggregateId 为会话 UUID，payload 为 `{ "userId": "uuid", "sessionId": "uuid" }`。`Auth.AccountDisabled.v1` 的 aggregateType 为 `User`，aggregateId 为用户 UUID，payload 为 `{ "userId": "uuid" }`。事件与会话/状态和审计记录处于同一事务；当前处理器执行幂等空操作，为后续消费者预留稳定契约。payload 不包含 code、token、openid 或 unionid。

## M2-BE-01 Group 事件

`Group.Created.v1`、`Group.Updated.v1`、`Group.MemberJoined.v1`、`Group.JoinRequested.v1`、`Group.JoinApproved.v1`、`Group.JoinRejected.v1`、`Group.JoinWithdrawn.v1` 的 aggregateType 为 `Group`，aggregateId 为群组 UUID。payload 至少含 `actorId`；加入和审核事件另含 `userId` 或 `applicationId`。不含群名、简介、手机号、openid 或申请正文。所有事件与群组业务写入及审计位于同一事务，当前 Worker 处理器执行幂等空操作，后续消费者需按 `eventType + version` 注册。

## M2-BE-02 Group 管理事件

`Group.MemberRemoved.v1`、`Group.AdminGranted.v1`、`Group.AdminRevoked.v1`、`Group.MemberDisabled.v1`、`Group.MemberEnabled.v1`、`Group.MemberAutoEnabled.v1`、`Group.MemberLeft.v1`、`Group.OwnerTransferred.v1`、`Group.Dissolved.v1` 均以群组为 aggregate。payload 包含 actorId、可选 targetUserId 及枚举化 beforeState/afterState，不含管理原因。自动到期恢复的 actorId 为 `SYSTEM`，普通审计 actorId 为 null。Worker 注册 v1 幂等空处理器；业务状态只能由 Group 服务的数据库事务改变，不能在 Worker 中重定义。

## 重试、死信与人工重放

## M2-BE-03 Activity 事件

`Activity.DraftCreated.v1`、`Activity.DraftUpdated.v1`、`Activity.Published.v1`、`Activity.Updated.v1`、`Activity.Ended.v1`、`Activity.Archived.v1` 的 aggregateType 为 `Activity`，aggregateId 为活动 UUID。通用信封包含 eventId、eventType、version、aggregateId、occurredAt、requestId；payload 包含 actorId、activityId、status 及适用的 ruleVersion。`Activity.Ended` 另含 reason `OWNER_ENDED` 或 `GROUP_DISSOLVED`。不传标题、说明或用户正文。活动及群解散的业务更新、审计和事件写入同一事务；当前 Activity.Published/Ended/MemberJoined 使用 projectStatisticsEvent；其余按 EventHandlerRegistry 注册处理。消费者不重新执行活动状态转换。

## M2-BE-04 Invite 事件

`Invite.Created.v1`、`Invite.Revoked.v1`、`Invite.Joined.v1`、`Invite.JoinRequested.v1`、`Invite.JoinApproved.v1`、`Invite.JoinRejected.v1` 的 aggregateType 为 `Invite`、aggregateId 为邀请 UUID。payload 必含 inviteId 和 actorId；创建/加入事件另含 targetType、targetId，加入/审核事件另含 userId、claimId。明文 code、codeHash、目标标题、说明不得进入事件。群/活动加入仍产生既有成员事件；两个聚合的业务写入、审计和 Outbox 原子提交，Worker 注册 v1 幂等空处理器。

- Relay 无法连接 Redis/BullMQ 时按 1、2、4、8 秒指数退避，最长 60 秒；达到 `OUTBOX_MAX_ATTEMPTS` 后写入 `DEAD_LETTER`。
- Consumer 失败由 BullMQ 使用相同最大次数重试；耗尽后同步将 Outbox 标记为 `DEAD_LETTER`。
- 未注册的 `eventType + version` 是不可兼容契约，仍进入死信，禁止静默忽略。
- 修复根因并部署兼容处理器后，使用 `npm run outbox:replay -- <eventId>` 重放。命令只接受 `DEAD_LETTER`，保留原 `eventId` 作为幂等键。
- 日常监控至少统计 `status = 'DEAD_LETTER'` 的数量、最早 `created_at`，以及 `DISPATCHING` 超过 `OUTBOX_LOCK_TIMEOUT_MS` 的事件；任一死信均应告警。

排查查询：

```sql
SELECT status, count(*) AS total, min(created_at) AS oldest
FROM outbox_events
WHERE status IN ('FAILED', 'DEAD_LETTER', 'DISPATCHING')
GROUP BY status;
```

## M2-BE-06 邀请审核投影

`Group.JoinApproved.v1` 与 `Group.JoinRejected.v1` 的既有 `applicationId` 用于查找邀请 claim 并追加 `JOIN_SUCCESS`/`REJECTED` 统计事实。消费在原 Outbox 去重事务内，重复处理按 eventId 去重；Worker 不变更业务状态。历史事件可用 `npm run invite:analytics:rebuild` 重新投影。`Invite.Joined.v1` 和 `Invite.JoinRequested.v1` 的 payload 可选新增 `channelId`，不破坏原消费者。


## M2-BE-07 模板事件

`Template.Created.v1`、`Template.Updated.v1`、`Template.Archived.v1`、`Template.Used.v1` 的 aggregateType 为 `ActivityTemplate`，aggregateId 为模板 UUID。payload 包含 templateId、actorId 和必要的 scope/version/activityId，不含模板内容、规则、幂等键。与模板、活动、审计同事务提交；Worker v1 处理器幂等空操作，使用既有重试、死信和 `npm run outbox:replay -- <eventId>`。

## M3-BE-01 上传会话事件

`Upload.SessionCreated.v1`、`Upload.SessionCompleted.v1`、`Upload.SessionCanceled.v1` 的 aggregateType 为 `UploadSession`，aggregateId 为会话 UUID；payload 为 `ownerId/activityId/sessionId`。通用信封包含 eventId、eventType、version、aggregateId、occurredAt、requestId。事件不含 objectKey、原始文件名、MIME、临时凭证或文件字节。业务状态、审计和事件写入同一事务；Worker v1 幂等空处理器，未来清理消费者必须按版本注册，并可沿用既有重试、死信和人工重放。

M3-BE-02 在 `Upload.SessionCompleted.v1` 所在事务内新增 `files` 元数据写入；既有事件 payload 与版本保持不变，现有消费者无需修改。文件绑定事件须等 M4-BE-01 的打卡版本表及外键落地后定义。

## M3-BE-03 文件清理事件

`File.DeletionRequested.v1`、`File.Deleted.v1`、`File.DeletionReplayed.v1` 的 aggregateType 为 `FileDeletionJob`，aggregateId 为任务 UUID。payload 包含 `jobId`、可选 `sessionId/fileId/reason`，不含 objectKey、文件名、删除说明、签名 URL 或云凭证。申请任务及完成任务分别与审计、文件状态、任务状态同事务；外部对象删除仅在申请事务提交后执行。当前领域事件处理器幂等空操作，实际清理由 Worker 的持久任务扫描执行。

## M3-BE-04 视频事件

`Video.Uploaded.v1` 与 `Video.CoverReady.v1` 的 aggregateType 为 `File`，aggregateId 为文件 UUID。前者 payload 包含 `fileId`、`jobId`、`durationMs`，后者包含 `fileId`、`jobId`。通用信封继续包含 eventId、eventType、version、aggregateId、occurredAt、requestId。事件不含 objectKey、视频字节或签名 URL；既有 `Upload.SessionCompleted.v1` 不变。封面处理由持久任务驱动，当前事件处理器为幂等空操作。

## M4-BE-01 提交事件

`Checkin.Submitted.v1` 的 aggregateType 为 `CheckinSubmission`，aggregateId 为记录 UUID。payload 含 `submissionId/activityId/userId/targetDate/versionId`；M9-BE-03 可选增加 `bookId/audioFileIds/audioDurationMs`，旧消费者忽略未知字段。事件不含正文、位置或文件 key；与记录、版本、绑定、审计同事务。既有通用信封包含 eventId、eventType、version、aggregateId、occurredAt、requestId。

## M4-BE-03 记录变更事件

`Checkin.VersionCreated.v1`、`Checkin.Deleted.v1`、`Checkin.Restored.v1`、`Checkin.Voided.v1` 的 aggregateType 为 `CheckinSubmission`，aggregateId 为记录 UUID。payload 只含 submissionId、actorId 和版本号/版本 ID 或业务日期；不含正文、精确位置、文件 key。状态、日计数、审计、幂等操作表与事件同事务。当前版本/删除/恢复/作废均已接入 projectStatisticsEvent，按 v1 和事实重算统计。

## M4-BE-05 一键签到事件

`Signin.SessionCreated.v1` 以 `CheckinSession` 为 aggregate，payload 为 `sessionId/activityId/actorId`；`Signin.Completed.v1` 以 `SigninRecord` 为 aggregate，payload 为 `recordId/sessionId/activityId/userId/targetDate/source`。两者沿用通用信封和现有重试/死信/人工重放机制，不含签到令牌、位置或用户正文。当前 Worker 注册幂等空处理器；后续进度、统计消费者不得改写签到业务状态。

M4-BE-06 增加 `Signin.SessionClosed.v1`，以场次为 aggregate，payload 为 `sessionId/activityId/actorId`。`Signin.Completed.v1` 的 `source` 原为 `ONE_TAP`，现在可为 `QR`，字段与版本保持不变；消费者应按枚举处理，不读取扫码令牌或 jti。

M4-BE-07 不改变事件信封或版本。Worker 在 `Signin.Completed.v1`、`Signin.SessionClosed.v1` 的数据库消费事务提交后发布 Redis 场次变更信号 `{eventId,sessionId}`；重复消费可再次发布同一 eventId。Redis Pub/Sub 只加速 WebSocket，未收到信号的客户端从鉴权 HTTP 进度接口恢复，业务统计始终从原始表重算。

## M4-BE-08 补卡事件

新增 `Makeup.RuleUpdated.v1`、`Makeup.Requested.v1`、`Makeup.Approved.v1`、`Makeup.Rejected.v1`、`Makeup.Completed.v1`，前者 aggregateType 为 `Activity`，其余为 `MakeupRequest`；通用信封包含 eventId、eventType、version、aggregateId、occurredAt、requestId。payload 仅含相应活动、申请、用户、目标业务日、审批人、提交记录 ID、实际提交时间及统计口径标志，不含申请原因、正文、位置或文件 key。补交时现有 `Checkin.Submitted.v1` 可选增加 `source:"MAKEUP"`、`makeupRequestId`，旧消费者忽略即可。历史补卡事件消费兼容保留，Makeup.Completed 当前接入统计投影；补卡 HTTP 已关闭，不再新建该业务流程。

## M5-BE-01 日统计事实

本卡不新增或修改 Outbox 事件。日事实与原有打卡、补卡、删除恢复作废事务同步写入；M5-BE-02 消费现有 v1 事件构建月、年及全局投影时应以 `metric_version` 和原始记录校准。

## M5-BE-02 聚合消费者

沿用原有 v1 事件和 `domain-events` 队列。`Checkin.Submitted/Deleted/Restored/Voided`、`Makeup.Completed`、`Activity.Published/MemberJoined/Ended` 由 Worker 读取事实并覆盖写入月、年、全局投影；`Checkin.VersionCreated` 当前同样触发统计重算。事务内的 `processed_events` 保证同事件重复投递不重复计算。迁移前被空处理器标记的事件须运行 `npm run statistics:aggregate:rebuild` 回填，不直接清空消费痕迹。详见 `docs/aggregate-statistics-contract.md`。

## M5-BE-03 校准队列

新增 BullMQ `statistics-calibration` 队列和每日 `daily-calibration` Job，不改变领域 Outbox 信封或消费契约。任务从原始记录重算日、月、年、全局投影并记录差异；失败退避及人工重跑见 `docs/statistics-calibration-contract.md`。
# M10-BE-02 圈子投影消费扩展

`Checkin.VersionCreated.v1` 现与提交、删除、恢复、作废及 `Makeup.Completed.v1` 一样，在现有统计消费者事务内重算 M5 活动统计和 M10 圈子周／月投影。事件版本与 payload 不变；已消费的旧事件不会自动重投，部署后需运行 `npm run statistics:group:rebuild` 回填。失败仍遵循现有 `DomainEvents` 队列重试、死信与人工重放规则。详见 `docs/group-statistics-projection-contract.md`。

# M10-BE-04 个人阅读投影消费扩展

同一统计消费者事务在活动与圈子事实后，按用户行锁重算个人周／月阅读投影。事件契约、队列、幂等键、重试和死信规则均不变；旧事件不自动重放，部署后用 `statistics:personal:rebuild` 回填并以 `--check-only` 对账。全站榜对外参与与隐私规则已按 M10-PM-02 批准口径实施，详见 `docs/personal-reading-contract.md`。


# M11-BE-02 管理录音播放

短期播放地址签发只写数据库群管理审计，不产生新的 Outbox 事件或队列任务；签发 URL 不持久化。

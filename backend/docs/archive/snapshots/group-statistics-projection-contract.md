# M10-BE-02 圈子统计投影契约


状态：**待五维口径签收／待 M10-BE-03 读取联调**。此卡复用 `DomainEvents` BullMQ 队列、`Checkin.*.v1` / `Makeup.Completed.v1` 及 M5 统计消费事务，不新增事件版本、队列或环境变量。

## 投影范围和来源

- 仅 `Activity.groupId` 指向该圈、`Activity.type=CHECKIN` 的活动进入圈表；个人活动不进入圈榜。以 `UserActivityDailyStat` 的 `required && completed` 作为完成日事实；同一自然日跨活动去重。
- `leaderboardCompletedDays` 仅在同一活动日有当前 `VALID` 提交且无补卡记录，或补卡快照 `countForLeaderboard=true` 时计入。`onTimeDays` 跨活动按日去重。
- 书数按周期内当前有效版本中的不同 `bookId` 去重。录音数按当前有效版本中的已绑定、未审核拒绝的 AUDIO 文件数；时长从服务端持久化的 `audioDurationMs` 求和。历史版本不重复计入。删除、作废后当前有效记录减少，重新投影会回落；恢复后重算。
- 周使用 ISO 周一 `DATE`，月使用月初 `DATE`；日期取服务端存储的 `targetDate`/`statDate`，不取客户端本地钟。`metricVersion=1`。书数与录音口径是现有需求文档建议稿，M10-PM-01 尚未正式冻结，不应据此开放五维 API。

## 事务、去重与恢复

- `Checkin.Submitted/VersionCreated/Deleted/Restored/Voided.v1`、`Makeup.Completed.v1` 触发 M5 活动日事实重算后，在**同一 Outbox 消费事务**内重算对应群与用户的所有周／月行。活动发布、结束、加入的既有统计处理也会触发圈重算。`ProcessedEvent(eventId,consumer)` 保护同一事件重复消费；按用户行锁串行化并用唯一键 upsert，重复或乱序事件从当前原始状态收敛。
- `npm run statistics:group:rebuild -- [--group-id UUID] [--user-id UUID]` 从活动成员及原始事实重建；`--check-only` 在回滚事务内计算修复前后差异，不落库。建议先 check-only、低峰重建、再 check-only；日志只含聚合数量，不含正文、音频地址或手机号。
- 与业务事务边界：提交、状态变化及 Outbox 原子提交；Worker 仅在投递后写投影。失败使用现有 DomainEvents 重试、退避、死信与人工重放。若进程在事务中断，投影与 ProcessedEvent 一同回滚；可重投或执行重建。M10-BE-03 读路径上线前必须完成历史回填。

## 兼容与受影响任务

- 现有 M10-SLICE-01 `GET /groups/:groupId/leaderboards` 仍读原来的完成日路径，响应不变。本卡只补投影数据，不开放新 metric。
- M10-BE-03 已让新增三项指标读取投影，并将时长序列化为十进制毫秒字符串；原完成日切片保留即时读取以维持打卡后立即可见。后续按当前范围抽样对账；补卡仅验证历史数据兼容，不执行已卸载的补卡创建流程。

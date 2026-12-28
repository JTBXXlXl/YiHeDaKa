# Outbox 与事件恢复

## 事务和消费

业务变更与适用的 outbox_events、审计写在同一 PostgreSQL 事务内。Worker 将事件投递至 domain-events 队列，使用稳定 eventId；消费者使用 processed_events 的事件/消费者唯一键在事务内去重。Redis/BullMQ 承载可恢复异步，不作为业务事实来源。

失败按当前队列策略重试，超过次数进入死信并输出受控日志。排查使用 eventId、eventType、jobId、requestId，不记录正文、精确位置、手机号、token 或对象签名 URL。

## 当前统计事件

Checkin.Submitted、VersionCreated、Deleted、Restored、Voided 及 Activity.Published、Ended、MemberJoined 使用当前统计投影处理链。事件定位受影响对象，消费者从数据库事实重算相应日事实、聚合、圈子和个人投影；重复消费不应累加计数。

Group.JoinApproved/JoinRejected 使用邀请分析投影。其余事件是否处理由 [处理器注册表](../src/infrastructure/outbox/event-handler.registry.ts) 决定，不能仅因写出事件就认为通知或统计已处理。

## 死信排查与回放

先检查数据库、Redis、消费者异常和对象状态，修复原因后在 backend 执行：

```powershell
npm run outbox:replay -- <eventId>
```

命令会修改目标环境，执行前核对 DATABASE_URL 与 Redis。回放不等于强制恢复已经消费的旧事件；投影漂移或全量回填使用 package.json 中 statistics:*:rebuild 及 [校准命令](statistics-calibration-contract.md)。文件物理删除使用独立清理任务和 [恢复流程](file-cleanup-contract.md)。

观察 outbox_publish_dead_lettered、domain_event_dead_lettered、重试和积压；SQL 与结构化日志见 [观测说明](observability.md)。

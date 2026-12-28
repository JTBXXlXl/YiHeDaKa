# M4-BE-02 每日上限与幂等契约


`POST /api/v1/checkins` 继续要求 8–80 位 `Idempotency-Key`，客户端每次新提交产生新键，网络重试复用原键。唯一约束 `(user_id, idempotency_key)` 保证同一用户全局唯一；同键同参返回首次提交结果，同键异参返回 409 `CONFLICT`。如果同键请求与首次事务并发，服务端在日统计行锁内复核首次结果，再检查上限，因此首次成功后即使当天已满额，重试也返回首次结果。

活动业务日期由服务端接收时间和活动时区确定。每个 `(activity_id,user_id,stat_date)` 只有一条 `user_activity_daily_stats`，由数据库唯一约束保证。事务先 `INSERT ... ON CONFLICT DO NOTHING` 建行，再 `SELECT ... FOR UPDATE` 串行化该用户当日提交；锁内从 `checkin_submissions` 的 `VALID` 原始记录计算实际数量。达到活动规则的 `dailySubmissionLimit` 时返回 409 `CHECKIN_DAILY_LIMIT_REACHED`，记录、版本、附件、审计、Outbox 均不写入。未超限时，新提交和日统计计数、首次/最后提交时间在同一事务中提交。统计行旧值与原始记录不一致时，以原始记录重建计数。

迁移 `20261116180000_m4_be_02_daily_quota` 在建表时从已有 `VALID` 记录回填；升级时需暂停提交写流量至迁移完成。下行脚本仅适合隔离环境或维护窗口，因为回滚期间没有日上限保护；重新部署会从原始记录重建。M4-BE-03 删除、恢复、作废必须在各自业务事务里更新或重算本表；M5-BE-01 继续扩展完成、按时和连续统计，不可把 Worker 投影值用于提交额度判定。

前端可按 `dailySubmissionLimit` 展示最大次数，但应以 `CHECKIN_DAILY_LIMIT_REACHED` 作为最终并发结果。错误响应不包含其他成员的计数、正文或位置。本卡未新增 API、队列或 Outbox 事件；`Checkin.Submitted.v1` 的兼容契约不变。

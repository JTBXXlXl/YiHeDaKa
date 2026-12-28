# M5-BE-02 月、年、全局统计契约（待联调）


口径真源：[m5-pm-01-statistics-metric-decisions.md](../records/m5-pm-01-statistics-metric-decisions.md)（`metric_version=1`）。全局当前/最长连续取各活动对应值的**最大值**（不拼接）。无新增对外 API；统计查询见 M5-BE-04。

## 聚合公式

- 月份按目标业务日期归属，`stat_month` 为该月一日；年份取目标业务日期年份。`required_days` 为日事实中 `required=true` 的行数；`completed_days` 为同时 `required=true` 且 `completed=true` 的行数；同日多次只算一个完成日。
- `submission_count` 为所有有效提交数之和；`on_time_days` 为按时应完成日数；`makeup_completed_days` 为仅由历史补卡记录完成的应完成日数。`completion_rate=completed_days/required_days`，分母为零时为零，四位小数。
- 排行榜使用 `leaderboard_completed_days`：目标日存在有效普通提交，或历史补卡记录保存 `count_for_leaderboard=true` 时计一日。默认补卡不计榜。月榜保留首次完成时间及完成天数、按时天数索引；年榜保留完成率和最长连续索引。
- 年度 `active_months` 为有有效提交的月份数，年度最长连续取该年日事实快照最大值。全局完成天数是各活动应完成且已完成日之和，提交次数是各活动有效提交次数之和；首次/最后打卡日期取已完成应完成日。全局当前连续取进行中活动最新应完成日快照的最大值，最长连续取所有活动历史快照最大值。

## 事件、幂等与恢复

Worker 的 `Checkin.Submitted/Deleted/Restored/Voided.v1`、`Makeup.Completed.v1` 和 `Activity.Published/MemberJoined/Ended.v1` 使用现有信封、队列、退避、死信和人工重放机制。事件只定位受影响对象；消费者在同一 PostgreSQL 事务内锁定用户、读取日事实和原始有效记录并覆盖月、年、全局投影，不进行可能重复累加的增量 `+1`。`processed_events(event_id,consumer)` 与同事务投影保护重复消费；失败回滚消费标记，重试可继续。`Checkin.VersionCreated.v1` 不影响统计。

迁移前已被旧空处理器标记消费的事件不会自动重放。部署 `20261116250000_m5_be_02_aggregate_stats` 后运行 `npm run statistics:aggregate:rebuild`，从原始提交与历史补卡记录重建日事实及各级投影。命令可重复执行，不发通知或新事件；运行前备份 PostgreSQL，低峰执行并监控锁等待及慢查询。每日自动校准、差异告警及重建工具已经实现，具体入口见 statistics-calibration-contract.md。回滚脚本只允许聚合表为空，生产有数据时用前向修复或备份恢复。

本卡不改变旧事件 payload 或版本，不新增环境变量或队列。可见性与对象权限由后续统计查询 API 实施，当前投影表不直接对客户端开放。

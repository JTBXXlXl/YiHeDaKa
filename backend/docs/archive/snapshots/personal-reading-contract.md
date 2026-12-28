# M10-BE-04 个人周月阅读统计与全站榜契约


状态：**产品口径已批准；本机 HTTP + Worker 联调通过**（`npm run integrate:m10-be-04` → 16/16，见 [m10-be-04-integration-20261117.md](../records/m10-be-04-integration-20261117.md)）。M9-QA-01、M10-QA-01 未正式通过。已批准口径见 [m10-pm-02-global-personal-decisions-20261117.md](../records/m10-pm-02-global-personal-decisions-20261117.md)。

口径差异登记：M5-PM-01 §三的 `user_global_stats.total_completed_days` 是**各活动完成日之和**，M10 个人周／月和全站榜已批准按**跨活动自然日去重**。二者不可共用字段或互相冒充；本卡新增独立周／月投影，保留 M5 全局字段原义。`metricVersion=1`。

## 已实现：本人周／月统计

`GET /api/v1/statistics/reading?period=YYYY-Www|YYYY-MM`，Bearer 登录必需。周期严格按 ISO 周一或自然月；非法周期 `400 VALIDATION_FAILED`，未登录 `401 SESSION_INVALID`。无 `userId` 参数，服务端只以会话身份查本人的投影；额外参数由全局白名单校验拒绝。响应 `data` 含 `periodType,period,metricVersion,completedDays,leaderboardCompletedDays,bookCount,recordingCount,recordingDurationMs`，无历史时各指标为 0，时长为十进制毫秒字符串。

个人范围包括本人参与的个人及圈子 `CHECKIN` 活动，跨活动自然日去重。`completedDays` 包含有效补卡；`leaderboardCompletedDays` 仅普通有效提交或显式 `countForLeaderboard=true` 的补卡。书数按有效当前版本 `bookId` 去重；录音数和时长只计已绑定、未审核拒绝的 AUDIO，时长取服务端持久化值。活动日事实与圈子投影共用 `reading-period.policy.ts`，避免两套口径。非 CHECKIN 与视频不计。

## 投影与恢复

`20261117130000_m10_be_04_personal_stats` 建立 `user_weekly_reading_stats`、`user_monthly_reading_stats`，以 `(user_id,period)` 唯一，校验周期起点、非负值和计榜边界。Outbox 已有 `Checkin.*.v1` / `Makeup.Completed.v1` 消费事务在活动事实与圈投影之后重算个人投影；重复事件由既有 `ProcessedEvent` 去重，按用户行锁和唯一键重算收敛。Worker 中断时事务整体回滚，按原队列重试／死信／人工重放；旧事件已消费的历史用重建命令补齐。

`npm run statistics:personal:rebuild -- [--user-id UUID] [--check-only]`：先 `--check-only` 观测漂移，再低峰重建并复核；只读模式在回滚事务中计算差异，不落库。回滚脚本在两表有数据时拒绝，生产有数据应备份并前向修复或快照恢复。

## 已实现：主动参与的全站榜

`GET /api/v1/leaderboards/global/participation` 返回本人 `{enabled}`，无记录视为 false。`PUT /api/v1/leaderboards/global/participation` 接受严格布尔 `{enabled}`，按用户行锁串行化；相同状态重复请求不重复审计，状态变更与 `GLOBAL_LEADERBOARD_OPTED_IN/OUT` 审计在同一 PostgreSQL 事务提交。退出后读取即过滤，不依赖异步撤榜。未登录 401，非法 body 400；不接受指定他人 userId。

`GET /api/v1/leaderboards/global?metric=WEEKLY_CHECKIN|MONTHLY_CHECKIN|BOOK_COUNT|RECORDING_COUNT|RECORDING_DURATION&period=YYYY-Www|YYYY-MM&page=1&pageSize=20` 需要登录。完成日两种 metric 分别仅接受周、月；后三种可按周或月。页码从 1 起，页大小 1–100。只从个人全范围投影读取，参与表 `enabled=true`、用户 `ACTIVE` 且主值大于 0 才上榜。榜项仅 `rank,userId,nickname,avatarUrl,value,secondaryValue:null,tied`；响应另含 `scope:GLOBAL,metric,metricVersion:1,periodType,period,total,page,pageSize`。不公开手机号、正文、音频、群信息或精确位置。未参与者可鉴权查看公开榜，但不出现在榜上。

主值降序，同值同名次，后继跳号；同值以 userId 稳定排序。`RECORDING_DURATION` 的 `value` 为十进制毫秒字符串以保护 BIGINT 精度，其它为数字。空榜返回空列表及 total=0。`20261117131000_m10_be_04_global_participation` 独立迁移默认不参与，启用必须记录 `enabled_at`；有参与记录时回滚脚本拒绝删除。全站榜直接使用个人全范围投影，不能把圈榜合并冒充全站榜。

## 当前客户端与接口范围

当前客户端：个人阅读统计/全站榜独立页面未注册，后端 API 和普通打卡统计仍保留；书数/补卡相关字段只解释历史数据，不开放书籍或补卡入口。

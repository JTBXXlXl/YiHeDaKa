# M10-BE-01 圈子周月投影模型本机验收


当时状态（2026-11-17）：**待联调**。本卡仅交付可回滚的投影 schema；M10-PM-01 五维全量公式与次级排序尚未正式冻结，M9-QA-01 也未正式签收。依据任务计划 §13，允许先编码，不能将 M10 全量榜标记 Ready 或 Accepted。

## 数据与兼容

- `user_group_weekly_stats` 以 `(group_id,user_id,week_start)` 唯一，`week_start` 必须是 ISO 周一；`user_group_monthly_stats` 以 `(group_id,user_id,stat_month)` 唯一，月份必须是 1 日。
- 两表含 `completedDays`、`leaderboardCompletedDays`、`bookCount`、`recordingCount`、`recordingDurationMs`、`onTimeDays`、`firstCompletionAt`、`metricVersion`。统计值均非负；计榜日与按时日不超过完成日。
- `recordingDurationMs` 为 PostgreSQL BIGINT / Prisma BigInt；后续 API 需要约定安全序列化和超过 JS 安全整数时的行为。四类指标有按群与周期前缀的排行索引。当前无 Writer，也无消费者可读取新表；M10-BE-02/03 才填充与读取。M10-SLICE-01 现有 API 路径及响应不变。
- 不新增 API、错误码、Outbox 事件、队列或环境变量。M10-BE-02 必须只从本群 `CHECKIN` 活动投影，并通过原始记录重建和校准验证；本卡不声称范围已经由代码强制实现。

## 验证

- `npm run verify:m10-be-01:migrations`：隔离空 schema 全量 36 条迁移、唯一/周期/非负/计榜边界约束、BIGINT 精度、带数据回滚拒绝、清空后回滚重建均通过。
- `npm run db:migrate:deploy`：本地 public schema 应用第 36 条迁移成功。
- `npx prisma validate`、`npm run db:migrate:status`、`npm --ignore-scripts run lint`、`npx tsc -p tsconfig.build.json --noEmit`、本卡文件 Prettier 检查：通过。
- 停止独立 Worker 后 `npm test -- --silent`：62 套、225 项通过。此前 Worker 与测试共享队列时曾出现 Outbox 重试次数断言被抢先推进；隔离后全量重跑通过。
- `npm run build`：Prisma generate 在 Windows 查询引擎 DLL rename 处报 EPERM（当前已有 API 进程占用）；编译本身以独立 TypeScript 检查验证，完整构建未通过。

真实云环境迁移、五维口径冻结及 M10-BE-02 投影联调仍待后续卡。

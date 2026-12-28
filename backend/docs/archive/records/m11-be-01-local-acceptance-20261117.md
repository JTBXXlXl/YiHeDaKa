# M11-BE-01 本机验收


当时状态（2026-11-17）：后端实现，待 M11-FE-01 联调与 M11-QA-01 正式签收。基于已批准的 M11-PM-01 图文 D5/D6 口径和本卡录音摘要补充决策；音频播放权限与审计仍由 M11-PM-02/M11-BE-02 冻结和交付。

本卡在 M11-SLICE-01 之上补当前版本的录音数量、总毫秒时长与 `status` 过滤，并修复 `bookId` 过滤误命中旧版本的问题。返回摘要不包含音频文件 ID、objectKey 或签名 URL。服务端继续限制当前 ACTIVE 圈主/管理员、本群活动、目标成员保存的在群区间，个人活动与普通成员均不得通过该接口读取。

无新表、迁移、Outbox 事件、队列或环境变量。契约见 [group-member-checkin-contract.md](../snapshots/group-member-checkin-contract.md)。现有单行群成员关系会覆盖重复入群的更早时间区间，仍保守隐藏那段历史；完整多次入退群记录需要独立历史模型。

真实 PostgreSQL 测试覆盖当前版本书本过滤、录音摘要、普通成员拒绝、个人活动 IDOR；API E2E 覆盖匿名、非法枚举/分页/ID、成功查询。定向测试 3 套、7 项通过。暂停本机后台 Worker 避免它消费测试事件后，全量 `npm test -- --silent` 为 72 套、241 项通过；`npm run build`、lint、Prisma 迁移状态检查通过。本卡 TypeScript 文件 Prettier 检查通过；全仓 `format:check` 仍有本卡外文件告警。

首次全量测试在后台 Worker 与测试并发运行时发生历史用例清理外键失败与生命周期事务死锁；停 Worker 后两套单独复测及全量回归均通过。API 与 Worker 已恢复。真机与 M11-QA-01 尚未执行。

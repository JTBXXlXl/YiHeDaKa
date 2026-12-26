# M12-BE-03 打卡计划 API/数据契约（2026-11-18）

> 2026-12-21：关闭圈内独立任务；新建圈内任务必须关联计划。旧解绑 POST /plans/:id/tasks/:activityId/unbind 返回 404，避免产生独立任务；仍可将历史独立任务绑定计划。见 [关闭契约](retired-features-contract.md)。

2026-12-16 用户决策增量（优先于下文旧必做口径）：所有任务自愿参与，取消计划及圈子的必做配置。计划任务创建、绑定及旧 `/required` 接口仍兼容 `requiredInPlan` 字段，但传 true/false/省略均按 false 写入，独立任务为 null；活动/计划读取也不再暴露历史任务为必做。新规则快照均写 false；旧快照与历史打卡保留。从业务日 `2026-12-16` 起计划完成返回 NOT_REQUIRED、必做/完成任务数为 0，原有任务打卡和有效次数统计仍保留。此前业务日按原快照重算。见 [验收记录](m12-optional-tasks-20261216.md)。

M8-SAFE-01 增量（开发中）：计划创建会先核对目标圈子及 OWNER/ADMIN 权限，再审核名称与目标。审核拒绝、待修改或不可用时不创建计划，返回原审核错误及私有 `draftId`/`draftSaved`；只有本人可在内容安全草稿箱查看失败请求，站内信不含正文。计划创建稿可用 `POST /api/v1/groups/:groupId/plans/drafts/:draftId/update|retry` 编辑与显式重试；重试重新审核并在同一事务内消费草稿与创建计划，真实数据库并发/HTTP 联调仍待验收，见 [修改稿契约](content-safety-draft-contract.md)。

计划更新也先核对当前管理权与 `DRAFT`/`PUBLISHED` 状态，再审核新名称/目标；审核未通过时原计划与规则版本不变，本人私有修改稿可在草稿箱查看或删除。已有计划修改稿可用 `POST /api/v1/plans/:id/drafts/:draftId/update|retry` 编辑与显式重试；重试重新校验权限、状态和文字审核，审核通过后原子消费草稿并更新计划。

产品规则见 [M12-PM-01](m12-pm-01-plan-task-decisions-20261118.md)。全部接口要求有效小程序 access token，使用 `/api/v1` 与公共响应信封。无读取权及不存在均返回 404，有读取权但无管理权返回 403，非法状态返回 409。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/groups/:groupId/plans` | 创建草稿，必带 `Idempotency-Key`；同创建者同键同参返回原计划 |
| GET | `/groups/:groupId/plans?page=1&pageSize=20` | 稳定倒序分页；成员仅见非草稿，圈主见全部，管理员另见自己草稿 |
| GET | `/plans/:id` | 计划详情与任务列表；非管理者不见草稿任务 |
| POST | `/plans/:id/update` | 草稿可改名称/目标/时区/日期；已发布修改时区/日期会生成新规则版本 |
| POST | `/plans/:id/publish` | 草稿发布，不自动发布下属任务；重试幂等 |
| POST | `/plans/:id/end` | 结束计划，不自动结束任务；重试幂等 |
| POST | `/plans/:id/archive` | 已结束计划归档；重试幂等 |
| POST | `/plans/:id/tasks/:activityId/bind` | 绑定本圈 `CHECKIN` 任务，body 可含 `requiredInPlan`，默认 true |
| POST | `/plans/:id/tasks/:activityId/required` | 调整已绑定任务的必做标志 |
| POST | `/plans/:id/tasks/:activityId/unbind` | 移出任务，重试幂等 |

创建字段：`name` 为去空白后 2–60 字，`goal` 最多 500 字，`timezone` 默认为 `Asia/Shanghai`，`startDate` 必填且为 `YYYY-MM-DD`，`endDate` 可选且不得早于开始日。活动创建也可带 `planId` 和 `requiredInPlan`，但仅圈主或计划创建者管理员可用；旧活动默认 `planId=null`，独立任务不带必做语义。跨圈、个人活动和 `SIGNIN` 不可进入计划。任务与计划日期窗口必须有交集。

计划生命周期为 `DRAFT→PUBLISHED→ENDED→ARCHIVED`。计划详情和列表返回 `ruleVersion`、`ruleEffectiveAt`。草稿编辑更新版本 1 快照；发布后修改时区、日期、必做、迁入和迁出均生成新版本，记录服务端生效时间及任务集合快照，旧版本不回写。`plan_task_changes.effective_at` 与新快照时间一致。圈子解散同事务结束其中已发布计划，草稿无法继续发布。计划发布/结束均不自动改变任务状态。圈子当日完成公式及新榜值仍属 M14。

迁移：`20261118130000_m12_be_03_plans` 与后续规则版本增量迁移；回滚脚本位于 `prisma/rollbacks/`。回滚会删除计划、任务关联和变更历史，只可在隔离环境或确认无后续数据依赖时执行。

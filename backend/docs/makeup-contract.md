# M4-BE-08 补卡契约

> 2026-12-21：补卡模块已从产品 API 卸载，包括规则配置、申请、审批、提交及私有稿重试。下文仅为历史契约。历史记录/统计兼容保留。见 [关闭契约](retired-features-contract.md)。

M8-SAFE-01 审批评语失败恢复（开发中）：审批人先核对申请仍为 `PENDING` 且未过期，才审核非空评语；微信未明确通过时不改变审批状态，将审批动作与评语保存为本人加密 `MAKEUP_ACTION` 私有稿，并发 `CONTENT_ACTION_NEEDS_EDIT` 固定站内信。`POST /makeup-requests/:id/drafts/:draftId/update` 只编辑评语，保留原审批动作及 7 天期限；`POST /makeup-requests/:id/drafts/:draftId/retry` 重验当前审批权、状态与微信结论，通过后在审批事务内按草稿更新时间消费并写原有审计/Outbox。驳回评语不可清空；已处理、过期或并发变更拒绝重试。真实数据库草稿迁移与 HTTP 鉴权联调待验收。

M8-SAFE-01 补卡申请理由失败恢复（开发中）：申请前先核对活动成员资格、活动状态、规则启用与目标日期窗口，再送微信文字审核；未通过时仅保存本人加密 `MAKEUP_ACTION` 私有申请稿和不含正文的 `CONTENT_SUBMISSION_NEEDS_EDIT` 站内信，不创建申请或占用额度。`POST /api/v1/activities/:id/makeup-requests/drafts/:draftId/update` 可编辑完整申请且保留原幂等键；`POST /api/v1/activities/:id/makeup-requests/drafts/:draftId/retry` 用原键重新校验权限、日期、额度与微信文字，成功后在申请事务内按草稿更新时间消费草稿，再写申请、审计和 Outbox。审核失败保留草稿，编辑不延长首次创建起 7 天期限。迁移和真实数据库并发/HTTP 鉴权联调未完成。

## 口径与状态

仅已发布或已结束的打卡活动可申请过去的应打卡业务日，日期按活动时区计算，窗口截止于目标日后第 `requestWindowDays` 天结束时。产品口径真源：[m4-pm-02-signin-makeup-decisions.md](m4-pm-02-signin-makeup-decisions.md)（含 **2026-11-19** 修订）：默认关闭；开启后默认 7 天窗口、目标业务日所在自然月额度 1、无活动总额、**须审批**、不恢复连续、不计排行榜。月归属采用目标业务日期。

**主路径：** 成员发起补卡申请 → **群组由圈主（OWNER）审核** / 个人活动由创建者审核 → 通过后本人补交。**补卡禁止二维码/扫码**（与 SIGNIN 扫码签到完全分离）。

状态：`PENDING → APPROVED → COMPLETED`，或 `PENDING → REJECTED`；未完成申请超过窗口即视为 `EXPIRED`，申请下一次时持久化过期状态。`PENDING`、`APPROVED` 预占额度；`REJECTED`、`EXPIRED` 释放额度；`COMPLETED` 永久消耗额度，原打卡删除、作废也不返还。一次目标日只能有一个有效申请；已有有效打卡时不得申请。规则快照保存在申请中，修改规则不改变已受理申请的连续天数与排行属性。

## API

全部路径以 `/api/v1` 为前缀，需小程序 Bearer。分页 `page` 从 1 起，`pageSize` 默认 20、最大 100，按 `createdAt DESC,id DESC`。资源不属于本人、非活动成员或非审批人时返回 404。

- `GET /activities/:id/makeup-rule`：成员读取规则。
- `PUT /activities/:id/makeup-rule`：**群组=圈主 OWNER** / 个人=活动创建者 设置规则；幂等同值不产生事件。字段 `enabled:boolean`、`requestWindowDays:1..365`、`monthlyQuota:1..31|null`、`activityQuota:1..1000|null`、`requiresApproval:boolean`（群组强制 `true`）、`restoreStreak:boolean`、`countForLeaderboard:boolean`。`null` 表示不限额；降低额度不得低于已占用量。
- `POST /activities/:id/makeup-requests`：成员发起申请；`Idempotency-Key` 为 8–80 位字母、数字、`_` 或 `-`；正文 `{targetDate:"YYYY-MM-DD",reason?:string}`。同键同内容返回原申请，同键异内容 409。
- `GET /me/makeup-requests`：本人申请列表。
- `GET /activities/:id/makeup-requests`：审批人（群组圈主 / 个人创建者）申请列表。
- `POST /makeup-requests/:id/approve` 与 `/reject`：**仅审批人**；可传 `comment`，驳回必填。相同审批结果及评语可重试。群组 ADMIN/MEMBER 调用 → 404/403。
- `POST /makeup-requests/:id/submission`：本人补交，需 `Idempotency-Key`，正文与普通打卡一致但不传 `activityId`。返回 `requestId,submissionId,versionId,targetDate,actualSubmittedAt`。普通打卡内容规则、附件绑定、每日次数上限和位置校验仍适用。提交使用服务端当前时间作为 `submittedAt`，不改写原记录时间。**无扫码补交接口。**

补卡申请的非空 `reason` 与审批的非空 `comment` 写入前须通过微信文本审核；拒绝、待复核或接口不可用时不写入申请/审批结果。同键同参申请和相同审批结果重试沿用既有结果，不重复审核。

错误码：`VALIDATION_FAILED` 400，`RESOURCE_NOT_FOUND` 404，`CONFLICT` 409，`MAKEUP_WINDOW_EXPIRED` 409，`MAKEUP_QUOTA_EXCEEDED` 409，`CHECKIN_DAILY_LIMIT_REACHED` 409。重复提交同键返回同一结果；不同键请求已完成申请返回冲突。

## 事务与恢复

活动行锁串行化规则、申请和补交；补交事务再锁申请行和目标日统计行。申请表有 `(userId,requestKey)` 唯一约束以及活动、用户、目标日有效申请部分唯一索引。补交事务同时写申请状态、补卡记录、普通打卡记录及版本、附件、位置、日统计、审计与 Outbox；失败整体回滚。补卡记录触发器验证申请和打卡的活动、用户、目标日、实际提交时间一致。历史查询读取普通打卡记录；现有日统计会随删除、恢复、作废重新计算有效记录数。连续天数和排行榜属性留在补卡记录，后续统计消费者应按该快照口径计算。

本卡新增 `Makeup.RuleUpdated.v1`、`Makeup.Requested.v1`、`Makeup.Approved.v1`、`Makeup.Rejected.v1`、`Makeup.Completed.v1`。旧 `Checkin.Submitted.v1` 在补卡场景增加可选 `source:"MAKEUP"` 和 `makeupRequestId`，旧消费者可忽略；普通打卡事件不变。所有事件均经现有 Outbox 包装，包含 `eventId,eventType,version,aggregateId,occurredAt,requestId,payload`。当前 Worker 注册版本并幂等消费为空操作，统计任务接入前不得声称排行与连续天数投影已完成。无新增队列或环境变量。

数据库：`20261116230000_m4_be_08_makeup` 独立迁移；回滚脚本 `prisma/rollbacks/20261116230000_m4_be_08_makeup.down.sql` 只允许空申请、空补卡记录时执行。已有申请时应先恢复数据库备份或按运营流程清空数据再回滚，不修改历史迁移。

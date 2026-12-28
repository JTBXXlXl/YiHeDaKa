# 活动 API、规则与生命周期契约

核对日期：2026-12-26。实现：[ActivityController](../../../src/modules/activity/activity.controller.ts)、[DTO](../../../src/modules/activity/activity.dto.ts)、[ActivityService](../../../src/modules/activity/activity.service.ts)。

## 创建与更新

POST /api/v1/activities 创建草稿，要求有效会话及 Idempotency-Key。type 只允许 CHECKIN，title 为 2–100 字，targetCheckinDays 为必填整数 1–366；timezone 可选，默认 Asia/Shanghai。支持说明、封面、概述媒体、可见性、加入策略、参与模式和互动开关。

创建圈内任务必须同时提供同圈 planId；groupId 非空、planId 为空的独立任务被拒绝。个人普通活动仍允许，但不能使用历史 personal-reading-v1 容器。requiredInPlan 为兼容字段：计划内任务固定保存/返回 false；个人普通活动无计划时返回 null。不能通过模板绕过限制。

客户端不得传 startAt、endAt 或 rules.frequencyType/weekdays/customDates。服务端以创建时刻作为 startAt，并按 targetCheckinDays 和活动时区推导 endAt 为最后业务日次日午夜，频率固定 DAILY。更新天数时保留本轮 startAt、重算 endAt。计划的 startDate/endDate 是另一套日期字段，不可混用。

rules 支持成对的 dailyStartTime/dailyEndTime、dailySubmissionLimit（1–10）、contentRule 和 allowViewOthers。内容规则可包含文字、图片、文件、视频、位置、音频及 minimumContentTypes；小程序当前关闭位置输入，不能把后端字段存在解释为客户端可用定位。

POST /activities/:id/update 为实际编辑路径，不能改 type、groupId、planId 或 requiredInPlan。DRAFT 可改 DTO 允许的字段；PUBLISHED 不允许改 timezone、visibility、joinPolicy、rules，但允许标题、说明、封面/概述媒体、targetCheckinDays、openToMembers、interactionEnabled。目标天数变化推进发布后规则版本；旧版本保留。到期后的有效 ENDED 不允许普通编辑。

## 生命周期与读取

- GET /activities：可按 groupId/status 分页；page=1、pageSize=20，最大 100。列表隐藏 SIGNIN、圈内独立任务和旧个人阅读容器。
- GET /activities/:id：按创建者、活动成员、有效圈成员或个人可发现活动摘要权限返回；不提供关闭活动的详情。
- POST /activities/:id/publish：草稿发布。
- POST /activities/:id/end：结束已发布活动。
- POST /activities/:id/archive：已结束活动归档。
- POST /activities/:id/reopen：有效 ENDED 可显式重开，body 为 targetCheckinDays 和 expectedRuleVersion；DRAFT、有效 PUBLISHED、ARCHIVED 不能重开。

PUBLISHED 在 now >= endAt 时立即按 ENDED 读取和限制写入，不等待 Worker；Worker 再补齐持久状态、ACTIVITY_END_EXPIRED 审计和 Activity.Ended 事件。归档/重开遇到到期未落库时，在同一事务补齐结束。归档不可重开。

重开以锁内当前时刻为新 startAt，生成新窗口与规则版本，保留成员、计划、历史打卡和旧快照。expectedRuleVersion 过期返回 409，客户端应重读详情确认结果，不盲目换版本重试。目标进度按本轮统计，全历史记录与原有日额度不重置。所属计划和圈资格仍需复核。

## 参与、内容与访问

圈内 openToMembers=true 允许 ACTIVE 圈成员首次提交时自动建立活动成员关系；false 要求同时是 ACTIVE 活动成员。个人活动返回 openToMembers=false。canSubmit 同时检查活动状态、业务时间窗及成员资格；canManage、canInvite、canViewProgress 按服务端权限返回。补卡 capabilities 固定关闭。

封面和概述媒体绑定与资料写入同事务，拒绝 deletedAt 非空文件。live 下图片/音频展示要求 auditStatus=PASSED 且微信结果匹配当前 objectKey/etag；文档、压缩包、视频跳过微信媒体审核，但仍受文件审核和对象权限约束。详情/列表隐藏无展示资格的媒体 ID。

interactionEnabled 默认 true；关闭后历史赞评可读，普通新增互动受限，圈主点评按独立规则判断。具体回复和点评权限见互动 Controller/Service，不以客户端按钮代替授权。

## 审核、事务与错误

标题/说明文字审核失败时保存本人 ACTIVITY_EDIT 加密稿，不创建或修改活动；创建稿保留原幂等键。Controller 提供创建/编辑稿 update、retry 路径；重试重新审核和鉴权，并按草稿版本在业务事务内消费。具体路径见 [修改稿契约](content-safety-draft-contract.md)。

业务写入、规则快照、成员、审计、Outbox 在适用事务内提交。活动事件包括 DraftCreated、DraftUpdated、Published、Updated、Ended、Archived；Published/Ended 等当前由统计投影处理，不能再描述为尚待 M5 实现。

无读取权/不存在通常 404，有读无管理权 403，非法状态、版本或同键异参 409。完整字段与限制以当前 DTO/Service 为依据；本文不声称真机、部署或 QA 签收。

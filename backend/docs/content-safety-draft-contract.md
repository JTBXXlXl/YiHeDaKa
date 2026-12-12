# M8 内容安全失败修改稿契约（开发中）

2026-11-26 打卡创建增量：标题、正文或地点名审核失败时保存完整本人 `CHECKIN_SUBMISSION` 私有稿及原幂等键，站内信为 `CONTENT_SUBMISSION_NEEDS_EDIT`，公开打卡不创建。`POST /api/v1/checkins/activity/:activityId/drafts/:draftId/update|retry` 允许本人编辑、显式重试；活动 ID 和可选补卡申请 ID 固定，重试重新校验权限、状态、附件、额度和微信结果，通过后在打卡事务内按草稿更新时间消费。详见 [打卡创建契约](checkin-contract.md)。

2026-11-26 群管理增量：移除、禁用、恢复普通成员的非空原因审核失败时，目标群组 ID、目标用户 ID、固定动作 `REMOVE`/`DISABLE`/`ENABLE` 和原因保存为本人 `GROUP_MANAGEMENT` 加密稿；禁用稿另存可选期限。站内信仅含 `CONTENT_ACTION_NEEDS_EDIT` 固定摘要。`POST /api/v1/groups/:id/members/:userId/:action/drafts/:draftId/update|retry` 允许本人编辑原因并显式重试（`:action` 为 `remove`、`disable` 或 `enable`；禁用可编辑期限）；成功后在管理事务内按草稿版本消费。见 [群管理契约](group-management-contract.md)。

2026-11-26 举报处理增量：处理结论 `resolution` 微信审核失败时，保存当前举报 ID、固定处理状态/动作及可编辑说明为本人 `REPORT_ACTION` 私有稿，原举报状态不变，站内信为 `CONTENT_ACTION_NEEDS_EDIT`。本人可用 `POST /api/v1/content-reports/:id/review/drafts/:draftId/update|retry` 编辑说明并显式重试；重试复核当前审核权限与状态，通过后在处理事务内按草稿更新时间消费，执行原处理、审计与通知。编辑不延长 7 天期限；状态变化或草稿版本冲突拒绝写入。真实数据库并发与 HTTP 鉴权联调待验收。

2026-11-26 举报创建增量：先核对目标存在、当前可见且非本人内容，再对非空描述做微信文字审核；未通过时不创建举报行，只保存本人加密 `REPORT_ACTION` 私有稿与 `CONTENT_ACTION_NEEDS_EDIT` 固定站内信。快照包含举报目标类型/ID、原因和描述。本人可通过 `POST /api/v1/content-reports/:id/drafts/:draftId/update|retry` 编辑原因/描述并显式重试，目标类型与 ID 不可修改。重试重新核对当前可见性及微信结果，通过后在举报创建事务内按草稿更新时间消费；版本冲突或重复举报不创建新行。举报处理说明仍待单独实现；真实草稿迁移和 HTTP 鉴权联调未完成。

2026-11-26 补卡审批增量：审批/驳回评语审核失败时，目标为补卡申请 ID，私有 `MAKEUP_ACTION` 快照只含固定审批动作与可编辑评语，站内信为 `CONTENT_ACTION_NEEDS_EDIT`。本人可用 `POST /api/v1/makeup-requests/:id/drafts/:draftId/update|retry` 修改评语并显式重试；通过后在审批事务内按草稿版本消费。若申请已处理、窗口到期或审批权撤销，保持原业务状态并拒绝重试。详见 [补卡契约](makeup-contract.md)。

2026-11-26 上传文件名增量：首次创建上传会话时，若有关联活动，先复核当前上传资格；微信文本审核拒绝或不可用时，将原始文件名、类别、大小、MIME、批次、可选活动 ID 与原 `Idempotency-Key` 保存为本人加密 `UPLOAD_INTENT` 私有稿，发送不含文件名的 `CONTENT_UPLOAD_NEEDS_EDIT` 站内信，不创建上传会话。已有同键上传会话不重复审核。本人可用 `POST /api/v1/uploads/drafts/:draftId/update` 编辑完整上传参数，或 `POST /api/v1/uploads/drafts/:draftId/retry` 显式重试；关联活动 ID 不可变。重试复用原键，重新验证类型/大小、当前上传资格与微信文件名结果；审核通过后在上传会话事务内按草稿更新时间消费，创建会话、审计与 Outbox。审核失败保留原稿，编辑不延长原 7 天期限。草稿不含文件字节或上传凭证；客户端仍须重新选择对应本地文件后上传，前端交互和真实数据库并发/HTTP 鉴权联调待完成。

2026-11-26 补卡申请增量：申请理由审核失败时保存目标活动 ID、目标日期、理由与原创建请求键为本人 `MAKEUP_ACTION` 私有稿，站内信为 `CONTENT_SUBMISSION_NEEDS_EDIT`。本人可用 `POST /api/v1/activities/:id/makeup-requests/drafts/:draftId/update|retry` 编辑与显式重试；重试重新检查申请资格、窗口、额度和微信文字，在申请事务内按草稿更新时间消费。审核失败不生成补卡申请；审批评语失败恢复另行实现。详见 [补卡契约](makeup-contract.md)。

2026-11-26 活动创建增量：创建前校验 `Idempotency-Key`、目标圈子 OWNER/ADMIN 权限及可选计划关联资格，再审核标题/说明。审核失败时保存完整创建 DTO 与原幂等键为本人加密 `ACTIVITY_EDIT` 私有稿，固定站内信不含正文，不创建活动。本人可用 `POST /api/v1/activities/drafts/:draftId/update` 编辑完整创建 DTO，或 `POST /api/v1/activities/drafts/:draftId/retry` 显式重试。重试复用原键，复核权限与微信文本结果，在活动创建事务内按草稿更新时间消费后写活动、规则、审计与 Outbox；审核失败保留原稿，编辑不延长原 7 天期限。旧版无原键草稿拒绝重试以避免重复创建；真实数据库并发和 HTTP 鉴权联调待验收。

2026-11-26 互动恢复增量：`POST /api/v1/checkins/:id/comments|reviews` 及回复在文字送审前核对打卡访问、点评资格、互动开关与回复目标。审核未通过时原错误的 `details` 返回 `draftId`/`draftSaved`；本人加密 `INTERACTION` 草稿保存评论或点评种类、正文、回复目标、附件 ID 与批次 ID，站内信为不含正文的 `CONTENT_INTERACTION_NEEDS_EDIT`。`GET /api/v1/checkins/:id/interactions/failed` 返回本人在该打卡下至多 100 条未过期失败记录，不计入公开评论或点评数；草稿列表/详情仍可按草稿箱 API 读取。`POST /api/v1/checkins/:id/interactions/drafts/:draftId/update` 编辑正文与附件，保留原互动种类、回复目标和首次创建起 7 天期限；`POST /api/v1/checkins/:id/interactions/drafts/:draftId/retry` 用原请求键重新核对当前权限、附件和微信文字结果。审核通过后在创建互动的同一事务内按草稿更新时间消费草稿，写互动、审计及通知；审核失败保留草稿，并发编辑或重复重试拒绝。迁移、真实数据库并发及 HTTP 鉴权联调待验收。

2026-11-26 活动编辑增量：编辑前确认本人是活动创建者、活动仍为 DRAFT/PUBLISHED，且所属圈成员资格有效，再审核新标题和说明。审核失败时将目标活动 ID 和完整更新 DTO 保存为本人加密 `ACTIVITY_EDIT` 私有稿，固定种类站内信为 `CONTENT_DRAFT_NEEDS_EDIT`；旧活动及已发布版本保持不变。本人可用 `POST /api/v1/activities/:id/drafts/:draftId/update` 编辑，或 `POST /api/v1/activities/:id/drafts/:draftId/retry` 显式重试。重试重新校验 DTO、活动状态/权限及微信文字结果；通过后在原活动更新事务内按草稿更新时间消费，并执行活动写入、审计和 Outbox。审核失败保留原稿，编辑不延长首次创建起 7 天的期限；真实数据库并发和 HTTP 鉴权联调仍待验收。

2026-11-26 模板更新增量：更新前确认模板仍为 ACTIVE、非 OFFICIAL，且本人是个人模板所有者或有效圈子的 OWNER/ADMIN；同时先核对新分类有效。之后才审核新名称、描述和标题模板。审核失败时将目标模板 ID 和完整更新 DTO 保存为本人加密 `TEMPLATE_EDIT` 私有稿，发送固定种类站内信，原模板保持不变。本人可用 `POST /api/v1/activity-templates/:id/drafts/:draftId/update` 编辑，或 `POST /api/v1/activity-templates/:id/drafts/:draftId/retry` 显式重试。重试重新验证 DTO、权限、模板状态及微信审核；通过后在同一事务内按更新时间消费草稿、更新模板、写审计与 Outbox。失败保留草稿；编辑不延长原 7 天期限。真实数据库并发和 HTTP 鉴权联调待验收。

2026-11-26 模板创建增量：PERSONAL/GROUP 模板创建先校验分类有效、圈模板的 OWNER/ADMIN 管理权及 scope/groupId 一致性，再审核名称、描述和标题模板。审核失败时保存完整创建 DTO 与原 `Idempotency-Key` 为本人加密 `TEMPLATE_EDIT` 私有稿，发送 `CONTENT_DRAFT_NEEDS_EDIT` 固定站内信；原键派生稳定草稿键，不创建共享模板行。本人可用 `POST /api/v1/activity-templates/drafts/:draftId/update` 编辑完整创建 DTO，或 `POST /api/v1/activity-templates/drafts/:draftId/retry` 显式重试。重试复用原键，重新校验分类/圈管理权和微信文本结果，在创建模板事务内按草稿更新时间消费并写审计与 Outbox。审核失败保留原稿，编辑不延长原 7 天期限。旧版未含原键的草稿拒绝重试，避免重复创建；真实数据库并发及 HTTP 鉴权联调待验收。

2026-11-26 计划创建增量：先确认用户是目标有效圈子的 OWNER/ADMIN，再审核计划名称与目标；审核失败时将 `groupId`、规范化名称/目标、时区及日期保存为本人加密 `PLAN_EDIT` 私有稿，发送 `CONTENT_DRAFT_NEEDS_EDIT` 固定站内信，不创建计划或共享 `plans.status=DRAFT` 行。原创建幂等键派生稳定草稿请求键；本人可用 `POST /api/v1/groups/:groupId/plans/drafts/:draftId/update` 编辑创建稿，或 `POST /api/v1/groups/:groupId/plans/drafts/:draftId/retry` 显式重试。重试重新验证目标圈子、创建 DTO、当前管理权限及微信文字结果；通过后在同一事务内按更新时间消费草稿并创建计划、规则版本、审计与 Outbox。审核失败保留原稿，版本冲突返回 409；编辑不延长原 7 天期限。真实数据库并发及 HTTP 鉴权联调仍待验收。

2026-11-26 计划编辑增量：服务端先核对当前用户可管理目标计划，且计划仍为 `DRAFT` 或 `PUBLISHED`，才对新名称/目标执行文字审核；审核未通过时只保存本人私有 `PLAN_EDIT` 修改稿，旧计划和规则版本保持不变。事务中继续复查权限、状态和日期窗口。本人可用 `POST /api/v1/plans/:id/drafts/:draftId/update` 编辑或 `POST /api/v1/plans/:id/drafts/:draftId/retry` 显式重试；重新校验 DTO、当前管理权和微信文字结果，审核失败保留原稿，审核通过后在同一计划事务内按更新时间消费草稿并更新计划、规则版本、审计与 Outbox；并发修改或重复重试返回 409。编辑不延长原 7 天期限。

2026-11-26 圈子创建增量：名称、描述或标签审核失败时，将完整规范化创建请求保存为本人私有 `GROUP_EDIT` 草稿并发送固定种类站内信；原 `Idempotency-Key` 派生稳定草稿请求键，同键同参复用，审核未通过不创建圈子。本人可用 `POST /api/v1/groups/drafts/:draftId/update` 提交完整创建 DTO 编辑，或用 `POST /api/v1/groups/drafts/:draftId/retry` 显式重试。重试重新审核最新文本，失败保留原稿；明确通过后在同一事务内以更新时间为版本条件消费草稿、创建圈子并写审计与 Outbox。草稿变化或过期返回 409；编辑不延长原 7 天期限。

2026-11-26 圈子编辑增量：服务端先核对目标圈子为有效状态且当前用户是有效 OWNER/ADMIN，才调用文字审核并保存失败修改稿；无读取权返回 404，有读取权但无编辑权返回 403。修改稿仅保存请求 DTO 快照和目标圈子 ID，审核失败时原圈子值不变；成功写入事务仍重新核对权限和状态。已有圈子的编辑稿可用 `POST /api/v1/groups/:id/drafts/:draftId/update` 更新请求 DTO，或 `POST /api/v1/groups/:id/drafts/:draftId/retry` 显式重试；编辑不延长 7 天期限。重试重新送审并复查当前编辑权，在同一 PostgreSQL 事务内以草稿更新时间为版本条件消费草稿、更新圈子、写审计与 Outbox；版本冲突返回 409。审核失败保留原稿。

`GET /api/v1/content-safety/drafts`、`GET /api/v1/content-safety/drafts/:id`、`DELETE /api/v1/content-safety/drafts/:id` 使用微信 Bearer，只能操作本人且未过期的修改稿；不存在、他人的或已过期的详情统一 404。列表默认 `page=1,pageSize=20`，最大 100，只返回 ID、类型、审核结果类别和时间，不含正文；详情在服务端解密后仅向本人返回可编辑请求快照。删除他人或不存在的草稿返回 404。

打卡状态操作的 `CHECKIN_ACTION` 稿保存操作类型、原幂等键和原因，仅本人可通过 `POST /api/v1/checkins/:id/status-drafts/:draftId/update|retry` 编辑原因或重试。重试保留原操作与请求键，复核当前权限、状态和微信结果；通过后在状态事务内按更新时间消费草稿。失败不改变原打卡状态。

打卡版本编辑也用 `CHECKIN_ACTION` 本人私有稿，操作类型为 `EDIT`，保存完整请求 DTO 与原幂等键；编辑和重试接口见 [打卡生命周期契约](checkin-lifecycle-contract.md)。审核失败不创建版本；明确通过后在版本事务内消费原稿。

成员分组名称创建失败时使用 `CATEGORY_EDIT` 私有稿，目标为原圈 ID；本人可通过 `POST /api/v1/groups/:id/member-categories/drafts/:draftId/update|retry` 编辑名称或重试。重试复核当前分类管理权限和微信结果，并在创建事务内按更新时间消费草稿。

当前已接用户资料昵称/简介审核失败路径。审核仍返回原错误码和 HTTP 状态，`details` 增加 `draftId`、`draftSaved`；只有草稿和固定种类站内信在同一数据库事务写入成功时才返回 `draftSaved=true`。资料旧公开值不变。草稿使用独立 `CONTENT_SAFETY_DRAFT_KEY` 的 AES-256-GCM 密文，密钥由服务端注入；旧钥仅用于轮换窗口解密。正文、文件名和密钥不进入站内信。生产模式缺 32 字节草稿密钥时拒绝启动。

资料修改稿可用 `PUT /api/v1/me/profile/drafts/:id`（资料更新 DTO）编辑，以及 `POST /api/v1/me/profile/drafts/:id/retry` 显式重试。编辑仅接受本人、未过期且类型为 `PROFILE_EDIT` 的修改稿，不延长原期限。重试重新执行资料文件权限、文字审核和输入校验；审核不通过时保留原稿。审核通过后，以修改稿更新时间作版本条件，在同一数据库事务内关闭修改稿并更新资料；并发编辑或重复重试返回 409。原资料在审核失败期间保持不变。

每个草稿从首次创建起固定 7 天，读接口在到期瞬间隐藏；Worker 有界批次清除过期行，注销事务立即删除本人草稿。对应站内信到期后保留固定摘要，但隐藏草稿目标 ID。迁移为 `20261126101500_m8_content_safety_drafts`，须按版本顺序在目标环境部署；迁移和真实数据库鉴权/清理尚未验收。除资料编辑外的审核入口仍待逐项接入；其他类型修改稿没有通用重试 API，不能宣称全入口恢复完成。

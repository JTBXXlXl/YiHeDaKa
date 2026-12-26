# M2-BE-03 活动 API/事件契约 v1（待联调）

> 2026-12-21 范围收缩（优先于下文历史口径）：仅允许创建 CHECKIN；圈内活动必须带同圈 planId。普通列表排除 SIGNIN、圈内独立任务和书籍个人阅读容器；旧独立任务/阅读容器详情不可用，历史数据保留。见 [关闭契约](retired-features-contract.md)。

## P1-01 到期写入一致性与显式重开（2026-12-21）

以下用户确认增量优先于下文历史生命周期限制：到达 `endAt` 的 `PUBLISHED` 按 `ENDED` 处理，不等待 Worker。普通编辑/发布返回既有 `409 CONFLICT`；上传和邀请不因数据库尚为 PUBLISHED 而继续放行。创建者可立即归档有效 ENDED；同一事务补齐到期结束状态、`ACTIVITY_END_EXPIRED` 审计、`Activity.Ended`（reason=EXPIRED，endedAt=endAt），再写归档与事件，任一步失败整体回滚。重复归档不重复事件。

新增 `POST /api/v1/activities/:id/reopen`（AccessGuard、活动创建者及原有效成员/圈管理权限）：请求 `{targetCheckinDays, expectedRuleVersion}`，前者为整数 1–366，后者为详情 `ruleVersion` 的正整数。允许有效 ENDED（包含到期未落库和手动结束）；DRAFT、仍有效 PUBLISHED、ARCHIVED 返回 409。保留所属圈、计划、成员和内容规则；所属计划须仍为 DRAFT/PUBLISHED 且时间范围有重叠，圈管理资格按现有策略复核。无新的公开读权限。

用户确认重开为新一轮：`startAt=锁内服务端当前时刻`，`targetCheckinDays=本轮天数`，结束于本轮最后业务日之后的活动时区午夜，`publishedAt` 更新、`endedAt=null`。历史打卡记录和历史规则快照保留；目标完成天数只计本轮开始后提交且目标日在本轮范围内的有效记录，同日旧轮记录不会计入本轮。全历史统计和既有每日提交次数限制不重置。

重开事务推进规则版本并保存新窗口快照，生效业务日为本轮开始当天；写 `ACTIVITY_REOPEN` 审计和既有 `Activity.Published.v1`（reason=REOPENED、ruleVersion），沿用既有统计消费者。若旧行已到期，同事务先补齐结束事件。`expectedRuleVersion` 在行锁内复核，重复/过期请求返回 409，不重新计算并反复延长；未知结果客户端应 GET 详情确认当前版本/窗口，不自动更新版本盲重试。这是版本条件操作，不承诺同键响应重放。

无 schema/迁移变更；不批量处理任何存量数据。本轮未新增小程序重开按钮；前端接入应显式确认新一轮、显示天数、带详情版本并刷新状态，普通编辑不可替代重开。验证与限制见 [P1-01 回归记录](p1-01-expiry-consistency.md)。

2026-12-16 活动天数唯一窗口增量：创建/更新不再接受客户端 `startAt`/`endAt` 与 `rules.frequencyType`/`weekdays`/`customDates`（再传则校验失败）。`targetCheckinDays`（1–366）创建必填，不可清空；服务端固定每日打卡，并以 `startAt=now`（创建）或保留原开始时间（更新）推导 `endAt`（目标最后业务日次日本地午夜）。响应仍返回推导后的起止与 `frequencyType=DAILY`。历史非每日或无结束时间活动只读兼容。见 [决策记录](m2-activity-days-only-20261216.md)。

2026-12-16 自愿参与增量：创建活动不再提供“计划内必做”设置；兼容旧请求的 `requiredInPlan`，计划任务固定保存/返回 false、独立任务返回 null。计划与圈子的必做规则均停用，原有打卡次数、任务自身进度、历史记录保留。详见 [计划契约](plan-contract.md)。

2026-12-16 自动结束增量：`PUBLISHED` 活动在服务端时间 `now >= endAt` 时视为 `ENDED`，详情与列表立即按结束态返回，`expired=false`、不可提交或邀请；`status=PUBLISHED` 分页排除到期任务，`status=ENDED` 分页包含到期任务，计数与列表口径一致。Worker 启动时立即扫描，随后每秒处理最多 100 条到期活动，事务内更新 `status=ENDED`、`endedAt=endAt`，写系统审计 `ACTIVITY_END_EXPIRED`（无用户 actor）及 `Activity.Ended`（`reason=EXPIRED`）。多 Worker 使用行锁跳过已锁记录；手动结束与自动结束不会重复产生结束事件。停机期间到期的活动启动后补处理，失败事务下次重试；无 `endAt`、DRAFT、ENDED、ARCHIVED 不处理。记录保留，不自动归档，补卡规则不变。见 [本机验收记录](m2-be-03-expiry-20261216.md)。

M8-SAFE-01 增量（开发中）：活动创建先校验幂等键、圈子/计划资格，再审核标题和说明；失败时保存完整创建 DTO 及原幂等键为本人加密 `ACTIVITY_EDIT` 私有稿，不创建活动。活动编辑前核对创建者、DRAFT/PUBLISHED 状态和圈成员资格，再审核新标题/说明；失败时保存完整更新 DTO 和活动 ID 为本人私有稿，原活动不变。创建稿与编辑稿均可由本人编辑、显式重试；通过后在各自活动事务内消费草稿，见 [修改稿契约](content-safety-draft-contract.md)。

M8-SAFE-02 附件绑定增量：活动创建或编辑绑定封面、概述媒体时，先在事务内锁定文件并拒绝 `deletedAt` 非空的文件，包括原概述中沿用的 `BOUND` 引用。原有 live 模式图片/音频类型与 10 MiB 限制继续适用；历史关联不因本检查自动删除，公开读取仍须微信当前对象审核通过。

产品口径见 [M2-PM-02](m2-pm-02-activity-decisions.md)。所有路由属于 `/api/v1/activities`，要求有效 access token，使用公共响应信封、requestId、严格 DTO 和 `page`/`pageSize`（默认 1/20、最大 100）。无读取权与不存在均 404；角色不足 403；状态冲突或同幂等键异参 409。客户端应按服务端返回的 `status` 和 `capabilities` 控制按钮，不自行推导群组权限。

| 方法 | 路径 | 结果 |
| --- | --- | --- |
| POST | `/activities` | 创建草稿；必带 `Idempotency-Key`，同用户同键同参返回首次结果 |
| GET | `/activities` | 当前用户可见活动稳定分页；可用 `groupId` 和 `status` 筛选 |
| GET | `/activities/:id` | 详情或受限公开摘要，含 `capabilities` |
| POST | `/activities/:id/update` | 创建者编辑草稿；发布后仅标题/说明 |
| POST | `/activities/:id/publish` | DRAFT→PUBLISHED，重复返回当前状态 |
| POST | `/activities/:id/end` | PUBLISHED→ENDED，重复返回当前状态 |
| POST | `/activities/:id/archive` | ENDED→ARCHIVED，重复返回当前状态 |

M12-BE-01：`GET /activities?groupId=<UUID>&page=1&pageSize=20` 只返回指定有效圈子的可见任务，按创建时间和 ID 倒序稳定分页。有效圈成员可见已发布、已结束、已归档任务；草稿仅创建者可见。非成员、退圈成员和跨圈查询均返回 404，不暴露任务数量。无 `groupId` 时保留原有列表行为。

M12-BE-02 增量：创建/更新任务可提交 `coverFileId`（单张图片 UUID）与 `overviewMediaFileIds`（最多 9 张图片、1 个视频、1 个音频，合计最多 11 个）；更新时封面可传 `null`、媒体组可传空数组清除。文件须由操作者已确认上传，绑定和任务写入同一事务。详情和列表返回媒体 ID 及 `checkinUserCount`，后者按有效打卡记录的去重用户数计算。圈内任务媒体仅有效圈成员可访问；草稿媒体仅创建者可访问。文件预览仍通过 `/files/:id/access` 获取短期 URL。

M8-SAFE-02 增量：微信内容安全 `live` 模式下，活动详情与列表中的 `coverFileId`、`overviewMediaFileIds` 对非文件作者仅展示当前文件对象已获微信 `PASSED` 且文件审核状态为 `PASSED` 的 ID；待审、拒绝、旧对象审核结果和历史人工通过的文件 ID 均不展示。文件作者仍可查看本人待审附件；短期预览链接继续由文件访问接口独立鉴权。

M12-BE-03 增量：创建群组 `CHECKIN` 活动可带同圈 `planId` 和 `requiredInPlan`（省略默认 true），活动列表及详情返回当前计划归属。独立任务保持 `planId=null`、`requiredInPlan=null`；归属和必做修改走计划 API，活动更新接口不能直接修改这两个字段。详见 [计划契约](plan-contract.md)。

M12-BE-04 增量（已被 2026-12-16 天数窗口增量收紧）：创建必填 `targetCheckinDays`（1–366）；更新可改天数但不可传 `null`。天数变更时服务端重算 `endAt`。实际提交超过 `endAt` 时返回 `CONFLICT` 和「打卡时间超出结束时间」。已发布活动仅允许目标天数作为规则项变更；服务端生成新 `ruleVersion` 和 `ruleEffectiveAt`，在 `activity_rule_versions` 保存旧/新完整快照。标题、说明和概述媒体变更不推进规则版本。详情返回 `targetCheckinDays`、`ruleVersion`、`ruleEffectiveAt`，设置目标时另返回只计算当前用户有效打卡不同业务日的 `targetCheckinCompletedDays`；个人可发现活动的非成员不返回目标进度。草稿规则更新仍修改版本 1，发布后变更不改写旧版本。

创建请求含 `type`、`title`、`targetCheckinDays`，可选 `description/groupId/timezone/visibility/joinPolicy/rules`。`timezone` 为可选 IANA 时区；省略时服务端默认 `Asia/Shanghai`。`rules` 含成对 `dailyStartTime/dailyEndTime`、`dailySubmissionLimit`、`contentRule`、`allowViewOthers`；服务端存规范化快照并将频率固定为每日。详情只向创建者和有效活动成员返回完整数据，群有效成员可读取群活动规则摘要；个人 DISCOVERABLE 活动的非成员只得标题、类型、时间和加入策略。`capabilities` 为 `canManage/canSubmit/canInvite/canViewProgress`，与服务端身份同时计算。

新增 Outbox v1 事件 `Activity.DraftCreated`、`Activity.DraftUpdated`、`Activity.Published`、`Activity.Updated`、`Activity.Ended`、`Activity.Archived`，以及群解散时的 `Activity.Ended`（payload `reason: GROUP_DISSOLVED`）。aggregateType 为 `Activity`，aggregateId 为活动 UUID；payload 仅含 actorId、activityId、状态/规则版本，不含标题、说明、正文。事务内同步写活动、规则、创建者成员、审计和事件；Worker 只消费，不定义业务状态。新建迁移独立于 M2-BE-01/02，回滚须在隔离环境验证。FE 受影响卡：M2-FE-03；M2-BE-04/M4 后续依赖成员、规则与状态枚举。

## 微信小程序草稿编辑兼容入口

`POST /api/v1/activities/:id/update` 是活动编辑的唯一接口，使用 `UpdateActivityDto`、创建者鉴权、行锁事务、状态规则、审计和 Outbox 事件。微信 `wx.request` 不支持 PATCH，因此采用 POST。`type` 与 `groupId` 仍不可修改；已发布活动仍只能改标题和说明。受影响任务卡：M2-BE-03、M2-FE-03。

## M16 参与模式（M16-BE-02）

活动详情（全量及有权读取的摘要）与列表项均返回布尔 `openToMembers`。个人活动固定返回 `false`；群组任务为持久化值。仅 ACTIVE 圈成员可读取已发布群组任务摘要，圈外按现有隐藏 404 处理。`capabilities.canSubmit` 同时要求已发布、处于任务时间窗且满足参与门槛：开启模式允许 ACTIVE 圈成员；关闭模式要求 ACTIVE 圈成员和 ACTIVE 活动成员。

创建活动邀请的前置提示由前端依据活动详情 `openToMembers=false` 展示「已关闭全员参与，成员需通过活动邀请加入后才能打卡」；邀请 API 不新增提示字段。活动邀请加入资格仍要求先加入所属圈子。

计划详情 `tasks[]` 摘要同样提供 `openToMembers`。解散圈子的任务 `canSubmit=false`。

## M6 互动开关

活动创建/编辑可传 `interactionEnabled`，省略默认 true；详情、摘要与列表返回该布尔值。关闭后历史赞评只读，圈主点评仍可新增。评论回复接口及分页见 `m6-be-04-interaction-replies-20261119.md`。

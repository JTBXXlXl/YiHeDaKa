# API 公共契约 v1

全量关闭范围回归：模板创建圈内任务补齐 `planId` 透传与幂等冲突检查，个人模板创建保持兼容。见 [模板契约](template-contract.md) 与 [全量验证记录](full-jest-retirement-20261221.md)。

> 2026-12-21 产品功能关闭：补卡、书籍阅读/上传、签到 HTTP/WS 已卸载；圈子完成规则与任务解绑入口返回 404；圈内无计划独立任务不再创建、展示或继续打卡。保留个人普通打卡和计划内任务，头像/封面及打卡附件上传保留。详见 [关闭契约](retired-features-contract.md)。以下相关旧章节仅为历史记录。

P1-03：圈详情摘要、登录搜索和我的圈子增加本人有效待审申请 `applicationId`（游客为 null），撤回不再借用创建/加入接口取 ID。撤回路径、鉴权和错误码保留；见 [群组契约](group-contract.md) 与 [回归记录](p1-03-withdrawal-safety.md)。

P1-01：活动编辑、发布、上传与邀请统一有效到期状态；有效 ENDED 可立即归档，同事务补齐结束审计/事件。新增显式 `POST /api/v1/activities/:id/reopen`，用户确认允许到期/手动结束重开、归档不可重开；重置本轮窗口和目标，保留历史，使用 `expectedRuleVersion` 防止旧请求跨轮次执行。见 [活动契约](activity-contract.md)、[邀请契约](invite-contract.md)、[上传契约](upload-contract.md) 与 [回归记录](p1-01-expiry-consistency.md)。

P0-07：live 通知仅明确合法数值 `errcode=0` 认定成功；本人测试发送持久保存首次真实结果和额度快照，同键重放不重新发送或固定返回 SENT。需先应用新增结果字段迁移。见 [通知投递契约](notification-delivery-contract.md) 与 [P0-07 验证记录](p0-07-notification-result-validation.md)。

P0-06：注销确认锁定用户后在同一事务复核阻断；平台角色、圈管理员、圈主转让和新建圈主身份共享用户锁并复核 ACTIVE 状态，禁止向已注销用户授予身份。请求/响应结构不变。见 [注销契约](account-deletion-contract.md)、[圈管理契约](group-management-contract.md)、[回归记录](p0-06-account-deletion-race.md)。

P0-03：头像引用与文件 BOUND 同事务保存；自动回收排除当前及旧格式头像引用，审核展示、合规删除与账号注销清理门槛不变。替换/清空保留旧 BOUND，统一释放待完善。见 [文件契约](file-contract.md)。

P0-02：live 的视频、文档、压缩包附件绑定与既有上传/访问跳审策略统一；仍保留原归属、状态、对象及活动内容规则校验。图片/音频审核要求不变。见 [上传契约](upload-contract.md)、[文件契约](file-contract.md) 与 [生命周期契约](checkin-lifecycle-contract.md)。

2026-12-16 全部任务可选：取消计划/圈子必做配置，旧客户端不得重新启用；当天起不再产生计划/圈子必做未完成态，历史日按原规则保留。见 [计划契约](plan-contract.md) 和 [验收记录](m12-optional-tasks-20261216.md)。

2026-12-16 活动到期自动结束：替代 12 月 15 日仅标记过期的状态口径，到达 `endAt` 后按 `ENDED` 返回，进行中/已结束列表筛选与分页计数同步；Worker 自动补齐结束状态、审计和事件。详见 [活动契约](activity-contract.md) 与 [验收记录](m2-be-03-expiry-20261216.md)。

M8-SAFE-01 群管理移除、禁用、恢复成员原因失败恢复：本人私有稿编辑、显式重试路径见 [群管理契约](group-management-contract.md)。

M8-SAFE-01 举报描述失败恢复：本人可编辑、显式重试失败的举报创建稿；目标固定，审核未通过不创建举报。见 [修改稿契约](content-safety-draft-contract.md)。

M8-SAFE-01 补卡审批评语失败稿编辑与显式重试见 [补卡契约](makeup-contract.md)；审核未通过保持原审批状态，私有稿仅本人可读。

M8-SAFE-01 补卡申请理由失败稿与显式重试见 [补卡契约](makeup-contract.md)；仅本人可编辑私有稿，审核未通过不创建申请。

M8-SAFE-01 互动文字失败恢复见 [修改稿契约](content-safety-draft-contract.md)：审核失败仍返回原错误，并在私有草稿保存成功时附 `draftId`/`draftSaved`；本人可按打卡查看失败互动、编辑并显式重试。

2026-11-25 访客圈子封面与匿名完成排行增量见 [group-contract.md](group-contract.md)。

OSS-BE-02：修复 OSS 图片预览/文件下载因 `response-content-type` 导致的 400，不改 API 字段/鉴权/60 秒有效期。证据与部署步骤见 [oss-content-type-fix-20261123.md](oss-content-type-fix-20261123.md)。

OSS-BE-01 / OSS-FE-01（Review，有条件）：`grant.mode` 新增 `oss`，原上传/完成/取消/文件访问 API 不变。配置、直传/视频分片和本地对象离线迁移见 [oss-storage-contract.md](oss-storage-contract.md)。真实云/真机及历史迁移尚未签收。

REL-BE-04 本地上传流式租约与 429/409 错误语义见 [file-contract.md](file-contract.md)；COS 直传契约不变，本机验证见 [rel-be-04-local-acceptance-20261123.md](rel-be-04-local-acceptance-20261123.md)。

M8-BE-01 对象级鉴权／IDOR：无读权与不存在统一 **404** `RESOURCE_NOT_FOUND`；有读无权写 **403** `FORBIDDEN`；未认证 **403**（守卫）。自动化矩阵见 [m8-be-01-idor-matrix-20261119.md](m8-be-01-idor-matrix-20261119.md)，命令 `npm run integrate:m8-be-01`。

M8-BE-02 敏感数据：手机号加密脱敏、位置按角色呈现、文件短链 ≤60s、导出敏感字段需确认、日志/审计脱敏；密钥轮换未交付。见 [m8-be-02-sensitive-data-20261119.md](m8-be-02-sensitive-data-20261119.md)，命令 `npm run integrate:m8-be-02`。

M8-BE-03 账号注销（有条件）：`GET/POST /api/v1/me/account-deletion*`；软注销 `DELETED` + 匿名化 + 阻断 OWNER/ADMIN/平台角色/未结工单 assignee；详见 [account-deletion-contract.md](account-deletion-contract.md)、[m8-pm-01-account-deletion-decisions-20261119.md](m8-pm-01-account-deletion-decisions-20261119.md)。命令 `npm run integrate:m8-be-03`。

M8-BE-04 并发/压力基线（有条件）：复用既有正确性并发套件计时，产出基准与容量建议；非生产压测签收。见 [m8-be-04-concurrency-baseline-20261120.md](m8-be-04-concurrency-baseline-20261120.md)。命令 `npm run integrate:m8-be-04`。

REL-BE-02 共享 NAT 限流修复（本机 Review，有条件）：普通鉴权 API 的共享 IP 保险丝可配置，保持每会话与敏感入口独立限流；2000 会话本机 A/B 结果和限制见 [rel-be-02-shared-ip-rate-limit-20261123.md](rel-be-02-shared-ip-rate-limit-20261123.md)。

REL-BE-03～06 与 REL-FEQA-01 的后续准入、测量、锁/租约设计与本机正确性复跑结论见 [并发修复后续任务设计（细化）](rel-concurrency-followup-plan-20261123.md)；其中本人签到只读状态接口尚未实现，FE 不得把写请求当作结果查询。2000 人生产容量仍 BLOCKED 于 REL-BE-03 独立环境。

M8-BE-05 备份/恢复（有条件）：Postgres dump+restore 隔离演练、本地对象与 `files` 对账、Redis AOF 非真相源、RPO/RTO。见 [m8-be-05-backup-restore-20261120.md](m8-be-05-backup-restore-20261120.md)。命令 `npm run integrate:m8-be-05`。

M8-BE-06 生产部署与运维（有条件）：Docker 拓扑、API/Worker 健康检查、告警清单与日志查询手册。见 [m8-be-06-ops-runbook-20261120.md](m8-be-06-ops-runbook-20261120.md)。命令 `npm run integrate:m8-be-06`。

M8-PM-02 灰度与上线门禁（有条件建议稿）：灰度节奏、观测/暂停/回滚阈值、客服口径、公告与 Go/No-Go 检查表。见 [m8-pm-02-release-gate-decisions-20261120.md](m8-pm-02-release-gate-decisions-20261120.md)。数值待用户确认；依赖 M8-FE-01 未完成。

M8-QA-01 全系统验收（有条件，≠ Accepted）：追溯矩阵 + BE 自动化串联 M8-BE-01～06。见 [m8-qa-01-regression-20261120.md](m8-qa-01-regression-20261120.md)。命令 `npm run integrate:m8-qa-01`。FE/真机/角色手工未做。

M14-BE-04 圈主统计：`GET /api/v1/groups/:id/completion-statistics` 按 TASK/PLAN/GROUP 范围和 DAY/WEEK/MONTH/CUSTOM 日期桶查询，支持同圈任务/计划、当前有效成员/分组筛选。OWNER/ADMIN 可用；未配置圈完成规则时完成指标为 `null`，有效/入榜次数仍可查。`POST /api/v1/export-jobs` 的 `GROUP_COMPLETION` 类型复用相同查询服务和筛选，异步生成私有 Excel。详见 [开发记录](m14-be-04-readiness-20261118.md)。

M14-BE-03 新版圈榜：`GET /api/v1/groups/:id/completion-leaderboard` 按任务/计划/圈子、日/周/月/累计查询有效次数、累计完成日或连续完成日；显式传 `scopeType`、`scopeId`（圈范围省略）、`metric`、`periodType`、对应 `period`，可选 `ruleVersion` 与分页。只向当前圈 ACTIVE 成员开放，返回 `metricVersion=2`、规则版本、零值成员、竞赛名次和达成时间。缺少连续榜所需的日事实返回冲突，运行 `statistics:completion:leaderboard:rebuild` 回填校准。旧 M10 `/groups/:id/leaderboards` 维持 v1。详见 [开发记录](m14-be-03-design-20261118.md)。

## 路径与版本

- 微信小程序 API：`/api/v1/*`
- 平台运营 API：`/api/v1/staff/*`（微信用户会话 + `platform_roles`；**无独立 Vue/Web 管理台**；见 `docx/EasyHe-需求总览.md` §0.2）
- OpenAPI：`/docs`，JSON 为 `/docs-json`（密码 `/api/admin/v1` 与 `/docs/admin` 已停用删除）

M3-BE-01 上传会话 API、鉴权、幂等、状态和错误码详见 `docs/upload-contract.md`。本次只新增 `/api/v1/uploads/*`，不改变现有活动或模板消费者契约。
2026-11-25 上传权限修正：开放参与的圈任务允许 ACTIVE 圈成员在首次打卡前创建附件上传会话；仅邀请任务及个人活动仍要求 ACTIVE 活动成员，详见 `docs/upload-contract.md`。

**客户端：** 仅微信小程序。圈主管理与平台运营 UI 均在小程序内。

**鉴权：** 运营写操作绑定微信用户平台角色（`PLATFORM_SUPPORT` / `PLATFORM_MODERATOR` / `PLATFORM_SUPER`）。密码 `admin_accounts` 登录与 `/api/admin/v1` **已正式停用并删除运行时代码**（2026-11-19）；历史表/字段可保留只读外键，不再提供登录或 admin Bearer。

路径中的主版本只在破坏兼容性时提升。新增可选字段、新增接口和新增错误码属于 v1 内兼容变化；删除或重命名字段、改变字段语义及收紧既有必填条件必须提供兼容期或提升主版本。

Controller 使用 `miniProgramApiPath()` 或 `staffApiPath()` 声明所属 API，不直接拼接版本路径。

## 统一响应

成功响应：

```json
{
  "requestId": "req_550e8400-e29b-41d4-a716-446655440000",
  "code": "OK",
  "message": "success",
  "data": {}
}
```

错误响应：

```json
{
  "requestId": "req_550e8400-e29b-41d4-a716-446655440000",
  "code": "VALIDATION_FAILED",
  "message": "请求参数校验失败",
  "data": null,
  "details": {
    "errors": [{ "field": "name", "constraints": ["isLength"] }]
  }
}
```

客户端只依赖稳定 `code`，不解析 `message`。调用方可以传入 8–80 位、仅包含字母、数字、点、下划线和连字符的 `X-Request-Id`；非法值由服务端替换。响应头与响应体返回同一个请求编号。

## DTO 与分页

- DTO 默认丢弃未声明字段并将其视为校验错误。
- 不启用隐式类型转换；需要转换的字段必须显式声明转换规则。
- 枚举、字符串长度、日期格式和分页边界必须由 DTO 校验。
- 列表接口统一使用 `page`、`pageSize`，默认分别为 1、20，`pageSize` 最大 100；响应返回 `items`、`page`、`pageSize`、`total`。

## 幂等写入

需要幂等的业务写接口使用 `Idempotency-Key` 请求头。客户端重试必须复用原键；服务端通过数据库唯一约束返回首次成功结果。具体键作用域和冲突错误码由业务接口在 OpenAPI 中声明。

## v1 兼容新增：M2-BE-01 群组

新增 `/api/v1/groups` 创建、详情、编辑、成员与加入申请/审核接口；未更改 M1 身份和手机号字段。创建必须携带 `Idempotency-Key`，同一用户同键同参返回首次结果，同键异参 409。其余群组写操作重复提交不会生成重复成员或待审申请；已处理申请再次审核返回 409。详细状态与权限见 [群组契约](group-contract.md)。受影响前端任务：M2-FE-01；邀请接入任务：M2-BE-04/M2-FE-04。

## v1 兼容新增：M2-BE-02 群组管理

新增 `/api/v1/groups/:id` 下的成员移除、管理员设置、禁用/恢复、退出、转让、解散和管理日志接口。只新增路径和可选数据字段，不改变 M2-BE-01 既有字段语义。管理写入重复提交按当前状态返回，不重复审计或事件；转让和解散要求 `confirm: true`。见 [群组管理契约](group-management-contract.md)。受影响任务：M2-FE-02；后续活动联动：M2-BE-03。

## v1 兼容新增：M2-BE-03 活动

新增 `/api/v1/activities` 的创建、列表、详情、编辑、发布、结束和归档接口；既有群组接口响应字段未改变。创建使用用户作用域 `Idempotency-Key`；状态操作重复请求只返回当前状态，不重复事件。活动规则发布后冻结，群解散在原事务内结束已发布活动。2026-12-16：创建必填 `targetCheckinDays`，不再接受客户端起止时间与频率字段；服务端固定每日并推导 `endAt`。DTO、权限、状态、分页和受影响任务 M2-FE-03 见 [活动契约](activity-contract.md)、[天数决策](m2-activity-days-only-20261216.md)。

## v1 兼容新增：M2-BE-04 邀请

新增 `/api/v1/invites` 创建、解析、加入、撤销和活动申请审核接口。明文 code 只在创建响应出现；解析/加入通过请求体传输，避免 URL 日志泄露。私有群邀请沿用群组领域加入策略；活动邀请沿用活动成员策略。2026-12-17：LEFT/REMOVED 可用仍有效旧群邀请再入（见 [邀请契约](invite-contract.md)）。受影响任务：M2-FE-04、M2-BE-05/06。

漏洞/行为收口摘要见 [m8-pm-vuln-remediation-20261217.md](m8-pm-vuln-remediation-20261217.md)。

## v1 兼容新增：M2-BE-05 邀请载体

新增卡片、URL Link、小程序码、海报配置和临时 PNG 访问接口，以及扫码 `scene` 解析/加入接口。四种载体复用 M2-BE-04 invite，现有 code 路由仍可用；二维码 scene 是别名，不是独立权限。详细安全、缓存、微信失败规则见 [邀请载体契约](invite-carrier-contract.md)。受影响任务：M2-FE-04/05、M2-BE-06。

## M2-BE-06 邀请统计

`POST /api/v1/invites/:id/events/open` 匿名、`POST /api/v1/invites/:id/events/login` 登录、`GET /api/v1/invites/:id/statistics` 创建者可用。事件写入要求请求头 `Idempotency-Key`；具体 DTO、隐私口径和兼容说明见 `docs/invite-analytics-contract.md`。


微信小程序已保存草稿编辑使用唯一入口 `POST /api/v1/activities/:id/update`；DTO、权限、事务和错误码见 `docs/activity-contract.md`。

## M2-BE-07 模板 API

分类、模板筛选/详情、创建/更新/归档和从模板建草稿见 `docs/template-contract.md`；更新使用微信可用的 `POST /api/v1/activity-templates/:id/update`，无 PATCH 别名。

## M3-BE-02 文件 API

新增 `GET /api/v1/files/:id` 与 `POST /api/v1/files/:id/access`，均需微信 Bearer；访问请求 body 的 `mode` 为 PREVIEW 或 DOWNLOAD。只允许本人访问尚未绑定且状态有效的文件；无权限或不存在统一 RESOURCE_NOT_FOUND，状态/对象不匹配为 CONFLICT，存储故障为 SERVICE_UNAVAILABLE。访问地址最长 60 秒，不得持久保存或写日志。具体见 `docs/file-contract.md`。既有上传 API 与 Outbox 事件兼容。

## M3-BE-03 文件合规删除 API

合规删除：`POST /api/v1/staff/files/:id/compliance-delete`（微信会话 + 审核角色），body `reason` 为 5–500 字符；返回删除任务 ID 和状态。自动清理不提供用户端接口，规则、状态、重试和死信见 `docs/file-cleanup-contract.md`。现有文件访问接口不变；DELETING/DELETED 文件统一返回 404。

## M3-BE-04 视频

视频类别、格式、大小、分片、时长、封面访问和恢复语义见 `docs/video-contract.md`。新增本地分片 PUT、组装 POST、私有封面访问 POST；原上传会话接口兼容，新增 `grant.multipart/partSizeBytes/partCount` 可选响应字段。视频会话使用 5 MiB 分片，真实 COS 模式由客户端直传；本地模式每次请求最多传 5 MiB。

## M3-BE-05 位置接口准备

位置快照输入、精确/脱敏响应及提交绑定门禁见 `docs/location-contract.md`。当前不暴露位置写/读 API，待 M4-BE-01 提交版本表及 M3-PM-02 正式规则完成后开放。

## M4-BE-01 打卡

M8-SAFE-01：打卡创建文字失败稿的本人编辑与显式重试见 [打卡创建契约](checkin-contract.md)；成功重试在创建事务内消费草稿。

M8-SAFE-01：新打卡在文本送微信审核前先核对提交资格，详见 [打卡创建契约](checkin-contract.md)。

`POST /api/v1/checkins` 和 `GET /api/v1/checkins/:id/location` 的鉴权、DTO、幂等、错误及脱敏规则见 `docs/checkin-contract.md`。旧活动规则不自动启用 VIDEO/LOCATION；前端需读取活动内容规则决定入口。

超过活动 `endAt` 的普通提交返回 409 `CONFLICT`，提示「打卡时间超出结束时间」。圈内独立任务（`groupId` 非空且 `planId=null`）不要求也不保存 `bookId`，见 [checkin-audio-book-contract.md](checkin-audio-book-contract.md)。

M13-BE-01 有条件冻结口径：`POST /api/v1/checkins` 和补卡提交新增必填 `title`（去首尾空白后 1–40 个 Unicode 字符），打卡编辑支持修改 `title`；标题独立于 `text` 并保存到版本。历史列表返回 `title`（旧记录显示“打卡”），详情与版本返回可空 `title`。记录导出新增可选 `TITLE` 字段（打卡标题，旧记录为空）。规则见 `docs/m13-pm-01-diary-feed-decisions-20261118.md`。

M13-BE-02：`GET /api/v1/activities/:activityId/checkins/today|feed` 分页读取任务今日/动态，`page` 默认 1、`pageSize` 默认 20（最大 100）；仅返回有效且可见的记录，今日按任务时区业务日过滤，动态按提交时间及 ID 倒序。圈组 ACTIVE 成员可直接提交 CHECKIN，首次合法提交自动成为活动成员。动态媒体通过 `POST /api/v1/files/:id/access` 逐次申请短期地址，服务端重复鉴权。详见 `docs/m13-be-02-readiness-20261118.md`。

M13-BE-03：`GET /api/v1/checkins/:id/interactions` 返回有效记录的赞数、评论数、本人点赞状态、评论与点评；`PUT|DELETE /api/v1/checkins/:id/like` 幂等设置点赞；`POST /api/v1/checkins/:id/comments|reviews` 需 `Idempotency-Key`，正文 trim 后最多 500 字，可配图（`fileIds`≤9 IMAGE + `batchId`，可纯图）；`DELETE /api/v1/checkins/:id/comments|reviews/:itemId` 软删。圈主/管理员可点评及审核删除评论，权限与 VALID 状态每次重验。详见 `docs/m13-be-03-readiness-20261118.md`。

M14-BE-01：`GET /api/v1/activities/:id/completion`、`GET /api/v1/plans/:id/completion`、`GET /api/v1/groups/:id/completion` 返回指定业务日（可选 `date`，默认各范围时区当日）的四态 `NOT_CONFIGURED|NOT_REQUIRED|INCOMPLETE|COMPLETED`、规则版本和任务数。`PUT /api/v1/groups/:id/completion-rule` 仅圈 OWNER 可配置显式圈完成规则，次业务日生效。详见 `docs/m14-be-01-readiness-20261118.md`。

## M4-BE-02 每日上限

同一 `POST /api/v1/checkins` 路由新增 409 `CHECKIN_DAILY_LIMIT_REACHED`，同键重试仍返回首次结果。前端重试/额度行为见 `docs/checkin-daily-quota-contract.md`。旧 API 字段与 `Checkin.Submitted.v1` 不变。

M9-BE-04 历史音频展示扩展见 `docs/checkin-history-contract.md`：日列表与版本详情增加可空 `audio` 摘要；播放需对 `fileId` 调用既有短期文件访问接口，且由服务端重新鉴权。

## M4-BE-03 打卡生命周期

M8-SAFE-01：打卡编辑与状态原因先复核记录权限、状态和期限，再送微信审核；详见 [打卡生命周期契约](checkin-lifecycle-contract.md)。

新增创建版本、软删除、7 天恢复和发起人作废接口；全部使用 `Idempotency-Key`，详细状态、权限、错误及兼容规则见 `docs/checkin-lifecycle-contract.md`。原提交接口和事件保持不变。

## M4-BE-04 打卡日历史

新增历史日期、某日记录、当前详情、版本列表与指定版本 GET；鉴权、分页、活动筛选、响应脱敏和兼容规则见 `docs/checkin-history-contract.md`。本卡无写 API 或事件变化。
# M4-BE-05 一键签到

场次创建与一键签到接口详见 [signin-contract.md](signin-contract.md)。新增 `POST /api/v1/activities/:id/checkin-sessions` 和 `POST /api/v1/checkin-sessions/:id/signin`；均要求 Bearer 及 `Idempotency-Key`，错误码使用既有 `VALIDATION_FAILED`、`RESOURCE_NOT_FOUND`、`CONFLICT`。进度端点属于 M4-BE-07。
M8 内容安全增量：签到场次标题写入前审核。帮助内容由开发者通过平台角色维护，不经过微信文本审核；发布前由开发者自行请法务核对。

M8-SAFE-01 打卡状态原因审核失败可由本人编辑并显式重试，见 [打卡状态契约](checkin-lifecycle-contract.md)。
M8-SAFE-01 打卡内容编辑审核失败后，本人可编辑私有版本稿并显式重试，见 [打卡状态契约](checkin-lifecycle-contract.md)。
M8-SAFE-02 打卡编辑复用旧附件时再次执行删除状态与 live 媒体类型/大小门槛，见 [打卡状态契约](checkin-lifecycle-contract.md)。
M8-SAFE-02 活动封面/概述绑定再次检查文件删除状态，含编辑时沿用旧概述附件，见 [活动契约](activity-contract.md)。
M8-SAFE-01 成员分组名称审核失败后，本人可编辑私有创建稿并显式重试，见 [圈管理契约](group-management-contract.md)。

# M4-BE-06 动态扫码

新增 `POST /api/v1/checkin-sessions/:id/qr-token`、`POST /api/v1/checkin-sessions/scan` 和 `POST /api/v1/checkin-sessions/:id/close`。扫码详情、错误码及令牌轮换见 [signin-contract.md](signin-contract.md)。原一键签到 API 保持兼容；进度查询属于 M4-BE-07。

# M4-BE-07 签到进度

新增发起人鉴权 `GET /api/v1/checkin-sessions/:id/progress`、`GET /api/v1/checkin-sessions/:id/members`，以及 `/api/v1/ws/signin` WebSocket 订阅。分页、字段、事件格式与 5–10 秒轮询兜底详见 [signin-progress-contract.md](signin-progress-contract.md)。

# M4-BE-08 补卡

规则、申请、审批、补交 API、鉴权、状态、幂等和兼容规则详见 [makeup-contract.md](makeup-contract.md)。
M8 内容安全增量：补卡申请理由与审批评语的写入审核门槛见同一契约。

# M5-BE-01 日统计事实

本卡不新增对外 API；事实口径、迁移和重建命令见 [daily-fact-contract.md](daily-fact-contract.md)。

# M5-BE-02 聚合统计

本卡不新增对外 API；月、年、全局投影及兼容口径见 [aggregate-statistics-contract.md](aggregate-statistics-contract.md)。

# M5-BE-03 校准

本卡不新增对外 API；每日校准和内部局部重算见 [statistics-calibration-contract.md](statistics-calibration-contract.md)。

### M5-BE-04 历史统计查询

新增本人月历、年度 12 月概览、存在年份及发起人活动当日成员进度 GET API；状态、分页、权限与汇总口径见 [statistics-query-contract.md](statistics-query-contract.md)。

### M5-BE-05 汇总与预设

新增活动概览、成员、日期、文本汇总，群组活动汇总，以及汇总预设保存/列表；完整契约见 [summary-contract.md](summary-contract.md)。

### M5-BE-06 异步导出

新增 `/export-jobs` 创建、列表、进度、取消和短期下载地址；DTO、鉴权、状态和幂等规则见 [export-contract.md](export-contract.md)。

### M9-BE-01 书本与活动绑书

新增 `/books`、`/groups/:id/books`、`/activities/:id/books`；DTO、分页、权限、幂等及兼容规则见 [book-contract.md](book-contract.md)。

### M9-BE-02 音频上传

现有上传会话支持 `AUDIO`，文件元数据新增可空 `audioDurationMs`，短期 PREVIEW 支持音频；详见 [audio-upload-contract.md](audio-upload-contract.md)。`contentRule.audio.maxCount` 自 2026-11-24 起允许草稿配置 **1–5**（默认 1；同 batch 硬顶 5，单上传会话仍 1 文件）；同日增补 `.webm`/`audio/webm`（含 codecs 参数归一化与 WebM 时长探测），见 [m9-pm-01-book-audio-decisions.md](m9-pm-01-book-audio-decisions.md)。

### M10-SLICE-01 圈子完成日排行

`GET /api/v1/groups/:groupId/leaderboards` 原完成日切片继续支持 `WEEKLY_CHECKIN` / `MONTHLY_CHECKIN`；M10-BE-03 兼容增加 `BOOK_COUNT`、`RECORDING_COUNT`、`RECORDING_DURATION`。后三项周／月均可查，录音总时长以十进制毫秒字符串返回。DTO、鉴权、分页、并列名次与部署回填要求见 [group-leaderboard-contract.md](group-leaderboard-contract.md)。

### M11-SLICE-01 圈主查看成员图文打卡

新增 `GET /api/v1/groups/:groupId/members/:userId/checkins` 与 `GET /api/v1/groups/:groupId/checkins/:submissionId`（无音频播放）；鉴权与脱敏见 [group-member-checkin-contract.md](group-member-checkin-contract.md)。
### M10-BE-04 本人周／月阅读统计

新增 `GET /api/v1/statistics/reading?period=YYYY-Www|YYYY-MM`，仅查登录者本人。全站榜以 `GET/PUT /api/v1/leaderboards/global/participation` 管理本人主动参与状态，以 `GET /api/v1/leaderboards/global` 查五维周／月公开聚合榜；默认不参与，公开字段最小化。周期、鉴权、幂等和安全边界见 [personal-reading-contract.md](personal-reading-contract.md)。


### M9-BE-05 公开书目录与审核

新增小程序公开目录、申请与撤回接口，及后台审核与系统目录接口；三来源、审核状态、鉴权、分页与幂等规则见 [m9-be-05-public-book-contract.md](m9-be-05-public-book-contract.md)。旧建书和圈子书架请求保持兼容。

目标打卡期限校验（2026-11-27）：创建/编辑目标任务时，`endAt` 的业务日期必须晚于从 `startAt` 起连续计算的目标最后一天；冲突提示「打卡时间超出结束时间」，详见 [活动契约](activity-contract.md)。

### M11-BE-01 成员打卡正式摘要

现有群成员打卡列表与详情接口增加当前版本录音数量和总毫秒时长，列表增加 status 过滤，bookId 仅匹配当前版本；仍无音频文件 ID 或播放 URL。见 [group-member-checkin-contract.md](group-member-checkin-contract.md)。

### M11-BE-02 圈主管理录音预览

新增 POST /api/v1/groups/:groupId/checkins/:submissionId/audio/:fileId/access，详情兼容增加 audios 摘要；签发短期 URL 前逐项复核群角色、提交版本、文件与存储对象并记可查询审计。见 [m11-be-02-audio-access-contract.md](m11-be-02-audio-access-contract.md)。
# M15-BE-01 提醒接口（本机/stub）

任务创建者 `GET/POST /api/v1/activities/:id/reminder-settings` 读写 `systemPushEnabled`、`incompleteReminderEnabled`，默认均为 `false`，关闭立即生效。登录用户 `POST /api/v1/notifications/wechat-subscriptions` 上报 `{templateId,grantStatus: ACCEPT|REJECT|BAN}`，必须携带 8–80 位 `Idempotency-Key`（前端将 `acceptWithAlert`/`acceptWithAudio` 归一为 `ACCEPT`）；`GET /api/v1/me/reminders` 返回本人订阅授权、时区和退出偏好。

一次性订阅（当前「签到提醒」）：每次 `ACCEPT` 使 `available_count + 1`（同幂等键不重复加）；响应与 `me/reminders.subscriptions[].availableCount` 为 `available_count - reserved_count`。创建意图时预占 `reserved_count`；发送成功同时扣减 `available_count` 并释放预占；跳过/明确失败只释放预占。下发字段 `thing1`/`time13`/`thing17`（活动名称/截止时间/签到创建人），跳转活动详情。详见 [m15-be-01-readiness-20261118.md](m15-be-01-readiness-20261118.md) 与 [m6-notification-sandbox-20261119.md](m6-notification-sandbox-20261119.md)。


## M6 个人提醒（BE-01 规则 + BE-02 调度）

- 规则：`GET/PUT/DELETE /api/v1/activities/:id/reminder-rule`（字段 `enabled`、`remindTime`、`timezone`、`weekdays`、`skipWhenCompleted`）；`GET /api/v1/me/reminders` 含 `rules`、`subscriptions`、`deliveries`。
- `deliveries`：最近 50 条本人意图，含 `activityId`、`purpose`、`businessDate`、`status`、`skipReason`、`errorCode`、`attempts`、`updatedAt`。`PERSONAL_REMINDER` 与 `INCOMPLETE_REMINDER` 同形。
- Worker：规则时区 5 分钟窗调度；同日个人优先于 M15（`SKIPPED_DEDUP_M6`）；超窗/静默/完成后跳过不发；与 M15/催办共用一次性订阅授权池（同模板同用户次数）；网关模式与字段映射见 `m6-notification-sandbox-20261119.md`。

## M6 催办

M8-SAFE-02：催办候选项头像沿用统一媒体展示门槛，未获当前对象微信通过时 `avatarUrl=null`；见 [催办实现契约](m6-be-03-nudge-implementation-20261119.md)。

创建者专用：`GET /api/v1/activities/:id/nudge-candidates`、`POST /api/v1/activities/:id/nudges`、`GET /api/v1/activities/:id/nudges`。POST 带 `Idempotency-Key`，请求 `mode=SINGLE` 时须传 `recipientId`；`mode=INCOMPLETE` 不传。`targetDate` 仅接受活动时区今日。候选及批次详情字段见 `m6-be-03-nudge-implementation-20261119.md`。
# M6 举报与审核增量（2026-11-19）

## 互动站内消息

- `GET /api/v1/inbox?page=1&pageSize=20`：本人消息分页，返回 `items`、`total`、`unreadCount`。互动通知另返回发送人昵称 `actorName`（可能为 `null`，客户端使用不具名文案）；点赞汇总多人时以最近一位仍在当日点赞的用户作示例，人数由 `itemCount` 给出。`kind` 为 `COMMENT`、`REPLY`、`REVIEW`、`LIKE_SUMMARY` 或 `REPORT_RESULT`；当前不可查看目标时，目标 ID 为 `null`。
- `PUT /api/v1/inbox/:id/read`：本人幂等已读；非本人返回 404。
- `PUT /api/v1/inbox/read-all`：将本人所有未读站内信标为已读，返回 `updatedCount`；重复调用返回 0。
- `DELETE /api/v1/inbox/:id`：删除本人指定站内信，返回 `{ id }`；不存在或非本人返回 404，删除后不可恢复。
- M8 内容安全媒体站内信增量：`kind` 可为 `FILE_REVIEW_REJECTED`、`FILE_REVIEW_DELAYED`、`FILE_REVIEW_PASSED`。本人文件仍存在时，`targetId` 为 fileId，并返回 `fileCategory`、`fileAuditStatus`、`fileUploadedAt`；文件已删除或无权读取时这些字段与目标 ID 为 `null`。消息不包含文件名、审核原始响应或对象地址。延迟通知仅表示持续待审 30 分钟，不能据此公开文件。

## 举报与审核

- `POST /api/v1/content-reports`：`{targetType: CHECKIN_SUBMISSION|CHECKIN_COMMENT|CHECKIN_REVIEW, targetId, reason: SPAM|ABUSE|ILLEGAL|OTHER, description?}`。`OTHER` 必填说明；同一用户对同一目标有未完结举报返回 409。
- `GET /api/v1/content-reports/mine`：本人最近 100 条；`GET /api/v1/content-reports/activity/:id`：活动创建者或本圈 OWNER/ADMIN 最近 100 条。
- `POST /api/v1/content-reports/:id/review`：`{status: IN_REVIEW|RESOLVED|REJECTED, action?: HIDE|NO_ACTION|DELETE_SOFT, resolution?}`。完结须带 action；`REJECTED` 只能 `NO_ACTION`；重复处理返回 409。打卡 `DELETE_SOFT` 同事务走生命周期软删（日统计/Outbox）；评论与点评软删字段。

M8-SAFE-01 举报处理说明失败稿可编辑并显式重试，处理动作保持原值；详见 [修改稿契约](content-safety-draft-contract.md)。
M8 内容安全增量：举报 `description` 和处理 `resolution` 的非空文本写入前须通过微信审核；未通过时不写入举报或处理结果。

# M7 帮助中心增量（2026-11-19）

- `GET /api/v1/help/categories`：已发布分类，按 `displayOrder,code` 排序。
- `GET /api/v1/help/articles?categoryCode=&q=&page=&pageSize=`：已发布文章分页摘要；标题、正文与关键词搜索；空 `q` 返回空列表。
- `GET /api/v1/help/articles/:id`：已发布文章正文；草稿、归档或隐藏分类下文章统一 404。
- `GET /api/v1/help/manage/categories`、`PATCH /api/v1/help/manage/categories/:id`、`GET /api/v1/help/manage/articles`、`GET /api/v1/help/manage/articles/:id`、`POST /api/v1/help/manage/articles`、`PATCH /api/v1/help/manage/articles/:id`：须微信用户 `PLATFORM_SUPER`，不接受圈角色或密码后台身份替代。
- `GET/PUT /api/v1/me/onboarding-guide`：首发版本 1；PUT `{guideVersion:1,guideStatus:"COMPLETED"|"DISMISSED"}`。

# M7 反馈工单增量（2026-11-19）

2026-11-24：反馈工单接口已停用并从 API 路由移除；用户反馈统一走小程序微信客服入口。历史契约见 [反馈工单契约](feedback-contract.md)。

用户侧反馈工单（M7-BE-02）：`POST/GET /api/v1/feedback/tickets`、`GET /:id`、`POST /:id/messages|cancel|reopen`。创建须 `Idempotency-Key`；非本人 404；附件 `purpose=FEEDBACK_ATTACHMENT` 与打卡 ACL 隔离。详见 [反馈工单契约](feedback-contract.md)。

# M7 平台运营（微信会话）增量（2026-11-19）

- `GET /api/v1/me/platform-roles`：返回 `roles` 与菜单能力位（`platformOpsEntry` 等）。
- `POST/DELETE /api/v1/staff/platform-roles/grant|revoke`：仅 `PLATFORM_SUPER`。
- 历史 Staff 工单接口 `/api/v1/staff/feedback/tickets` 已停用；`FeedbackModule` 未挂载。`GET /me/platform-roles` 的 `capabilities` **不再返回** `feedbackStaff`（2026-12-17 起删除该误导字段）。
- Staff 举报队列：`GET /api/v1/staff/content-reports`；审核仍走既有 `POST /content-reports/:id/review`，现含平台 MODERATOR/SUPER。
- Staff 公开书审核：`POST /api/v1/staff/books/:id/review`（写 `reviewedByUserId`）。
- Staff 系统目录书：`POST /api/v1/staff/books/catalog`（`PLATFORM_SUPER` + `Idempotency-Key`）。
- Staff 合规删：`POST /api/v1/staff/files/:id/compliance-delete`。
- Staff 导出视野：`GET /api/v1/staff/export-jobs`（仅 SUPER）。
- 详见 [反馈工单契约](feedback-contract.md) staff 节、`m7-be-03-staff-platform-20261119.md`。


2026-11-20：文件人工审核与上传安全修复见 [第二批修复记录](prelaunch-security-fixes-20261120.md)，新增 staff/files/pending、review-access、review；文件元数据新增 auditStatus。
2026-11-25：新上传文件默认 `PENDING`；头像绑定不再自动通过文件审核，待审时资料接口返回 `avatarUrl: null`，人工审核通过后再返回短链。详见 [文件契约](file-contract.md)。
# 2026-11-25 圈子公开搜索

`GET /api/v1/groups/search` 支持游客浏览 ACTIVE 且 DISCOVERABLE 的圈子；`GET /api/v1/groups/discover/:id` 返回其公开摘要；详见 [group-contract.md](group-contract.md)。

# 微信媒体异步审核回调（开发中）

见 [微信媒体审核契约](wechat-media-review-contract.md)。

M8-SAFE-02 本地增量：`live` 模式拒绝不支持微信审核的媒体上传及历史文件在打卡、活动概述、圈封面等入口重新绑定；非作者文件访问、公开头像、动态与打卡历史媒体摘要、圈成员打卡摘要及管理员成员录音访问增加当前对象的微信 `PASSED` 校验。具体门槛与未覆盖路径见 [微信媒体审核契约](wechat-media-review-contract.md)，尚非 QA Accepted。

M8-SAFE-02 打卡动态摘要允许作者查看本人待审媒体类型；屏蔽记录不返回媒体类型，详见 [微信媒体审核契约](wechat-media-review-contract.md)。

M8-SAFE-01 失败内容私有修改稿、资料、圈子、计划及模板创建/更新稿的编辑与显式重试见 [内容安全失败修改稿契约](content-safety-draft-contract.md)；迁移和真实数据库验收仍未完成。

M8-SAFE-01 活动创建/编辑审核失败私有稿及编辑/显式重试见 [活动契约](activity-contract.md)；真实数据库与 HTTP 鉴权联调仍待验收。

M8-SAFE-01 上传文件名审核失败的本人私有 `UPLOAD_INTENT` 及编辑/显式重试见 [文件契约](file-contract.md)；客户端重新选文件交互待接入。

M8-SAFE-01 文件名增量：首次创建上传会话时审核 `originalName`；已有同用户幂等键会话经请求哈希复核后免重复审核。拒绝或审核不可用时不新增会话，见 [文件契约](file-contract.md)。

M8-SAFE-01 打卡文本增量：创建/编辑时审核可见地点名称，编辑及状态操作审核原因；精确地址仍按位置隐私契约处理，见 [位置契约](location-contract.md)。

M8-SAFE-02 互动附件增量：`live` 模式下，评论/点评响应对非文件作者隐藏未取得当前对象微信 `PASSED` 的附件 ID、文件名和录音摘要；见 [媒体审核契约](wechat-media-review-contract.md)。

M8-SAFE-02 圈子封面展示增量：`live` 模式下，非封面作者只有在当前对象取得微信 `PASSED` 后才会从圈子详情与列表收到 `coverFileId`；作者仍可见本人封面 ID。见 [圈子契约](group-contract.md)。

M8-SAFE-02 活动附件展示增量：`live` 模式下，活动详情与列表只向非文件作者返回当前对象已获微信 `PASSED` 的封面和概述媒体 ID；见 [活动契约](activity-contract.md)。

M8-SAFE-02 删除中附件展示增量：打卡历史、评论和点评不再返回删除中或已解绑文件的 ID 与元数据；见 [打卡历史契约](checkin-history-contract.md) 与 [媒体审核契约](wechat-media-review-contract.md)。

M8-SAFE-01 圈子管理原因增量：移除、禁用和恢复成员的非空原因在写入管理日志前须通过微信文本审核；拒绝或审核不可用时不写入。见 [圈子管理契约](group-management-contract.md)。

M8-SAFE-01 文件名展示增量：`live` 模式下，历史或来源不明的附件原名不会向非上传者返回，响应保留固定类别名称；通过时间的存储与迁移见 [文件契约](file-contract.md) 和 [迁移说明](database-migrations.md)。

M8 书籍停用（2026-12-17 全面停用）：小程序 `/api/v1/books*`、`/api/v1/groups/:id/books*`、`/api/v1/activities/:id/books*` 以及平台 `/api/v1/staff/books*` 统一返回 404 `RESOURCE_NOT_FOUND`；书籍服务和数据保留。重新启用须另行完成内容安全审核与验收，见 [M8 安全任务卡](m8-wechat-safety-task-cards-20261125.md)。

阶段0口径确认（2026-12-17）：多端会话上限 3（见 [auth-contract](auth-contract.md)）；联调环境微信内容安全与订阅消息均为 `live`；共享 NAT 生产限流建议见 [rel-be-02-production-rate-limit-recommendation-20261217.md](rel-be-02-production-rate-limit-recommendation-20261217.md)；决策记录 [m8-pm-env-decisions-20261217.md](m8-pm-env-decisions-20261217.md)。

本期产品测试范围（2026-12-17）：**仅打卡**；不签到、不催促 — 见 [m8-pm-scope-checkin-only-20261217.md](m8-pm-scope-checkin-only-20261217.md)。
# M8 微信媒体审核：上传后 60 分钟停止重试但继续保持待审，24 小时内接受有效回调；详见 `wechat-media-review-contract.md`。


2026-12-15 打卡入口修复：活动详情及列表新增 `expired`（PUBLISHED 且服务端时间 >= endAt）；不新增持久化状态。`canSubmit` 与提交预检共用活动时区下的起止时间、每周/自定义日期、每日时段判断；结束瞬间不再允许正常打卡。详情新增 `capabilities.canApplyMakeup`，与正常打卡时段分离，实际申请仍校验补卡开关、额度和期限。圈内全员可参与的任务向有效圈成员返回完整规则，首次提交无需预先加入任务。过期后的补卡及历史访问规则待用户确认。

P0 可靠性修复（2026-12-21）：导出按执行隔离私有对象键，保留旧文件兼容（见 [export-contract](export-contract.md)）；Outbox 失败路径保护已发布状态（见 [outbox-contract](outbox-contract.md)）；HTTP 限流保留单请求超时和故障拒绝，Redis 后台持续重连，恢复无需重启。实际验证及限制见 [修复记录](p0-fixes-validation-20261221.md)。

导出崩溃回收修复（2026-12-21）：新增上传前对象意图、有效租约与发布互斥、失败重试及清理标记，保护成功/在途对象；需先应用新增迁移。详见 [export-contract](export-contract.md) 与 [实际验证](p0-export-reaper-validation-20261221.md)。

2026-12-24 主题分类与卡通主题：用户主题白名单和数据库 CHECK 约束新增 grow-together（一起长大），保留现有主题与账号偏好；部署顺序见 [用户主题契约](user-theme-contract.md)。

2026-12-25 卡通主题新增 peach-soda（蜜桃汽水）：白名单与 `users_theme_id_check` 同步扩容；部署顺序见 [用户主题契约](user-theme-contract.md)。

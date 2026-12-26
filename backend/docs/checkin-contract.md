# M4-BE-01 打卡创建契约

> 2026-12-21：关闭补卡、书籍阅读打卡和圈内独立任务的新提交；旧 bookId 请求不再接受，普通打卡不再校验历史绑书。个人普通打卡、计划内任务及历史记录保留。见 [关闭契约](retired-features-contract.md)。

M8-SAFE-01 失败稿增量：新打卡的标题、正文或地点名微信审核未通过时，保存本人加密 `CHECKIN_SUBMISSION` 草稿，包含完整提交 DTO、原 `Idempotency-Key` 与可选补卡申请 ID；固定站内信不含正文，且不创建打卡。本人可用 `POST /api/v1/checkins/activity/:activityId/drafts/:draftId/update|retry` 编辑完整提交并显式重试；活动与补卡申请不可修改。重试复用原键，复核提交资格和微信结论，通过后在原提交事务内按草稿版本消费，继续执行附件、额度、审计与 Outbox 写入。审核失败保留草稿，编辑不延长首次创建起 7 天期限。真实数据库并发及 HTTP 鉴权联调待验收。

M8-SAFE-01 幂等边界：若重试时原键同参的打卡已经存在，则仅在失败稿仍是读取时的本人版本且未过期时消费该稿，再返回原打卡结果；版本变化或到期返回 409。同键异参始终返回 409，保留失败稿。此分支不重新审核，也不重复创建打卡。

M8-SAFE-01 增量：新打卡的标题、正文和地点名送微信审核前，服务端先只读核对活动可见性、当前参与资格、活动状态与提交时间窗口；补卡提交同时预检本人已批准申请及有效期限。无权或不可提交的请求不调用微信审核。审核通过后，原创建事务仍锁定活动并重新核对全部业务规则、附件、额度和补卡状态，避免预检后的并发变化。

M9-BE-03 扩展：录音规则、`bookId`、版本快照、错误码与 Outbox 可选字段见 [checkin-audio-book-contract.md](checkin-audio-book-contract.md)。圈内独立任务（`groupId` 非空且 `planId=null`）按普通打卡提交，不要求或保存 `bookId`。

`POST /api/v1/checkins` 要求微信 Bearer 和 8–80 位 `Idempotency-Key`。请求体为 `activityId`、可选 `text`（最多 5000 字符）、`fileIds`（最多 15 个 UUID）、有附件时必填的 `batchId`、可选 `location`。位置含纬度、经度、来源、采集时间、可选地点名/地址/精度，按 `docs/location-contract.md` 校验。响应为 `id`、`versionId`、活动时区的 `targetDate`、服务端 `submittedAt`、状态。相同用户/键/内容返回首次结果，异内容冲突；前端网络重试必须复用键。

只有已发布 CHECKIN 活动的有效活动成员可提交。群组活动还要求有效群成员和 ACTIVE 群；草稿、结束、归档、未到开始时间均拒绝。普通提交若当前时间晚于活动 `endAt`，返回 409 `CONFLICT`，提示「打卡时间超出结束时间」（补卡走批准申请窗口，不受此文案约束）。业务日期和每日时段由服务端接收时间与活动 IANA 时区计算；每周及自定义日期规则在服务端校验。空内容、不满足必填类型或最低内容类型数、未启用的文字/附件/位置、超出数量或长度均拒绝。VIDEO 与 LOCATION 仅当活动规则明确启用时接受，旧活动规则不被自动扩宽。

文件先锁行并复核创建者、活动、批次、状态、数量、对象大小/MIME/签名；记录、首个版本、附件绑定、文件 BOUND 状态、位置快照、审计和 `Checkin.Submitted.v1` 在同一 PostgreSQL 事务中提交。位置表已建立指向版本的外键。`GET /api/v1/checkins/:id/location` 反查提交权限：本人及活动发起人可得精确位置；其他允许查看他人记录的有效成员仅得地点名、来源和采集时间；无权限统一 404。已绑定文件访问同样通过版本和提交反向鉴权。

`Checkin.Submitted.v1` 的 aggregateType 为 `CheckinSubmission`、aggregateId 为记录 UUID；payload 只含 submissionId、activityId、userId、targetDate、versionId。通用信封包含 eventId、eventType、version、aggregateId、occurredAt、requestId，不含正文、坐标、文件 objectKey。当前 Worker 注册幂等空处理器，M5 统计消费者需按版本实现。

每日统计行锁和每日上限的并发防穿透属 M4-BE-02；24 小时编辑、删除、恢复与作废属 M4-BE-03。REL-BE-05 将提交时活动锁改为 `FOR SHARE`，仍与活动规则/状态写入互斥；同用户额度由日统计行锁保证，提交事务获取等待上限为 10 秒。本机并发证据与剩余交错测试见 [rel-be-05-local-acceptance-20261123.md](rel-be-05-local-acceptance-20261123.md)。产品口径真源：[m4-pm-01-checkin-lifecycle-decisions.md](m4-pm-01-checkin-lifecycle-decisions.md)（有条件冻结）。真实 COS 已按用户决定延后联调；M3/M4 真机全量签收另卡。


2026-12-15 打卡入口修复：活动详情及列表新增 `expired`（PUBLISHED 且服务端时间 >= endAt）；不新增持久化状态。`canSubmit` 与提交预检共用活动时区下的起止时间、每周/自定义日期、每日时段判断；结束瞬间不再允许正常打卡。详情新增 `capabilities.canApplyMakeup`，与正常打卡时段分离，实际申请仍校验补卡开关、额度和期限。圈内全员可参与的任务向有效圈成员返回完整规则，首次提交无需预先加入任务。过期后的补卡及历史访问规则待用户确认。

# M4-BE-03 打卡版本与状态契约


M8-SAFE-01 增量：编辑标题、正文、地点名或原因，以及状态操作的非空原因，送微信文字审核前先核对记录存在、当前操作权限、状态及编辑/恢复期限；无权者统一 404，状态或期限不符返回 409，均不调用微信。审核后原写事务仍重新锁行并复核权限与状态，以处理预检后的并发变化。

M8-SAFE-01 状态原因失败恢复（开发中）：删除、恢复、作废的非空原因审核未通过时，原状态不变；本人加密 `CHECKIN_ACTION` 操作稿保存操作类型、原幂等键与原因，固定站内信不含原因。`POST /api/v1/checkins/:id/status-drafts/:draftId/update` 仅可编辑原因，`POST /api/v1/checkins/:id/status-drafts/:draftId/retry` 显式重试原操作；两者均复核本人权限和当前状态，重试重新送审，通过后在原状态事务内按草稿版本消费，再写状态、审计和 Outbox。作废原因不可清空；过期、他人、错目标稿均不可用。草稿迁移后的真实数据库并发与 HTTP 鉴权仍待验证。

M8-SAFE-01 状态稿幂等边界：普通状态接口同键同参仍返回首次结果；显式重试失败稿时，若原操作键已写入状态审计，即使参数相同也返回 409，不再次报告“重试成功”。此检查在事务前、事务内和唯一约束并发冲突回查路径保持一致，草稿保留供本人查看或删除。

M8-SAFE-01 草稿编辑并发边界：编辑稿和状态原因稿的 `update` 都以读取时的 `updatedAt` 为版本条件更新本人、目标匹配且未过期的 `CHECKIN_ACTION` 行。另一编辑已先提交、稿已被重试消费或已过期时返回 409，不覆盖较新内容；编辑不延长首次创建起 7 天期限。

M8-SAFE-01 编辑失败恢复（开发中）：编辑标题、正文、地点名或原因审核未通过时，保存本人加密 `CHECKIN_ACTION` 编辑稿，包含完整编辑 DTO 与原幂等键，不创建新版本。本人可调用 `POST /api/v1/checkins/:id/version-drafts/:draftId/update` 编辑请求，或调用 `POST /api/v1/checkins/:id/version-drafts/:draftId/retry` 显式重试。目标打卡与原请求键不可更改；重试重新校验 DTO、本人权限、24 小时编辑期限及微信文字结果，通过后在原版本事务内按草稿更新时间消费并创建版本、审计与 Outbox。稿已改变或过期返回 409；真实迁移与数据库并发、HTTP 鉴权待验收。

P0-02 旧附件复用门槛：编辑生成新版本时，先按文件 ID 排序锁定所引用文件，检查沿用附件的 BOUND、拒绝与删除状态；live 模式图片/音频仍不得超过 10 MiB。视频、文档、压缩包沿用跳过微信媒体审核的策略，可在满足活动内容规则时保留或新增；新增文件还须通过上传者、活动、批次、会话状态、容量及对象复核。旧版本不被改写，公开读取仍独立鉴权；图片/音频须匹配微信当前对象审核结果，跳审类别仍须 auditStatus=PASSED。

所有接口要求微信 Bearer 与 8–80 位 `Idempotency-Key`。`POST /api/v1/checkins/:id/versions` 仅记录本人且状态为 VALID 时可用，必须在原始 `submittedAt` 后 24 小时内。请求可含 title、text、fileIds、batchId、location、reason（后端 location 兼容保留，小程序定位输入关闭）；省略字段沿用最新版本，显式空文件数组或 null 文字/位置清空对应内容。纯空操作返回 409。新上传附件需 `batchId`，并在原事务内复核归属、活动、对象及状态；旧附件可在新版本中复用，但不能跨记录复用。每次编辑创建完整版本快照，不覆盖旧正文、附件或位置。响应含记录 ID、操作、版本 ID 和当时状态。

`DELETE /api/v1/checkins/:id` 仅本人软删除有效记录。`POST /api/v1/checkins/:id/restore` 仅本人在 `deletedAt` 后 7 天内恢复；恢复重新占用原业务日额度，满额返回 `CHECKIN_DAILY_LIMIT_REACHED`。恢复新增 RESTORE 内容版本，复制删除前快照。`POST /api/v1/checkins/:id/void` 仅活动发起人作废有效记录，必须给出原因。无权访问统一 404；过期、状态不允许、空编辑或同键异参返回 409。所有状态接口重复同键同参返回首次操作结果。

状态只允许 `VALID → DELETED → VALID`、`VALID → VOIDED`。删除、恢复、作废在记录行锁与对应日统计行锁下更新原始记录、日计数、首次/最后提交时间、独立状态审计、通用审计、Outbox 和幂等操作表；任何失败整体回滚。状态审计含前后状态、操作者、原因、requestId、时间，不含正文、精确位置和文件 objectKey。编辑在记录行锁下更新版本与 `currentVersion`，并同事务写审计、事件和幂等记录。

新增 `Checkin.VersionCreated.v1`、`Checkin.Deleted.v1`、`Checkin.Restored.v1`、`Checkin.Voided.v1`，aggregateType 均为 `CheckinSubmission`，aggregateId 为记录 UUID。payload 仅含 submissionId、actorId，以及版本号/版本 ID 或业务日期，不含正文、坐标、文件 key。既有 `Checkin.Submitted.v1` 不变；Worker 当前已将版本、删除、恢复、作废事件接入 projectStatisticsEvent，处理反向统计；不再是预留空消费者。

产品口径真源：[m4-pm-01-checkin-lifecycle-decisions.md](../records/m4-pm-01-checkin-lifecycle-decisions.md)：24 小时编辑、7 天恢复、仅发起人作废、软删不物理清理。实现须与该文件一致。历史列表/详情由 CheckinHistoryController 提供；旧独立前端历史页未注册，现有入口为活动动态、记录详情/版本及成员记录。

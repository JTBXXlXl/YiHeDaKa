# M2-BE-07 模板契约 v1（待联调）


> 2026-12-21 全量回归修复：`POST /api/v1/activity-templates/:id/create-activity` 新增可选 UUID `planId`；创建圈内任务时必须与 `groupId` 一起传同圈可管理计划，沿用活动服务的成员/管理者、计划状态和日期窗口校验。个人打卡不传 `groupId/planId`。幂等指纹包含已提供的 planId，同键换计划 409；未传 planId 的个人历史指纹保持兼容。

> 2026-12-21：新模板仅支持 CHECKIN；历史 SIGNIN 模板不可再生成活动，圈内模板创建活动同样必须提供 planId。见 [关闭契约](../retired/retired-features-contract.md)。

M8-SAFE-01 增量（开发中）：创建 PERSONAL/GROUP 模板时，先校验分类及圈子管理权，再审核名称、描述和标题模板。更新模板时先校验当前所有权/圈管理权、模板状态及新分类，再审核修改的文本。审核未通过时不创建模板或修改旧模板，返回原审核错误及本人私有 `draftId`/`draftSaved`；固定站内信不含正文。模板创建稿与更新稿均可编辑并显式重试；创建稿重试沿用原幂等键，见 [修改稿契约](content-safety-draft-contract.md)。

## 产品口径和边界

模板作用于活动草稿的初始值。OFFICIAL 模板可由所有登录用户查看、使用，但用户 API 不能创建、编辑或归档；PERSONAL 仅创建者可见和维护；GROUP 由有效群成员查看、使用，由有效 OWNER/ADMIN 维护，群解散或成员失效后不可见。官方运营写接口需后台认证/RBAC，当前代码库尚无此基础设施；本卡禁止通过小程序用户身份伪造运营角色。`cover_file_id` 保留扩展字段，文件模块上线前不得绑定。

群组普通成员使用 GROUP 模板默认创建个人草稿；只有具备现有群组活动创建权限的管理员/群主可显式传同一 `groupId` 创建群组草稿。这既保持“群成员可使用”，又不绕过 M2-BE-03 群组活动权限。模板分类由独立迁移预置 READING、FITNESS、GENERAL；仅 ACTIVE 分类可用。

## API

所有路径均在 `/api/v1` 下，需 access token，使用标准响应信封和 requestId。

| 方法 | 路径 | 规则 |
| --- | --- | --- |
| GET | `/template-categories` | 返回 `{items}`；仅启用分类 |
| GET | `/activity-templates` | `scope?`、`categoryId?`、`activityType?`、`page=1`、`pageSize=20`（最多 100）；只返回有权查看的 ACTIVE 模板 |
| GET | `/activity-templates/:id` | 对象级可见性；返回规则快照，不返回创建幂等指纹 |
| POST | `/activity-templates` | PERSONAL/GROUP；`Idempotency-Key` 8–80 位，按用户唯一；相同键不同输入 409 |
| POST | `/activity-templates/:id/update` | 本人或群管理员；可编辑名称、说明、分类、标题模板、时区、可见性、加入策略和规则，按 DTO/Service 校验；版本递增 |
| POST | `/activity-templates/:id/archive` | 软归档，重试返回已归档；活动快照不受影响 |
| POST | `/activity-templates/:id/create-activity` | `Idempotency-Key` 8–80 位；必填 `targetCheckinDays`；可选 title、groupId、planId；个人创建普通 DRAFT，圈内创建必须给同圈 planId（服务端推导起止，固定每日） |

模板编辑采用 POST，避免微信 `wx.request` 对 PATCH 的限制。后端模板 API 已挂载；当前小程序模板中心页面未注册。模板类型、所有者和活动类型创建后不可改；OFFICIAL 不通过此 API 写入。

## 快照、事务和事件

`rule_snapshot` 存经 ActivityRulePolicy 校验的时区、可见性、加入策略和规则。使用模板时，在一个 PostgreSQL 事务内锁定模板并调用 ActivityService 的事务内创建逻辑，写入活动及独立 `activity_rules`、来源模板 ID/版本、成员、审计、Outbox，再增加 usage_count。模板后续修改或归档不会改变历史活动规则。相同用户和 Idempotency-Key 的重试返回原活动且不增加使用次数；不同请求内容复用同键返回 409。分类/模板与活动的 FK、唯一约束和检查约束在迁移中实现。

新增 `Template.Created.v1`、`Template.Updated.v1`、`Template.Archived.v1`、`Template.Used.v1`，aggregateType=`ActivityTemplate`，aggregateId=模板 UUID。通用信封包含 eventId、eventType、version、aggregateId、occurredAt、requestId；payload 含 templateId、actorId，创建含 scope/version，更新含 version，使用含 activityId/version。无名称、说明、规则正文或幂等键。Worker 注册 v1 幂等空消费者；复用既有重试、退避、死信和人工重放。活动创建仍发 `Activity.DraftCreated.v1`，与模板使用事件同事务。

## 恢复与联调

迁移 `20261114120000_m2_be_07_templates` 独立创建分类/模板及活动来源字段。隔离库可执行 `prisma/rollbacks/20261114120000_m2_be_07_templates.down.sql`，再 `prisma migrate deploy`；有活动引用模板时不在生产库直接回滚，应前向修复或快照恢复。当前模板后端维护和使用接口保留；前端模板页未注册，不列为待自动恢复的入口。OFFICIAL 不通过用户创建接口写入。

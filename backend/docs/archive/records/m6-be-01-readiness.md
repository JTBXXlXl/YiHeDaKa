# M6-BE-01 订阅授权与个人提醒规则


当时状态（对应开发阶段）：**Integrated（本机有条件）**。任务计划依赖 `M6-PM-01`（已有条件冻结）与 `M5-QA-01`（仍未签收）。本机 HTTP + PostgreSQL 联调已过；真机订阅与里程碑 Accepted 仍待 `M6-QA-01`。证据见 [m6-be-01-integration-20261119.md](m6-be-01-integration-20261119.md)。

## 契约（已落地）

- 微信订阅授权由小程序端点击 `wx.requestSubscribeMessage` 触发；后端只记录逐模板 `ACCEPT|REJECT|BAN`，不主动发起授权。
- 一次性订阅按可发送次数计数；`ACCEPT` +1，`REJECT`/`BAN` 更新状态不扣历史次数。用户只能读写本人规则与授权记录。
- API：`PUT/GET/DELETE /api/v1/activities/:id/reminder-rule`、`POST /api/v1/notifications/wechat-subscriptions`、`GET /api/v1/me/reminders`（含 `rules` / `subscriptions` / `deliveries`）。见 `api-contract.md`。
- 规则字段：`enabled`、`remindTime`（`HH:mm`）、IANA `timezone`、ISO `weekdays`（`[]`=每天）、`skipWhenCompleted`（默认 true）。
- 仅已发布 CHECKIN 的合格参与者可读写本人规则（个人：ACTIVE 活动成员；群组：ACTIVE 圈成员，且 `openToMembers=false` 时还须 ACTIVE 活动成员）。不可见统一 404。删除只删本人规则行。
- 时区调度、完成检查、发送去重与重试属 **M6-BE-02**；本卡只保留查询/扣减边界。

## 实现与迁移

复用 M15：`wechat_subscription_receipts` / `wechat_subscription_grants` / `user_reminder_preferences`。新增 `reminder_rules`（迁移 `20261119030000_m6_be_01_personal_reminder_rules`；回滚 `prisma/rollbacks/20261119030000_m6_be_01_personal_reminder_rules.down.sql`）。

与 PM R3/R6 对齐：字段默认、参与门槛、结束后保留规则行（停发由 BE-02 复核）、`incompleteOptOut` 不抑制 `PERSONAL_REMINDER`。客户端自报授权**不**视为平台侧核验（PM R2）。

## 验证

- PostgreSQL：`notification.integration.spec.ts` **3/3**（含 REJECT 记状态不扣次）。
- HTTP：`integrate:m6-fe-01` **9/9**（与 FE 同契约）。
- 不得因本机绿标 Accepted；须 M5-QA 签收与真机模板证据后方可汇合。

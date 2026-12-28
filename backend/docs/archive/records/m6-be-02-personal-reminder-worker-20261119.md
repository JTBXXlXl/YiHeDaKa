# M6-BE-02 个人提醒调度与发送（2026-11-19）


依据 `m6-pm-01-personal-reminder-decisions-20261119.md`。状态：**Integrated（本机有条件）**。复用 M15 `notification_intents`、`notification_attempts`、授权预占、Worker 与发送网关。

## 实现

- 每分钟扫描启用的个人规则。规则时区的墙钟时间命中后，按活动时区确定业务日；ISO weekdays 空集合表示每天。允许 5 分钟调度窗口，过窗不补发；静默期（用户偏好时区 22:00–08:00）不顺延。
- 创建意图与发送前均复核用户、圈/活动成员、任务状态、规则、业务日要求与完成事实。`skipWhenCompleted=false` 允许已完成时发送；全局 `incompleteOptOut` 仅抑制 M15，不抑制个人规则。
- 同一用户/活动/业务日个人提醒优先：先扫描个人规则；若 M15 意图已待发，则同一事务内标记 `SKIPPED_DEDUP_M6`、释放其预占并预占个人提醒；M15 后续扫描看到个人意图即跳过。已进入发送或已送达的 M15 意图不会再补发个人提醒。
- 共用 M15 发送链路：唯一键抑制重复，明确不可重试错误一次终止，暂时错误有限退避，超窗放弃（`WINDOW_EXPIRED`），结果写 `notification_attempts`。未知发送结果保留预占且不重发，防止重复微信消息。`GET /api/v1/me/reminders` 增加最近 50 条发送状态。
- 网关支持 `WECHAT_NOTIFICATION_MODE=unavailable|sandbox|live`：默认 fail-closed；`sandbox` 本机伪 SENT 并写 NDJSON 证据（含 `purpose=PERSONAL_REMINDER`）；`live` 调微信 `subscribeMessage.send`（一次性订阅「签到提醒」字段映射见 [m6-notification-sandbox-20261119.md](m6-notification-sandbox-20261119.md)）。

## 验证

- 通知 Worker PostgreSQL 集成：同日去重、成员退出取消、圈参与门槛、个人优先接管 M15、明确失败不循环、完成后跳过与 opt-out 独立、**超窗放弃与静默期不建意图**。
- 时间策略单测：规则时区 / weekdays / 5 分钟窗、静默期。
- 2026-11-19 联调复跑：`npx jest test/notification.worker.integration.spec.ts test/notification.policy.spec.ts --runInBand --forceExit` **11/11 PASS**。
- 2026-11-19 沙箱联调：`npm run integrate:m6-be-02` **6/6 PASS**（真实网关 `PERSONAL_REMINDER` SENT + `storage/notification-sandbox/deliveries.ndjson` 增长 + 同日去重）。联调前须停 `start:worker:dev`，避免与脚本争抢意图。

## 未做 / 门禁

- 微信公众平台真实模板 + `live` 适配器未接入；不得宣称真机已送达或 M6 Accepted。
- M6-QA-01 / M5-QA 累加签收仍未通过。

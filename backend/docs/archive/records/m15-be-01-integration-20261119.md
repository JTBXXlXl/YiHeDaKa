# M15-BE-01 本机联调证据（2026-11-19）


当时状态（2026-11-19）：**Integrated（本机有条件）**。沙箱 ≠ 微信 `live` 真机实发；不替代 `M15-QA-01` / `M14-QA-01`；不宣称里程碑 Accepted。

依据：`m15-pm-01-reminder-decisions-20261118.md`；实现边界见 `m15-be-01-readiness-20261118.md`；网关模式见 `m6-notification-sandbox-20261119.md`。

## 复跑结果

| 层 | 命令 | 结果 |
| --- | --- | --- |
| 策略单测 | `npx jest test/notification.policy.spec.ts --runInBand` | **PASS**（任务时区窗口、短窗、静默期；含 M6 个人窗口断言） |
| DB/服务集成 | `npx jest test/notification.integration.spec.ts --runInBand` | **3/3 PASS**（仅创建者改开关、订阅幂等/隔离、个人规则门槛） |
| Worker 集成 | `npx jest test/notification.worker.integration.spec.ts --runInBand --testTimeout=30000` | **7/7 PASS**（同日一次、退圈取消、`openToMembers` 收窄、M6 去重优先、非重试失败、完成跳过、超窗/静默） |
| HTTP 消费面 | `cd wechat-miniprogram && npm run integrate:m15-fe-01` | **10/10 PASS**（默认关、成员不可写、开关立即生效、订阅 ACCEPT/REJECT、me.reminders、opt-out） |

说明：与长驻 API 并发时，`notification.integration` 偶发 Prisma `40001` 序列化冲突；**隔离复跑 3/3 通过**。跑 Worker 套件前宜停 `start:worker:dev`，避免 `deliverPending` 争抢意图。

## 覆盖场景（对照验收要点）

| 验收要点 | 证据 |
| --- | --- |
| 去重限流可观测 | jest：同日只发一次；与 M6 同日 `SKIPPED_DEDUP_M6` |
| 退圈停止发送 | jest：预占后退圈 → `MEMBERSHIP_INACTIVE`，授权退还 |
| 开关立即生效 | HTTP：settings 更新立即；关开关路径由 Worker 扫描跳过 |
| M16 参与门槛 | jest：关 `openToMembers` 仅活动成员可收 |
| 订阅记账 | HTTP + jest：ACCEPT 幂等计次；REJECT 记状态 |

## 范围边界

- 本卡：任务双开关、订阅授权、Worker 扫描/发送、去重/预占/退圈、sandbox 伪 SENT。
- 非本卡：`WECHAT_NOTIFICATION_MODE=live` 真机模板实发；死信人工重放与性能压测归 `M15-QA-01`。

## 复现

```bash
# 建议：停 notification Worker 长驻进程
npx jest test/notification.policy.spec.ts test/notification.integration.spec.ts test/notification.worker.integration.spec.ts --runInBand --testTimeout=30000

cd ../wechat-miniprogram
npm run integrate:m15-fe-01
```

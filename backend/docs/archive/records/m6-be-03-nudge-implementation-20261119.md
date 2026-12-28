# M6-BE-03 单人/批量催办实现（2026-11-19）


依据 `m6-pm-02-nudge-interaction-decisions-20261119.md` R2–R4。状态：**Integrated（有条件）**。本机联调见 `m6-be-03-integration-20261119.md`；真机微信实发仍待 M6-QA。

## 接口

- `GET /api/v1/activities/:id/nudge-candidates?page=1&pageSize=20`：仅任务创建者查询今日未完成候选，返回 `businessDate,total,sendableCount,items[]`。每项含 `userId,nickname,avatarUrl,hasSubscription,canSend,reason,sentToday,nextAllowedAt`。不返回 openid。
- M8-SAFE-02 头像增量：候选项的 `avatarUrl` 经统一头像投影；已删除、待审、旧对象审核结果的头像不返回原始文件 ID 或旧签名 URL。`live` 模式仅在当前对象取得微信明确通过并满足文件状态时签发可用预览 URL。
- `POST /api/v1/activities/:id/nudges`，必须带 `Idempotency-Key`；请求 `{mode:'SINGLE',recipientId,targetDate?}` 或 `{mode:'INCOMPLETE',targetDate?}`，只允许活动时区今日。响应含批次请求、可发、成功、失败、跳过数及每人状态。
- `GET /api/v1/activities/:id/nudges?page=1&pageSize=20`：创建者查看催办批次和明细。

## 实现

新增 `nudge_batches` / `nudge_deliveries`，迁移 `20261119040000_m6_be_03_nudges`，回滚脚本同名。候选按 M16 参与模式选择，使用 M14 任务日事实筛掉已完成及非要求日。单人目标不在候选或已完成时拒绝。批量逐人复核，单批上限 500。无授权次数、每日两次成功上限、距离上次成功不足两小时等原因逐人标记，不影响其他人。限频只统计 `SENT`；并发的 `RESERVED/UNKNOWN` 暂阻止同人再次发送，避免重叠请求双发。催办不受静默期影响，与 M15/M6 提醒共享模板授权次数，但不共享每日一条去重键。

预占授权后使用现有 `NotificationGateway`；成功扣一次，明确失败释放预占，未知结果保留预占避免重复。

### RESERVED 崩溃恢复（本轮补齐）

- `NudgeService.recoverStaleReservations(now, leaseMs=120000)`：将超时仍为 `RESERVED` 的投递标为 `UNKNOWN` / `LEASE_EXPIRED`，释放 `wechat_subscription_grants.reserved_count`，回写批次计数；**绝不**再次调用网关。
- Worker 分钟扫描（`NotificationWorker.run`）先执行恢复，再扫提醒意图。
- 同日 `UNKNOWN` 仍计入限频阻挡，防止疑似已发后重发。

验证：`test/nudge.integration.spec.ts` 含限频/幂等/完成筛除及 RESERVED 恢复用例；TypeScript 检查通过。真机模板发送仍待环境。

2026-11-19 再领复核：`npx jest test/nudge.integration.spec.ts --runInBand` **3/3 PASS**。

2026-11-19 联调：jest **3/3** + `integrate:m6-fe-02` **10/10**（沙箱 NUDGE SENT 证据追加）；详见 `m6-be-03-integration-20261119.md`。

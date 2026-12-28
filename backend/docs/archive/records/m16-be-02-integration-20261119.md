# M16-BE-02 本机联调证据（2026-11-19）


当时状态（2026-11-19）：**Integrated（本机有条件）**。不替代真机 / `M16-QA-01` Accepted。

依据：`m16-pm-01-open-to-members-decisions-20261119.md` R5/R8；实现见 `m16-be-02-reminder-candidates-20261119.md`；契约 `activity-contract.md`「M16 参与模式」。

## 复跑结果

| 检查 | 结果 |
| --- | --- |
| `npx jest test/open-to-members.integration.spec.ts --runInBand --forceExit` | **5/5 PASS**（门槛/`canSubmit`/`openToMembers`） |
| `npx jest test/notification.worker.integration.spec.ts --runInBand --forceExit` | **7/7 PASS**（含关模式仅活动成员候选 + 发送前复核；退圈 `MEMBERSHIP_INACTIVE`） |
| `cd wechat-miniprogram && npm run integrate:m16-fe-02` | **10/10 PASS**（详情开/关、关模式空态、邀请后可打卡） |
| `cd wechat-miniprogram && npm run integrate:m16-fe-03` | **6/6 PASS**（列表/圈任务/计划摘要 `openToMembers` →「仅受邀」） |
| API `health/live` + `ready` | up（本轮联调时） |

## 本轮修复

- `NotificationWorker.deliver`：成员失效（退圈/非活动成员）优先于硬过期/窗口判定，避免误记 `WINDOW_EXPIRED`。
- 关模式提醒用例自包含：先 LEFT 再扫，消除顺序依赖。

## 覆盖场景

| 项 | 层 | 结果 |
| --- | --- | --- |
| 详情/列表/计划任务摘要返回 `openToMembers` | HTTP | PASS |
| 关模式 `canSubmit=false`；邀请 ACTIVE 后可提交 | jest + HTTP | PASS |
| 开模式圈成员可直提；个人固定 `false` | jest + HTTP | PASS |
| 关模式提醒仅 ACTIVE 活动∩圈成员；发送前复核跳过 | jest | PASS |
| 退圈/失活 → `MEMBERSHIP_INACTIVE` 并释放预留 | jest | PASS |

## 范围边界

- 本卡：摘要暴露、邀请前置提示契约、M15 关模式提醒候选收窄。
- 非本卡：创建/更新字段与提交门槛主体（BE-01）；真机 / `M16-QA-01`。

## 复现

```bash
# backend
npx jest test/open-to-members.integration.spec.ts --runInBand --forceExit
npx jest test/notification.worker.integration.spec.ts --runInBand --forceExit

# wechat-miniprogram（API :3000 就绪）
npm run integrate:m16-fe-02
npm run integrate:m16-fe-03
```

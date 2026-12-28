# M7-BE-02 本机联调证据（2026-11-19）


当时状态（2026-11-19）：**Integrated（本机有条件）**。不替代 `M6-QA-01` / `M7-QA-01` / 真机；客服写操作属 M7-BE-03。

依据：`m7-pm-02-feedback-platform-roles-decisions-20261119.md` R2–R5；契约 `feedback-contract.md`；实现见 `m7-be-02-feedback-tickets-20261119.md`。

## 复跑结果

| 检查 | 结果 |
| --- | --- |
| `npm run db:migrate:status` | **PASS**（含 `20261119090000_m7_be_02_feedback_tickets`，schema up to date） |
| `npx jest test/feedback.integration.spec.ts --runInBand` | **3/3 PASS**（创建/脱敏/404、附件绑定、取消/WAITING_USER/重开） |
| `cd wechat-miniprogram && npm run integrate:m7-fe-02` | **9/9 PASS**（HTTP 消费面覆盖用户 API + 附件隔离；状态推进借本机 staff） |
| API `health/live` + `ready` | postgres/redis up（本轮联调时） |

## 覆盖场景

| 项 | 层 | 结果 |
| --- | --- | --- |
| BUG 创建 → OPEN/P2；电话脱敏；`clientContext` 白名单 | jest + HTTP | PASS |
| 幂等同键同参 / 异参 409 | jest | PASS |
| 非本人详情 404；列表仅本人 | jest + HTTP | PASS |
| `STAFF_INTERNAL` 用户端不可见 | jest + HTTP | PASS |
| `FEEDBACK_ATTACHMENT` 绑定；已 BOUND 拒绑 | jest | PASS |
| 反馈附件不可经打卡提交绑定 | HTTP | PASS |
| OPEN 取消 → CLOSED(`USER_CANCELLED`)；不可重开 | jest + HTTP | PASS |
| IN_PROGRESS 不可取消（借 staff claim） | HTTP | PASS |
| WAITING_USER 补充 → IN_PROGRESS；RESOLVED 重开须原因 | jest + HTTP | PASS |

## 范围边界

- 本卡：用户侧工单 CRUD、消息、取消/重开、附件用途隔离、脱敏与越权 404。
- 非本卡：客服队列/接单/内部备注/改优先级（BE-03）；真机与 `M7-QA-01`。

## 复现

```bash
# backend
npm run db:migrate:status
npx jest test/feedback.integration.spec.ts --runInBand

# wechat-miniprogram（API 需在 :3000 就绪）
npm run integrate:m7-fe-02
```

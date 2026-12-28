# M6-BE-01 本机联调证据（2026-11-19）


当时状态（2026-11-19）：**Integrated（本机有条件）**。不替代 `M5-QA-01` / 真机订阅 / `M6-QA-01`。

依据：`m6-pm-01-personal-reminder-decisions-20261119.md` R2/R3/R6；契约见 `api-contract.md`「M6 个人提醒」；实现边界见 `m6-be-01-readiness.md`。

## 复跑结果

| 检查 | 结果 |
| --- | --- |
| `npx jest test/notification.integration.spec.ts --runInBand` | **3/3 通过**（开关鉴权、ACCEPT 幂等计次 + REJECT 记状态不扣次、越权 404、规则 CRUD/`me.rules`） |
| `npm run integrate:m6-fe-01`（小程序 HTTP） | **9/9 通过**（空规则、PUT/GET `20:00`、订阅 ACCEPT、`me.reminders.rules|deliveries`、禁用/删除、opt-out 仅 M15） |
| `api-contract.md` / DTO Swagger | 已含 `GET/PUT/DELETE .../reminder-rule` 与 `me/reminders.rules` |
| 与 PM R3/R6 | 字段默认、参与门槛、不可见 404 与实现一致；调度发送属 M6-BE-02 |

## 范围边界

- 本卡：授权回执、可用次数、个人规则读写删除、查询。
- 非本卡：时区调度/发送（BE-02）、真机 `requestSubscribeMessage` / `live` 模板（QA）。

## 复现

```bash
# backend
npx jest test/notification.integration.spec.ts --runInBand

# wechat-miniprogram（API 需在 :3000 就绪）
npm run integrate:m6-fe-01
```

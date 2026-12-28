# M6 订阅消息模板沙箱（2026-11-19）


当时状态（2026-11-19）：**本机沙箱可用**。用于催办/提醒投递链路联调与证据留存；**不等于**微信真机/沙箱账号实发，不得据此宣称 M6-QA Accepted。

P0-07：live 仅数值 errcode=0 可确认 SENT；sandbox 的本地 SENT 仍只是模拟证据。异常响应和本人诊断的幂等重放规则见 [通知投递契约](../snapshots/notification-delivery-contract.md)，不能把沙箱或队列 job completed 当成真实送达。

## 配置

| 变量 | 含义 |
| --- | --- |
| `WECHAT_NOTIFICATION_MODE` | `unavailable`（默认，失败码 `TEMPLATE_UNAVAILABLE`）/ `sandbox`（本机伪 SENT）/ `live`（`subscribeMessage.send`） |
| `WECHAT_REMINDER_TEMPLATE_ID` | 模板 ID；沙箱可用占位；真机用公众平台一次性订阅「签到提醒」ID（与小程序 `reminderTemplateId` 一致）。字段：`thing1` 活动名称、`time13` 截止时间、`thing17` 签到创建人；跳转 `pages/activity-detail/index?id=` |
| `WECHAT_NOTIFICATION_SANDBOX_LOG` | 可选；默认 `storage/notification-sandbox/deliveries.ndjson` |

`.env.example` 已补充上述项。开发本机建议：

```env
WECHAT_REMINDER_TEMPLATE_ID=sandbox-tmpl-m6-dev
WECHAT_NOTIFICATION_MODE=sandbox
```

修改后须**重启 API**（及 Worker，若测个人提醒扫描）。

## 证据格式

每条成功沙箱投递追加一行 NDJSON，例如：

```json
{"at":"2026-11-19T05:37:20.000Z","mode":"sandbox","purpose":"PERSONAL_REMINDER","userId":"...","activityId":"...","businessDate":"2026-11-19","templateId":"sandbox-tmpl-m6-dev","result":"SENT"}
```

`purpose` 可为 `PERSONAL_REMINDER`（M6-BE-02）、`INCOMPLETE_REMINDER`（M15）或 `NUDGE`（M6-BE-03）。实现：`src/modules/notification/notification.gateway.ts`。

## 联调入口

```bash
# 后端仓库（先停 start:worker:dev）
npm run integrate:m6-be-02   # 个人提醒扫描→PERSONAL_REMINDER SENT + NDJSON

# 小程序仓库
npm run integrate:m6-fe-01   # 个人提醒规则/授权 HTTP
npm run integrate:m6-fe-02   # 催办 SENT + 证据文件增长
npm run integrate:m6         # FE-01/02/03 全套
```

后端 Worker 本机可用 `WECHAT_NOTIFICATION_MODE=sandbox` 跑个人提醒扫描发送（见 `test/notification.worker.integration.spec.ts` 与 `integrate:m6-be-02`）。2026-11-19：`integrate:m6` → **26/26**；FE-02 已写 `NUDGE`；`integrate:m6-be-02` 已写 `PERSONAL_REMINDER`。

## 真机解除条件

1. 微信公众平台订阅消息模板审核通过，填入真实 `WECHAT_REMINDER_TEMPLATE_ID`（与小程序 `config/env.reminderTemplateId` 一致）  
2. `WECHAT_NOTIFICATION_MODE=live`（网关已接 `cgi-bin/message/subscribe/send`）  
3. 真机在加入/创建/打卡/签到等手势路径调用 `requestSubscribeMessage`；每次 ACCEPT +1 可发次数，发送成功扣减  
4. 再申请复验 `M6-QA-01`（仍须 FE HTTP + 累加门禁）

字段映射（「签到提醒」一次性模板）：活动标题 → `thing1`（≤20 字）；业务日 + `dailyEndTime`（缺省 23:59）→ `time13`；活动创建者昵称 → `thing17`（≤20 字）。

授权额度：每次 `ACCEPT` `available_count + 1`（同幂等键不重复）；意图创建预占 `reserved_count`；发送成功扣减 `available_count` 并释放预占；跳过/明确失败只释放预占。`GET /me/reminders` 与订阅上报响应中的 `availableCount` 均为 `available_count - reserved_count`。

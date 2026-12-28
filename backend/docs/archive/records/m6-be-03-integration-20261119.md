# M6-BE-03 本机联调记录（2026-11-19）


当时状态（2026-11-19）：**本机联调通过（有条件）**。真机微信模板实发仍待，不得宣称 Accepted / 不改变 `M6-QA-01` 不通过。

## 命令与结果

| 层 | 命令 | 结果 |
| --- | --- | --- |
| DB 集成 | `npx jest test/nudge.integration.spec.ts --runInBand` | **3/3 PASS**（限频/幂等、完成筛除、RESERVED→UNKNOWN 不重发） |
| HTTP 消费面 | `cd wechat-miniprogram && npm run integrate:m6-fe-02` | **10/10 PASS**（candidates 鉴权、单人催办 SENT、幂等、批次列表） |

本轮 HTTP 跑时：API `health/live`+`ready` 正常；`.env` 已 `WECHAT_NOTIFICATION_MODE=sandbox` + `WECHAT_REMINDER_TEMPLATE_ID=sandbox-tmpl-m6-dev`。

## 沙箱证据

`storage/notification-sandbox/deliveries.ndjson` 本轮追加一行：

```json
{"at":"2026-11-19T07:10:41.915Z","mode":"sandbox","purpose":"NUDGE","userId":"fb22c798-c0a3-4bc3-9109-fd13cbddd647","activityId":"ad51da6e-d659-4357-9e4c-c9ddbd2ecb5b","businessDate":"2026-11-19","templateId":"sandbox-tmpl-m6-dev","result":"SENT"}
```

文件体积 496→744 字节。沙箱 ≠ 微信真机实发。

## 覆盖场景

| 项 | 结果 |
| --- | --- |
| 仅创建者可读 `nudge-candidates` / 可 `POST nudges` | PASS |
| 今日未完成候选 + `sendableCount` / `canSend` | PASS |
| 单人催办沙箱 `SENT` + 证据追加 | PASS |
| `Idempotency-Key` 同批回放 | PASS（集成测 + HTTP） |
| 已完成用户不进候选 / 直催拒绝 | PASS（jest） |
| 每人独立限频（SENT 计数；RESERVED/UNKNOWN 挡并发） | PASS（jest） |
| 超时 RESERVED → UNKNOWN，释放预占且不重发 | PASS（jest） |

## 残留

- `WECHAT_NOTIFICATION_MODE=live` + `subscribeMessage.send` 已接（一次性订阅「签到提醒」字段映射）；真机回执仍待 M6-QA
- 真机订阅授权与实发回执待 `M6-QA-01`
- 不替代 M1–M5 累加门禁

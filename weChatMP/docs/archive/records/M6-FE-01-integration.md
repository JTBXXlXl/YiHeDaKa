# M6-FE-01 联调记录


当时状态（对应开发阶段）：**本机 HTTP 联调通过**（`npm run integrate:m6-fe-01` → 9/9，2026-11-19）。承接 `M6-PM-01` / `M6-BE-01`：个人提醒规则 CRUD、订阅上报、`me/reminders.rules|deliveries`、opt-out 边界。真机订阅与 `M6-QA-01` 仍待。

## 契约

- `GET/PUT/DELETE /activities/:id/reminder-rule`
- `POST /notifications/wechat-subscriptions`
- `GET /me/reminders`、`POST /me/reminder-preferences`

## 当时的本机联调命令（旧脚本先核对现行契约）

```bash
npm run integrate:m6-fe-01
```

## 真机待验

- [ ] `requestSubscribeMessage` 真实模板弹窗
- [ ] 配置正式 `reminderTemplateId` 后余量展示
- [ ] 无「无限提醒」文案目视

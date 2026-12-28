# M15-FE-01 提醒设置


当时状态（对应开发阶段）：**本机 HTTP 联调通过**（`npm run integrate:m15-fe-01`）。承接 `M15-PM-01` / `M15-BE-01` Self Test：任务双开关、订阅上报、个人 opt-out。真机订阅与 `M15-QA-01` 仍待。

## 契约

- `GET/POST /activities/:id/reminder-settings`（仅任务创建者；立即生效）
- `POST /notifications/wechat-subscriptions`（`Idempotency-Key`；`grantStatus=ACCEPT|REJECT|BAN`）
- `GET /me/reminders`、`POST /me/reminder-preferences`（`incompleteOptOut`）

## 交付

- `services/reminders.ts`：文案、触发 hint、订阅上报、错误映射
- `pages/notifications`：余量 / opt-out / 开启订阅
- `pages/activity-create` / `activity-detail`：双开关（创建者）
- `pages/checkin-submit`：提交成功后「开启打卡提醒」
- `config/env.reminderTemplateId`：空则提示模板未配置（不假装真机可用）

## 当时的本机联调命令（旧脚本先核对现行契约）

```bash
npm run integrate:m15-fe-01
```

## 真机待验

- [ ] `requestSubscribeMessage` 真实模板弹窗与 ACCEPT/REJECT
- [ ] 配置 `reminderTemplateId` 后授权 +1 与余量展示
- [ ] 创建者关开关后成员不再收到（Worker / QA）
- [ ] 静默期、退圈停止发送（`M15-QA-01`）

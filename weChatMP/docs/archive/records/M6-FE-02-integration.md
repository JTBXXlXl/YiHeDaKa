# M6-FE-02 联调记录（催办未完成）


日期：2026-11-19  
当时状态（对应开发阶段）：**本机 HTTP 联调通过**（`npm run integrate:m6-fe-02` → 10/10）。含沙箱 SENT 与证据文件追加。真机微信实发仍待。

## 契约

- `GET /activities/:id/nudge-candidates`
- `POST /activities/:id/nudges` + `Idempotency-Key`
- `GET /activities/:id/nudges`

## 沙箱

API 需：`WECHAT_NOTIFICATION_MODE=sandbox` + `WECHAT_REMINDER_TEMPLATE_ID`（见 `backend/docs/m6-notification-sandbox-20261119.md`）。

## 当时的本机联调命令（旧脚本先核对现行契约）

```bash
npm run integrate:m6-fe-02
```

## 真机待验

- [ ] 正式模板实发与回执
- [ ] 限频 2 次 / 2 小时真机体感

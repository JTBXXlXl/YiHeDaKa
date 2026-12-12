# M4-FE-04 一键签到 / 扫码 / 动态码 / 进度联调与手工验收

状态：**本机 HTTP 联调通过**（`npm run integrate:m4-fe-04` → 9/10，1 SOFT：WebSocket 长连接，2026-11-17）。已按后端 `docs/signin-contract.md` 与 `docs/signin-progress-contract.md` 接入场次创建、一键签到、动态 QR、扫码、关闭、进度轮询（WebSocket 优先 + 5–10 秒 HTTP 兜底）与成员列表。真机扫码/相机与 `M4-QA` 签收仍待。

## 依赖与契约

- `POST /activities/:id/checkin-sessions`（发起人，`Idempotency-Key`）
- `POST /checkin-sessions/:id/signin`（成员一键，`Idempotency-Key`）
- `POST /checkin-sessions/:id/qr-token`（发起人动态令牌 + 小程序码素材，约 45 秒轮换）
- `GET /checkin-sessions/qr-assets/:assetId`（短期小程序码图片）
- `POST /checkin-sessions/scan`（`{token}` 或 `{scene}`，`Idempotency-Key`，可选 `X-Device-Id`）
- `POST /checkin-sessions/:id/close`
- `GET /checkin-sessions/:id/progress`、`GET /checkin-sessions/:id/members`
- WebSocket `/api/v1/ws/signin`（auth 消息携带 accessToken，禁止写入 URL）

无场次列表 API：最近场次 ID 仅缓存在本地 `easyhe_signin_session_*`，令牌本身不落盘、不进普通日志。

## 入口

- 已发布 `SIGNIN` 活动详情：发起人创建场次 → `pages/signin-host`；成员「去签到 / 扫码」→ `pages/signin-join`
- 主持页：优先展示微信小程序码（系统扫一扫可进签到页）；微信接口失败时降级 Canvas 备用码；倒计时自动刷新、进度、成员筛选、提前关闭
- 成员页：冷启动 `scene` 自动签到；一键签到（需 sessionId）与小程序内 `wx.scanCode`

## 本机联调证据

```bash
# 前置：backend npm run start:dev，Postgres/Redis 健康，local: 登录可用
cd wechat-miniprogram
npm run check
npm run integrate:m4-fe-04
```

| 项 | 结果 |
| --- | --- |
| SIGNIN 活动发布 + 邀请成员 | PASS |
| 发起人创建场次幂等；非发起人拒绝 | PASS |
| 成员一键签到 + 幂等复用 | PASS |
| 动态 qr-token（含 miniCode 素材） | PASS |
| 第二成员扫码成功；已签成员再扫 `SIGNIN_TOKEN_CONSUMED`；非成员 404 | PASS |
| 发起人 progress/members；成员不可读 progress | PASS |
| 关闭场次幂等；关闭后再取码 409 | PASS |
| WebSocket 推送 | SOFT（HTTP progress 已覆盖；真机长连接待手工） |

## 手工测试（未执行）

- [ ] 发起人创建场次成功进入主持页；弱网重试复用同一创建幂等键。
- [ ] 动态码到期前自动刷新；过期扫码提示「签到码已过期」。
- [ ] 成员一键签到成功；重复点击 / 再扫码返回已签到提示，不产生第二条。
- [ ] 非成员扫码 404 文案清晰；无效码提示重新扫码且不盲目重试。
- [ ] 主持页进度随签到变化；断开 WebSocket 后轮询仍可恢复最终状态。
- [ ] 提前关闭后二维码停止刷新，成员再签到被拒绝。
- [ ] 拒绝相机权限后可再次触发扫码；设备标识仅用于限流头。

自动化：`npm run check` 覆盖校验、错误映射、倒计时与 WS URL；`npm run integrate:m4-fe-04` 覆盖本机 HTTP 主路径。

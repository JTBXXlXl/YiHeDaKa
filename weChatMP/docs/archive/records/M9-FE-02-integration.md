# M9-FE-02 阅读录音与带书打卡提交


历史验收原文：状态：**本机 HTTP 联调通过**（`npm run integrate:m9-fe-02` → 9/9，2026-11-17）；**真机录音录制主路径通过**（2026-11-19，用户口述确认）。已交付打卡提交页内嵌录音（RecorderManager → AUDIO 上传会话 → complete）、选书（活动绑定必选 / 零绑定可选）、幂等提交与错误码文案。契约：`audio-upload-contract.md`、`checkin-audio-book-contract.md`、`m9-pm-02`。`M9-QA-01` 全量签收仍待（权限拒绝/边界分支等）。

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。


## 当时实现与现行差异

- `components/audio-recorder`：PM-02 状态机（权限/录制/试听/上传/重录/拒绝引导）；未上传完成 `ready=false`
- `services/uploads.ts`：`AUDIO` 分类、10MB、时长硬上限
历史实现说明：- `services/checkins.ts`：`bookId`、`contentRule.audio`、校验与 `AUDIO_*`/`BOOK_*` 文案

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。

历史验收原文：- `pages/checkin-submit`：选书区 + 录音区 + 成功态文案；网络失败复用同一幂等键

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。

- `pages/book-select`：新增 `activityBound` 模式（仅活动绑定 ACTIVE 书）
- 隐私政策新增「1.3 音频信息」

## 本机联调证据

```bash
# 前置：backend npm run start:dev，Postgres/Redis 健康，COS_MODE=local，local: 登录可用
cd wechat-miniprogram
npm run check
npm run integrate:m9-fe-02
```

脚本用最小可探测 M4A 容器走 `uploads/sessions` → local PUT → complete → `POST /checkins`，覆盖 FE 契约路径（非真机麦克风）。

| 项 | 结果 |
| --- | --- |
| health / local login | PASS |
| 含 `contentRule.audio` 活动创建并发布 | PASS |
| 无录音提交 → `AUDIO_REQUIRED` | PASS |
| 时长 2999ms → `AUDIO_DURATION_OUT_OF_RANGE` | PASS |
| 非法 AUDIO MIME → `VALIDATION_FAILED` | PASS |
| 零绑定 + 合法录音提交 VALID + 幂等复用 | PASS |
| 绑书活动：`BOOK_REQUIRED` / `BOOK_NOT_IN_ACTIVITY` / 合法带书提交 | PASS |

## 手工测试（部分执行 / 需真机）

- [x] 真机录音录制成功（2026-11-19 口述确认；见 `backend/docs/device-uat-m12-m14-partial-20261119.md`）
- [ ] audio required：无录音不可提交；上传完成后方可提交
- [ ] 拒绝麦克风：见拒绝文案与「去设置」；无本地「已打卡」
- [ ] 短于最小时长：提示重录，不进入 uploaded
- [ ] 当前验证：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。（原测试项已被现行范围替代，不沿用原勾选为本轮结果。）
- [ ] 当前验证：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。（原测试项已被现行范围替代，不沿用原勾选为本轮结果。）
- [ ] `BOOK_NOT_IN_ACTIVITY`：清空非法选中并提示
- [ ] 弱网重试复用同一幂等键；业务错误换新键
- [x] 真机 aac/m4a → 上传 → 提交主路径（2026-11-19；边界分支仍待）

## 自动化

- `npm run check`：含音频分类、校验、错误码与隐私条款
- `npm run integrate:m9-fe-02`：本机 HTTP 联调（需后端与 local 登录）

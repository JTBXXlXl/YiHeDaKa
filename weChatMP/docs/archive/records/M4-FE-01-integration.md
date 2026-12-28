# M4-FE-01 打卡提交联调与手工验收


历史验收原文：状态：**本机 HTTP 联调通过**（`npm run integrate:m4-fe-01` → 10/10，2026-11-17）。已交付打卡提交页：规则摘要、文字/图片/文件/视频/位置按活动规则显隐、文字草稿、上传就绪态、幂等键复用、防重复点击。入口：已发布 CHECKIN 且 `canSubmit` → 活动详情「去打卡」。页面：`pages/checkin-submit/index`。真机草稿恢复、弱网超时 UI、位置授权弹窗仍待手工。

现行对应行为：小程序提交页定位输入固定关闭；后端位置 DTO、快照及脱敏读取保留，不执行旧定位 UI 操作。


## 依赖与风险

- 依赖 `M4-BE-01/02`：`POST /api/v1/checkins` + `Idempotency-Key`；达上限 `409 CHECKIN_DAILY_LIMIT_REACHED`。
- 依赖 `M3-FE-01/02/03` 组件；**VIDEO / LOCATION 仅当活动 `contentRule` 显式启用时展示**，不自动扩宽旧规则。
- 上传 `complete` 需返回 `fileId`（本卡同步补齐后端响应）；否则有附件时前端拒绝提交并提示。
- 无「剩余次数」专用 API：页面展示每日上限说明，最终以服务端上限错误为准。
- `M4-PM-01` / `M3-QA-01` 未签收，不宣称里程碑通过。真实 COS 仍可能延期。

## 当时实现与现行差异

- `services/checkins.ts`：创建/位置读取、规则摘要、草稿本地存储、就绪校验、错误映射。
- `pages/checkin-submit`：多内容组合；同一 `batchId` 给图片/文件/视频；网络超时保留幂等键重试。
- `attachment-uploader` / `video-uploader`：`change` 事件增加 `uploadedFileIds`；支持外部 `batchId`。

## 本机联调证据

```bash
# 前置：backend npm run start:dev，Postgres/Redis 健康，COS_MODE=local，local: 登录可用
cd wechat-miniprogram
npm run check
npm run integrate:m4-fe-01
```

| 项 | 结果 |
| --- | --- |
| health + local 登录 | PASS |
| 文字必填活动创建/发布 | PASS |
| 空内容提交被拒（VALIDATION_FAILED） | PASS |
| 文字提交成功 + 同键重放同结果 + 同键异参 CONFLICT | PASS |
| 日上限 1：二次提交 409 CHECKIN_DAILY_LIMIT_REACHED | PASS |
| 图片 local 上传 complete 得 fileId 后提交成功 | PASS |
| 旧规则无 VIDEO/LOCATION：规则不扩宽；手动塞位置被拒 | PASS |
| 可选位置：跳过可提交；带位置可提交并可精确读取 | PASS |
| 历史条件：强制位置：无快照被拒；带快照可提交 | PASS；现行：小程序提交页定位输入固定关闭；后端位置 DTO、快照及脱敏读取保留，不执行旧定位 UI 操作。 |

## 手工测试（未执行）

- [ ] 仅文字必填活动：空内容不可点；填写后提交成功，重复点击不二次创建。
- [ ] 弱网超时后点提交：复用同一幂等键，返回首次结果。
- [ ] 达每日上限：提示「今日打卡次数已达上限」，正文/附件未半写入。
- [ ] 启用图片：上传完成拿到 fileId 后可提交；未完成时按钮禁用。
- [ ] 未启用 VIDEO/LOCATION 的旧活动：页面不出现对应入口；手动塞位置会被服务端拒绝。
- [ ] 当前验证：小程序提交页定位输入固定关闭；后端位置 DTO、快照及脱敏读取保留，不执行旧定位 UI 操作。（原测试项已被现行范围替代，不沿用原勾选为本轮结果。）
- [ ] 文字草稿：退出再进可恢复；提交成功后草稿清除。

自动化：`npm run check` 覆盖规则读取、就绪校验与错误映射；`npm run integrate:m4-fe-01` 覆盖本机 HTTP 主路径。

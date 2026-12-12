# M5-FE-04 异步 Excel 导出联调与手工验收

状态：**本机 HTTP 联调通过**（`npm run integrate:m5-fe-04` → 26/27，1 SOFT：24h 过期下载）。已交付导出配置、敏感字段二次确认、任务列表/进度轮询、取消、失败/过期提示与短期 URL 下载。契约对齐后端 `docs/export-contract.md`（M5-BE-06）。

## 入口

- 汇总页「导出 Excel」→ `pages/export/index?activityId=` 或 `?groupId=`

## 命令

```bash
# 前置：backend npm run start:dev + npm run start:worker:dev，Postgres/Redis 健康
cd wechat-miniprogram
npm run check
npm run integrate:m5-fe-04
```

## 实现要点

- `services/export.ts`：创建/列表/进度/取消/下载 URL；字段按 `MEMBER|DATE|ACTIVITY|RECORD` 收敛；`PHONE_MASKED` 必须 `sensitiveConfirmed: true`。
- 本地存储下载地址为相对路径 `/api/v1/export-jobs/local/...`，`resolveExportDownloadUrl` 拼 API origin 后再 `wx.downloadFile`（与附件预览一致）；不缓存签名 URL。
- 幂等键保留至创建成功；失败可同键重试；改条件会换新键。
- 任务列表 8 秒轮询，仅存在 `PENDING/PROCESSING` 时轮询，终态停止。
- `EXPIRED` 前端禁用下载；取消/非成功态取 URL 返回 CONFLICT。

## 本机联调结果（2026-11-16）

| 项 | 结果 |
| --- | --- |
| 活动 MEMBER/DATE/RECORD + 圈子 ACTIVITY 创建 | PASS |
| 圈子+MEMBER 类型拒绝 | PASS（VALIDATION_FAILED） |
| 脱敏未确认 403 / 确认后创建 | PASS |
| 幂等同键复用 / 异内容 409 | PASS |
| 取消排队任务 + 重复取消 | PASS |
| 列表与轮询至 SUCCEEDED | PASS（rows=2） |
| 现取相对 URL → 下载 xlsx（PK zip） | PASS（6001 bytes） |
| 非发起人创建 404；取消后不可下载；成功后不可取消 | PASS |
| 24h EXPIRED 真过期下载 | SOFT（单测门控 + 后端 CONFLICT 契约已覆盖） |

自动化：`npm run check` 覆盖字段默认、二次确认、轮询/下载门控、相对 URL 解析与错误映射。

## 手工测试（未执行 / 需开发者工具或真机）

- [ ] 活动范围可选按成员/日期/逐条；圈子仅按活动。
- [ ] 含脱敏手机号时弹二次确认，取消不创建；确认后成功创建。
- [ ] 任务进度更新；取消排队/处理中任务成功；终态不再轮询。
- [ ] 成功任务可 `openDocument` 打开 xlsx；过期任务按钮禁用且接口 CONFLICT 提示过期。
- [ ] 重复点击创建不会并发多任务（同幂等键）。

真实腾讯云 COS 签名下载、生产规模导出压测仍待云凭证与里程碑回归。

# M10-SLICE-01 完成日单维排行（简版 FE）


当时状态（对应开发阶段）：**本机 HTTP 联调通过**（`npm run integrate:m10-slice-01` → 9/9，2026-11-17）。已交付圈子「完成日」周/月排行简版页；契约对齐增量需求 B.3 与 `backend/docs/group-leaderboard-contract.md`。五维 UI 已由 `M10-FE-01` 承接（`npm run integrate:m10-fe-01` → 7/7）。

依赖：

历史实现说明：- 口径：复用 M5 `leaderboardCompletedDays`（同日多提交计 1、dense rank 跳号、补卡默认 `count_for_leaderboard=false`）

现行对应行为：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。

- BE：`GET /api/v1/groups/:groupId/leaderboards`（切片完成日两 metric）已实现
- `M10-PM-01` 全量五维冻结可后补；切片空态文案见 `leaderboardCopy`

## 约定契约（供 BE 对齐）

```
GET /groups/:groupId/leaderboards
  ?metric=WEEKLY_CHECKIN|MONTHLY_CHECKIN
  &period=2026-W47|2026-11
  &page=&pageSize=

data: {
  metric, metricVersion, periodType, period, periodLabel?,
  items: [{ rank, userId, nickname, avatarUrl, value, secondaryValue?, tied }],
  total, page, pageSize
}
```

- 非成员：`403` 或 `404`（隐藏资源）
- 同分并列跳号；`tied=true`
- 后续五维：`BOOK_COUNT` / `RECORDING_COUNT` / `RECORDING_DURATION`（本切片 FE 拒绝请求）

## 命令

```bash
# 前置：backend 已启动，Postgres/Redis 健康，local: 登录可用
cd wechat-miniprogram
npm run check
npm run integrate:m10-slice-01
```

## 当时实现与现行差异

- `services/leaderboard.ts`：切片 metric 门禁、ISO 周/月 period、空态/错误映射、API
- `pages/group-leaderboard`：周/月切换、周期导航、名次/昵称/完成日、并列、仅自己上榜提示、加载失败重试
- `pages/group-detail`：成员可见「完成日排行」入口（解散圈隐藏）

## 本机联调结果（2026-11-17）

| 项 | 结果 |
| --- | --- |
| health / local 登录 | PASS |
| 圈子 + 圈打卡种子（同日两次仍计 1 完成日） | PASS |
| 周榜：owner value=1、metricVersion、periodType | PASS |
| 月榜：owner value=1 | PASS |
| 作废后周榜回落（完成日移除） | PASS |
| 空周期（前两周）total=0 | PASS |
| 未交付 metric `BOOK_COUNT` → VALIDATION_FAILED | PASS |
| 非成员 → FORBIDDEN | PASS |

## 手工测试（未执行 / 需开发者工具）

- [ ] 成员进入排行：周/月切换不串数据；空态文案正确
- [ ] 有完成日：名次、并列跳号与数值正确；本人行有「我」标记
- [ ] 非成员无入口；直链打开拒绝
- [ ] 当前验证：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。（原测试项已被现行范围替代，不沿用原勾选为本轮结果。）
- [ ] 弱网失败可重试

## 自动化

- `npm run check`：含 `tests/leaderboard.spec.cjs`
- `npm run integrate:m10-slice-01`：本机 HTTP 联调

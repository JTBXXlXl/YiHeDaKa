# M10-FE-02 个人阅读统计与全站用户榜


当时状态（对应开发阶段）：**本机 HTTP 联调通过**（`npm run integrate:m10-fe-02` → 14/14，2026-11-17）。已按 `backend/docs/personal-reading-contract.md` 与 `m10-pm-02-global-personal-decisions-20261117.md` 接入个人周/月阅读统计页、全站五维榜与主动参与开关；圈子完成日榜仍走独立入口（`M10-SLICE-01` / 圈子详情），页面明确标注两种作用域。真机与 `M10-QA-02` 签收仍待。

## 依赖

- BE：`M10-BE-04`（`GET /statistics/reading`、`GET/PUT /leaderboards/global/participation`、`GET /leaderboards/global`）
历史实现说明：- 口径：跨活动自然日去重；个人统计含有效补卡；全站计榜完成日仅普通提交或显式 `countForLeaderboard`；默认不参与全站榜

现行对应行为：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。

- 不可用圈榜结果冒充全站；不可用 M5 `user_global_stats.total_completed_days`（求和）替换本接口（去重）

## 约定契约

```
GET /statistics/reading?period=YYYY-Www|YYYY-MM
  → periodType,period,metricVersion,completedDays,leaderboardCompletedDays,
    bookCount,recordingCount,recordingDurationMs(string)

GET /leaderboards/global/participation → { enabled }
PUT /leaderboards/global/participation { enabled: boolean }

GET /leaderboards/global
  ?metric=WEEKLY_CHECKIN|MONTHLY_CHECKIN|BOOK_COUNT|RECORDING_COUNT|RECORDING_DURATION
  &period=YYYY-Www|YYYY-MM&page=&pageSize=
  → scope:GLOBAL, metric, metricVersion, periodType, period, items[], total, page, pageSize
```

- `RECORDING_DURATION.value` / `recordingDurationMs` 为十进制毫秒字符串
- 未参与者可鉴权看榜，但本人不上榜；退出后读取立即过滤

## 命令

```bash
# 前置：backend 已启动，Postgres/Redis 健康，local: 登录可用；本脚本会调用
# backend `npm run statistics:personal:rebuild -- --user-id <uuid>` 回填投影
cd wechat-miniprogram
npm run check
npm run integrate:m10-fe-02
```

## 当时实现与现行差异

- `services/personal-reading.ts`：个人统计 / 参与开关 / 全站榜 API、时长与指标格式化、作用域文案
- `pages/reading-stats`：个人周/月切换、五指标卡片、跳转全站榜
- `pages/global-leaderboard`：作用域标签、参与开关、完成日/书本/录音数/时长 Tab、周/月榜切换；不提供日期翻页，始终拉取当前最新周期
- `pages/home`：登录后标题栏「排行榜」入口直达全站榜
- `pages/profile`：入口「阅读统计」「全站排行」；圈子榜仍仅从圈子详情进入

## 本机联调结果（2026-11-17）

| 项 | 结果 |
| --- | --- |
| health / local 登录 | PASS |
| 跨活动同日种子 + personal rebuild | PASS |
| 周/月个人统计 completedDays=1（跨活动去重） | PASS |
| 拒绝任意 userId / 非法周期 | PASS |
| 默认未参与；未参与不上榜 | PASS |
| 开启后周/月榜可见；BOOK_COUNT 可查 | PASS |
| 退出后立即下榜 | PASS |
| 非法 metric / 非布尔 enabled | PASS |

## 手工测试（未执行 / 需开发者工具）

- [ ] 「我的」→ 阅读统计：周/月切换不串数据；空周期指标为 0
- [ ] 首页排行榜按钮进入全站榜；无上一周/下一月翻页，仅周榜/月榜
- [ ] 全站排行页眉为「全站用户榜」，可见与圈子榜区分文案
- [ ] 开启参与后本人行标记「我」；关闭后消失且仍可浏览榜
- [ ] 当前验证：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。（原测试项已被现行范围替代，不沿用原勾选为本轮结果。）
- [ ] 圈子详情「完成日排行」仍进圈子榜，不进全站页

## 自动化

- `npm run check`：含 `tests/personal-reading.spec.cjs`
- `npm run integrate:m10-fe-02`：本机 HTTP 联调

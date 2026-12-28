# M10-SLICE-01 圈子完成日排行契约


## M10-BE-03 五维兼容扩展（待正式口径签收）

原 `WEEKLY_CHECKIN`／`MONTHLY_CHECKIN` 路径、参数、数字 `value` 与即时读取保持不变。新增 `BOOK_COUNT`、`RECORDING_COUNT`、`RECORDING_DURATION`；后三者的 `period` 可用 `YYYY-Www` 或 `YYYY-MM` 选择周／月，响应 `periodType` 如实返回。前两者仍分别只接受周／月格式。新增指标从 M10-BE-02 圈子投影表读取，仅当前 ACTIVE 群成员、正值行上榜；群不存在 404，非成员、已退出或解散群 403。`page` 从 1 开始，`pageSize` 1–100；非法 metric/period 为 400。新增指标读取时不扫描原始打卡表。

主值降序，同值共用竞争名次并跳号，同值按 `userId` 稳定排序，`tied=true` 标记多人同值。`BOOK_COUNT`、`RECORDING_COUNT` 的 `value` 是数字；`RECORDING_DURATION` 的 `value` 是十进制毫秒**字符串**，避免 BIGINT/JavaScript 安全整数溢出。新指标 `secondaryValue=null`、`metricVersion=1`；次级排序待 M10-PM-01 正式冻结后另作兼容版本修订。空榜 `items=[]`、`total=0`。新增指标依赖投影，部署前应运行 `statistics:group:rebuild` 回填历史，再用 `--check-only` 验证漂移为 0。完成日切片保留即时读取，避免异步消费延迟改变现有页面行为。此扩展影响 M10-FE-01、M10-QA-01，FE 应按指标类型解析 `value`。


原切片状态：**完成日口径已批准，待真机联调**。  
前置：切片完成日公式、并列和空态已由用户批准，见 [m10-pm-01-slice-decisions-20261117.md](../records/m10-pm-01-slice-decisions-20261117.md)。下文保留原切片协议供兼容追溯；当前开放的五维扩展以上方 M10-BE-03 小节为准，新增口径仍待正式冻结。

## API

当前客户端：注册的是 completion-leaderboard 新榜页，旧 group-leaderboard 独立页未注册；本契约的后端旧榜保留。

```
GET /api/v1/groups/:groupId/leaderboards
  ?metric=WEEKLY_CHECKIN|MONTHLY_CHECKIN
  &period=YYYY-Www|YYYY-MM
  &page=&pageSize=
```

成功 `data`：

| 字段 | 说明 |
| --- | --- |
| metric / metricVersion | 切片 metric；`metricVersion=1` |
| periodType / period / periodLabel | `WEEK`/`MONTH`；传入 period；中文标签 |
| items[] | `rank,userId,nickname,avatarUrl,value,secondaryValue,tied` |
| total / page / pageSize | 分页 |

## 鉴权与错误

| 场景 | 结果 |
| --- | --- |
| 非成员 / 非 ACTIVE | `403 FORBIDDEN` |
| 群组不存在 | `404 RESOURCE_NOT_FOUND` |
| 解散群 | `403 FORBIDDEN` |
| metric/period 非法 | `400 VALIDATION_FAILED` |
| 未知 metric | `400 VALIDATION_FAILED` |

## 聚合口径（切片，由 M10-BE-02 投影实现）

1. 仅统计该圈子下 `Activity.type=CHECKIN`。
2. 从 `user_activity_daily_stats` 取周期内 `required && completed` 日行。
3. 仅计入存在 `VALID` 提交且（无补卡记录或 `count_for_leaderboard=true`）的活动日。
4. **跨活动按自然日去重**后得到 `value`（完成日天数）。
5. 仅当前有效群成员上榜；按 `value` 降序，`userId` 稳定排序；同分竞争名次跳号（例如 1、1、3）；`tied=true` 表示该分值出现多人。

周界：ISO 周（周一至周日，与小程序 `toIsoWeekPeriod` 对齐，UTC 日期键）。月界：`YYYY-MM` 自然月 UTC 日键。

## 原切片扩展计划（已由 M10-BE-03 实现）

`BOOK_COUNT` / `RECORDING_COUNT` / `RECORDING_DURATION` 已接入 `UserGroupWeekly/MonthlyStat` 投影，本 API 路径保持不变。

## 受影响

- FE：`wechat-miniprogram/services/leaderboard.ts`、`pages/group-leaderboard`
- 联调：`npm run integrate:m10-slice-01`（小程序侧脚本）

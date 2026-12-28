# M5-BE-04 历史统计查询契约


所有路径以 `/api/v1` 为前缀，使用小程序 Bearer 会话，响应沿用统一 `data` 信封。查询为只读，不需要幂等键，不产生 Outbox 事件或队列任务。`year` 为 1900–2100，`month` 为 1–12；`activityId` 为可选 UUID。非法参数返回 `VALIDATION_FAILED` (400)，无权或不存在的指定活动统一返回 `RESOURCE_NOT_FOUND` (404)，无会话返回 `SESSION_INVALID` (401)。

- `GET /statistics/calendar/month?year=2026&month=11[&activityId=<uuid>]`：`days` 固定包含自然月每天，字段 `date`、`status`、`submissionCount`。`status` 为 `NO_REQUIREMENT`、`INCOMPLETE`、`COMPLETED`。`summary` 含 `requiredDays`、`completedDays`、`completionRate`（0–1，四位小数）、`submissionCount`、`maxStreak`。未来业务日标为 `NO_REQUIREMENT`。
- `GET /statistics/year?year=2026[&activityId=<uuid>]`：固定 12 个 `months`，每月同上述汇总字段；另有年度 `summary` 与 `activeMonths`（有完成日的月份数）。空年份仍返回 12 个零值月份，前端可用 `years` 判断是否展示。
- `GET /statistics/years[?activityId=<uuid>]`：`years` 倒序。成员加入业务日至活动结束、成员离开或服务端当前业务日期之间有活动的年份进入列表，即使没有提交；无活动返回空数组。
- `GET /activities/:id/progress/days/:date?page=1&pageSize=20`：仅活动发起人可看，`date` 为真实 `YYYY-MM-DD`，`pageSize` 1–50。按 `userId` 稳定排序，返回当日在活动内的成员 `userId`、`nickname`、`status`、`submissionCount` 和 `total/page/pageSize`；不返回手机号、正文、附件或精确位置。

活动筛选仅选本人曾加入且非草稿的打卡活动。全部活动汇总按自然日去重：任一活动当日应完成则该日应完成，任一应完成活动已完成则该日已完成；提交次数对所有入选活动求和，连续天数取各活动事实中的最大值。应完成日按活动时区、频率、开始/结束和成员加入/离开业务日即时计算；没有事实行也会显示过去应完成而未完成。数值来自 M5-BE-01 日事实投影，若校准告警发生，以原始记录重算后恢复一致。日详情沿用 `GET /checkins/history/days/:date`。

兼容：本卡只新增 GET 路径、状态枚举和响应 DTO，不改变已有 API、Outbox v1、队列或数据库 schema。影响 M5-FE-01、M5-FE-02、M5-FE-05 和 M5-BE-05。无新迁移、环境变量及告警；统计差异沿用 M5-BE-03 校准告警。

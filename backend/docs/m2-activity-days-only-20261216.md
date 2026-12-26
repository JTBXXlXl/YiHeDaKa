# 活动仅保留活动天数（2026-12-16）

状态：**本机实现完成（有条件）**。用户决策相对 [M2-PM-02](m2-pm-02-activity-decisions.md) 的增量：创建/更新活动不再接受客户端配置的打卡频率与起止时间，只保留并必填活动天数 `targetCheckinDays`。

## 冻结口径

- 删除写入：`rules.frequencyType` / `weekdays` / `customDates`，以及请求体 `startAt` / `endAt`。
- 必填：`targetCheckinDays`（1–366）；不可清空为 `null`。
- 范围：全部活动（个人、圈内独立任务、计划内任务、CHECKIN/SIGNIN）。
- 服务端：`startAt = now`（创建）或保留原值（更新）；`endAt` = 目标最后业务日次日本地午夜；规则固定 `DAILY`。
- 响应仍返回推导后的 `startAt`/`endAt` 与 `rules.frequencyType=DAILY`。
- 历史 WEEKLY/CUSTOM 或 `endAt=null` 已发布数据只读兼容；系统直写（如个人阅读）不走创建 DTO。
- 每日时段、日上限、内容规则等非周期字段保留。模板「从模板创建」改为必填 `targetCheckinDays`。

## 验证

见本轮会话：`activity-rule` / `activity.integration` / `plan.integration` 及相关 lint/build。不宣称 FE/真机 Accepted。

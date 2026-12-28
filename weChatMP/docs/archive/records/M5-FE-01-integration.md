# M5-FE-01 历史月视图联调与手工验收


当时状态（对应开发阶段）：**本机 HTTP 联调通过**（`npm run integrate:m5-fe-01` → 13/13，2026-11-17）。已交付月历、月度指标、活动筛选、点击日期下钻当日记录。入口：我的 → 打卡记录（默认月视图，可切回日列表）。真机视觉/周末对齐与里程碑签收仍待。

## 契约说明

- 已批准 OpenAPI：`GET /api/v1/statistics/calendar/month?year&month[&activityId]`（见后端 `docs/statistics-query-contract.md`）。
- 设计方案中的 `GET /me/history/months/:month` **未采用**；若产品仍要求旧路径，需 PM/BE 明确变更后再改前端。
- 日下钻沿用 `GET /checkins/history/days/:date`（本人 scope）。

## 当时实现与现行差异

- `services/statistics.ts`：月历查询、完成率格式化、日历网格、错误映射。
- `pages/history`：月/日切换；月历三态（已完成/未完成/无需完成）；指标条与活动筛选；选中日期加载记录列表。
- 活动筛选排除草稿；「全部活动」不传 `activityId`。

## 本机联调证据

```bash
npm run integrate:m5-fe-01
```

| 项 | 结果 |
| --- | --- |
| 本月自然日格子数 + Sun-first 周对齐网格 | PASS |
| 提交后当日 `COMPLETED`，summary 完成日/提交次数 ≥1 | PASS |
| 按 `activityId` 筛选 | PASS |
| 上月跨月天数正确 | PASS |
| `month=13` / `year=1800` → `VALIDATION_FAILED` | PASS |
| 外人指定活动 → `RESOURCE_NOT_FOUND` | PASS |
| 选中日下钻含本次提交；空日无该提交 | PASS |
| 未登录 → `SESSION_INVALID` | PASS |

辅助：`npm run check` 覆盖年月校验、网格构建、指标格式与错误映射（含 M5-FE-01 helpers）。

## 手工测试（真机，未执行）

- [ ] 打开历史默认月视图：本月 28–31 天格子齐全，周末对齐正确。
- [ ] 已完成/未完成/无需完成颜色区分清晰；指标与服务端 summary 一致。
- [ ] 切换活动后月历与指标刷新；无权活动提示「活动不存在或无权查看」。
- [ ] 点击某日加载当日记录；无记录显示空状态；有记录可进入详情。
- [ ] 上月/下月与月份选择器均可切换；跨年正确。
- [ ] 切回日列表后原有日横滑筛选仍可用。

## 签收边界

- 本卡：**本机 HTTP 联调通过**；不宣称 `M5-QA-01` 通过。
- 口径真源：后端 `m5-pm-01-statistics-metric-decisions.md`（`metric_version=1`）。

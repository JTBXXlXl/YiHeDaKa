# M5-FE-02 历史年视图联调与手工验收


当时状态（对应开发阶段）：**本机 HTTP 联调通过**（`npm run integrate:m5-fe-02` → 15/15，2026-11-17）。已交付年视图：12 月概览、年度指标（含活跃月份）、年份列表选择、年→月下钻。入口：我的 → 打卡记录 → 年视图。真机视觉与里程碑签收仍待。

## 契约

- `GET /api/v1/statistics/years[?activityId]`
- `GET /api/v1/statistics/year?year=2026[&activityId]`
- 空年份仍可能返回 12 个零值月；前端先用 `years` 判断是否有可展示年份，避免无数据却展示“成绩”。
- 口径真源：后端 `docs/statistics-query-contract.md`（M5-BE-04）。设计方案中的 `/me/history/*` **未采用**。

## 当时实现与现行差异

- `services/statistics.ts`：`pickDefaultYear`、`buildYearMonthCards`、`summarizeYearMetrics`、`yearHasSignal`。
- `pages/history`：年/月/日三档；点月份进入月视图；切换活动后重拉年份与年汇总。

## 本机联调证据

```bash
npm run integrate:m5-fe-02
```

| 项 | 结果 |
| --- | --- |
| 无活动用户 `years=[]`，不选默认年 | PASS |
| 提交后 `years` 含业务年且倒序；默认选当前年 | PASS |
| `year` 固定 12 月 + summary + activeMonths≥1 | PASS |
| 按 `activityId` 筛选 years/year | PASS |
| 年→月下钻当日 `COMPLETED` | PASS |
| 空信号年返回 12 零值月 | PASS |
| `year=1800` / 非法 `activityId` → `VALIDATION_FAILED` | PASS |
| 外人指定活动 → `RESOURCE_NOT_FOUND` | PASS |
| 未登录 → `SESSION_INVALID` | PASS |

辅助：`npm run check` 覆盖年份选择、12 月卡片与年度指标（M5-FE-02 helpers）。

## 手工测试（真机，未执行）

- [ ] `years` 为空：显示「暂无年份数据」，不展示假指标。
- [ ] 有年份：默认选最新年或当前年；12 月卡片齐全。
- [ ] 年度指标含完成天数、应完成、完成率、提交次数、活跃月份、最长连续。
- [ ] 点击某月进入月视图，且年月正确。
- [ ] 切换活动后年份列表与 12 月数据刷新。
- [ ] 列表中有年份但全零：提示“尚无完成/提交”，不误导为成绩。

## 签收边界

- 本卡：**本机 HTTP 联调通过**；不宣称 `M5-QA-01` 通过。

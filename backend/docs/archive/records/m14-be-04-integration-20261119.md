# M14-BE-04 本机联调证据（2026-11-19）


当时状态（2026-11-19）：**Integrated（本机有条件）**。不替代 `M14-QA-01` / 真机；不宣称里程碑 Accepted。

依据：`m14-be-04-readiness-20261118.md`；API `GET /groups/:id/completion-statistics`；导出 `exportType=GROUP_COMPLETION`。

## 复跑结果

| 层 | 命令 | 结果 |
| --- | --- | --- |
| DB 集成 | `npx jest test/completion-fact.integration.spec.ts --runInBand` | **6/6 PASS**（含 TASK/PLAN/GROUP 统计聚合与成员/分组筛选、越权隔离） |
| API/XLSX 对账 | `npx jest test/export.integration.spec.ts --runInBand -t "group completion"` | **1/1 PASS**（`uses the same group completion numbers in API and asynchronous XLSX`） |
| HTTP 消费面 | `cd wechat-miniprogram && npm run integrate:m14-fe-04` | **8/8 PASS**（OWNER 统计、成员 403/外人 404、TASK 缺投影 CONFLICT、GROUP_COMPLETION 导出并 **downloaded**、成员拒导出） |

本轮 API：`health/ready` 正常；导出 Worker 可完成下载。

## 覆盖场景（对照验收要点）

| 验收要点 | 证据 |
| --- | --- |
| 筛选与导出一致 | jest：API 行与 XLSX 逐格同数 |
| 权限与脱敏 | HTTP：仅 OWNER/ADMIN；列表无昵称/手机/正文；成员导出拒绝 |
| 日/任务/圈范围 | HTTP + jest：GROUP DAY；TASK 缺投影按契约 CONFLICT |
| 导出可下载 | HTTP：`group-completion-export … downloaded` |

## 范围边界

- 本卡：圈主完成统计 API 与 `GROUP_COMPLETION` 异步 Excel。
- 非本卡：大圈 366 日压测、真机签收归 `M14-QA-01`；投影缺失须先跑 BE-03 校准。

## 复现

```bash
npx jest test/completion-fact.integration.spec.ts --runInBand
npx jest test/export.integration.spec.ts --runInBand -t "group completion"
cd ../wechat-miniprogram && npm run integrate:m14-fe-04
```

# M14-BE-01 本机联调证据（2026-11-19）


当时状态（2026-11-19）：**Integrated（本机有条件）**。不替代 `M13-QA-01` / `M14-QA-01` / 真机；不宣称里程碑 Accepted。

依据：`m14-pm-01-completion-ranking-decisions-20261118.md` D1–D7；契约见 `api-contract.md`「M14-BE-01」；实现边界见 `m14-be-01-readiness-20261118.md`。

## 复跑结果

| 层 | 命令 | 结果 |
| --- | --- | --- |
| DB 集成 | `npx jest test/completion-fact.integration.spec.ts --runInBand` | **6/6 PASS**（双必做聚合、删/作废回落与恢复、圈规则次日生效、计划版本历史隔离、校准幂等；同文件含投影/筛选相邻断言） |
| HTTP 消费面 | `cd wechat-miniprogram && npm run integrate:m14-fe-01` | **8/8 PASS**（圈 `NOT_CONFIGURED`、计划单必做 INCOMPLETE→COMPLETED、OWNER 配规则当日仍未配置态、同日多次提交计次） |

本轮 API：`health/live` + `health/ready`（postgres/redis up）正常。

## 覆盖场景（对照验收要点）

| 验收要点 | 证据 |
| --- | --- |
| 单次提交不误判全圈/计划完成 | HTTP：仅完成一个必做 → 计划 `INCOMPLETE`；两必做齐 → `COMPLETED`；圈未配 → `NOT_CONFIGURED` |
| 历史条件：提交/编辑/删除/补卡/作废重算 | jest：删后回落、恢复再完成；同日多次 `validSubmissionCount`；现行：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。 |
| 重算可追溯 / 校准幂等 | jest：`rebuilds the same member-day facts idempotently` |
| 历史规则：规则次日生效、变更日仍旧集合 | jest：圈规则与计划必做集合变更日/次日隔离；现行任务全部可选，requiredInPlan 固定 false；必做集合仅按历史业务日快照解释。 |
| API 四态与规则版本 | HTTP：`activities|plans|groups/:id/completion` 形状与状态断言 |

## 范围边界

- 本卡：任务/计划/可选全圈每日完成事实、重算与校准工具、completion 读 API、圈 OWNER 规则写 API。
- 非本卡：新榜投影查询（BE-03）、圈主统计/导出筛选（BE-04）；真机对账归 `M14-QA-01`。

## 复现

```bash
# backend（Postgres 就绪）
npx jest test/completion-fact.integration.spec.ts --runInBand

# wechat-miniprogram（API :3000 就绪）
npm run integrate:m14-fe-01
```

# M5-BE-02 聚合统计联调记录（2026-11-17）


当时状态（2026-11-17）：**本机联调通过**。对照 [aggregate-statistics-contract.md](../snapshots/aggregate-statistics-contract.md) 与 [本地验收](m5-be-02-local-acceptance-20261116.md)：本卡**无新增对外 API**，联调以 PostgreSQL 投影集成、可重复重建命令、Worker 可运行，以及下游月历查询冒烟为准。
**不得**宣称 M5 里程碑 Accepted；真实压测/备份恢复与真机仍待 M5-QA。

授权说明：用户指令「联调 M5-BE-02」及「继续」。

## 环境

| 项 | 值 |
| --- | --- |
| API | `127.0.0.1:3000`，`health/ready` → postgres/redis **up** |
| Worker | 本轮补启 `start:worker:dev`（Outbox 投影消费） |
| 口径 | `metric_version=1`（[m5-pm-01](m5-pm-01-statistics-metric-decisions.md)） |

## 证据

### 聚合投影集成

```text
npx jest test/aggregate-statistics.integration.spec.ts --runInBand
→ 1 suite / 7 tests passed
```

历史验收原文：覆盖：同日去重、删除/恢复反向、默认补卡不计榜与作废回落、人为漂移重算、日校准路径、失败键安全重试、空日物化、不物化未来日。

现行对应行为：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。


### 重建命令幂等

```text
npm run statistics:aggregate:rebuild
→ Rebuilt aggregate statistics for 78 activity members. (exit 0)
npm run statistics:aggregate:rebuild
→ Rebuilt aggregate statistics for 78 activity members. (exit 0)
```

连续两次均可完成，成员数一致。

### 下游可读冒烟（非本卡 API，证明投影可被查询层消费）

| 检查 | 结果 |
| --- | --- |
| `statistics-query` integration + e2e | **2 套 / 5 项** 通过 |
| `npm run integrate:m5-fe-01`（月历） | **13/13** 通过 |

## 范围外 / 残留

- 本卡不开放投影表给客户端；HTTP 统计属 M5-BE-04/05。
- 生产容量压测、生产备份后重建、真机 UAT 未做。
- M5-QA-01 仍为不通过，不因本联调改为 Accepted。

## 结论

M5-BE-02 **本机联调通过**（投影集成 + 重建幂等 + 下游查询冒烟）。卡片可从「待联调」记为「本机已联调」。

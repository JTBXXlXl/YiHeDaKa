# M12-BE-04 本机联调证据（2026-11-19）


当时状态（2026-11-19）：**Integrated（本机有条件）**。不替代 `M12-QA-01` / 真机；不宣称里程碑 Accepted。

依据：`m12-pm-01-plan-task-decisions-20261118.md`、`m12-pm-02-group-profile-visibility-decisions-20261118.md` R3；契约见 `activity-contract.md`（M12-BE-04 增量）、`plan-contract.md`（规则版本）；自测边界见 `m12-be-04-local-acceptance-20261118.md`。

## 复跑结果

| 层 | 命令 | 结果 |
| --- | --- | --- |
| DB 集成 | `npx jest test/plan.integration.spec.ts --runInBand` | **3/3 PASS**（计划绑定/迁入迁出留痕与版本、幂等生命周期、发布后目标天数版本化且旧快照不回写、本人不同业务日进度） |
| HTTP 目标天数 | `cd wechat-miniprogram && npm run integrate:m12-fe-04` | **9/9 PASS**（创建目标、越界拒绝、发布保留进度字段、冻结规则 CONFLICT、改目标 bump 版本、清除目标、详情元数据） |
| HTTP 计划归属 | `cd wechat-miniprogram && npm run integrate:m12-fe-03` | **9/9 PASS**（独立/计划内任务、发布计划不发布任务、bind/required/unbind） |
| 迁移 | `npx prisma migrate status` | **75 migrations，schema up to date**（含 `20261118140000`/`41000`/`42000` M12-BE-04） |

本轮 API：`health/live` + `health/ready`（postgres/redis up）正常。

## 覆盖场景（对照验收要点）

| 验收要点 | 证据 |
| --- | --- |
| 目标天数 1–366 / null | jest 边界 367→`VALIDATION_FAILED`；HTTP create=7、clear→null |
| 发布后改目标 → 新 `ruleVersion` + `ruleEffectiveAt`，旧快照不回写 | jest：草稿改目标仍 v1；发布后 12→20 得 v1/v2 快照 `[12,20]`；HTTP v1→v2→v3 |
| 标题等资料变更不推进规则版本 | jest：发布后只改 title，`ruleVersion` 仍为 2 |
| 计划/任务时间无交集拒绝 | jest：`VALIDATION_FAILED` / `CONFLICT`（晚计划绑早任务） |
| 任务迁入/移出保留历史归属 | jest：`plan_task_changes` 计数=3；旧 `plan_rule_versions` 任务集不含后绑任务 |
| 本人有效打卡不同业务日进度 | jest：两日提交 → `targetCheckinCompletedDays=2`；HTTP 发布后 `done=0` |

## 范围边界

- 本卡：目标天数、活动/计划规则版本与生效时间、计划任务时间关系、迁入迁出留痕。
- 非本卡：每日完成事实与新榜（M14）；真机 UI 文案与 `M12-QA-01` 签收。

## 复现

```bash
# backend（Postgres 就绪）
npx jest test/plan.integration.spec.ts --runInBand
npx prisma migrate status

# wechat-miniprogram（API :3000 就绪）
npm run integrate:m12-fe-04
npm run integrate:m12-fe-03
```

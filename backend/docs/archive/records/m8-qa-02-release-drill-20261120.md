# M8-QA-02 发布演练（2026-11-20，有条件）


依据：`docx/EasyHe-任务卡.md` M8-QA-02；前置 [m8-qa-01-regression-20261120.md](m8-qa-01-regression-20261120.md)；运维 [m8-be-06-ops-runbook-20261120.md](m8-be-06-ops-runbook-20261120.md)；备份 [m8-be-05-backup-restore-20261120.md](m8-be-05-backup-restore-20261120.md)；门禁 [m8-pm-02-release-gate-decisions-20261120.md](m8-pm-02-release-gate-decisions-20261120.md)。

当时状态（2026-11-20）：**Self Test（有条件）— 不通过 Accepted**。
本机隔离发布演练 `M8_QA_02_RELEASE_DRILL_OK`；云上滚动、真实 COS、`M8-FE-01` 真机、正式灰度均未做。

命令：`npm run integrate:m8-qa-02` → 证据 `docs/m8-qa-02-release-drill-latest.json`  
检查点 dump：`backups/m8-qa-02/`（gitignore）

---

## 1. 责任人

| 角色 | 职责 |
| --- | --- |
| **BE（主责）** | 新环境库、迁移、种子、烟测、告警 SQL、备份/回滚恢复、再发布脚本与证据 |
| PM | Go/No-Go、灰度阈值确认（`M8-PM-02`）、正式发布签收 |
| FE | `M8-FE-01` 真机/弱网/隐私弹窗（本卡缺口，不代签） |

---

## 2. 演练范围

| 步骤 | 本机实现 | 结论 |
| --- | --- | --- |
| 新环境部署 | 隔离库 `easyhe_m8qa02_drill`（`pg_dump` 主库 → restore；非空库全量 migrate） | PASS |
| 迁移 | `prisma migrate deploy` + status 干净 | PASS |
| 种子 | `tsx prisma/seed.ts`（幂等；固定 id 冲突时可另建 openid） | PASS |
| 烟测 | compose config + API live/ready + Worker 依赖探活 | PASS |
| 告警 | Outbox / file_deletion / export / calibration 库存 SQL | PASS |
| 回滚 / 恢复 | 注入坏变更 → DROP 空库 → `pg_restore` 检查点 → 昵称与 migrate 校验 | PASS |
| 再发布 | 幂等种子 + 二次烟测 | PASS |

非目标：云 Docker 滚动、镜像回退实测、真实 COS 附件卷、全角色手工、生产 Accepted。

---

## 3. 时间线（最新一次）

见 JSON `timeline`。摘要（UTC）：

| 相位 | 状态 | 说明 |
| --- | --- | --- |
| P0_start | INFO | BE 主责；drillDb |
| P1_preflight_* | PASS | 主库 migrate + PG/Redis 容器 |
| P2_new_env_provision | PASS | `DUMP_RESTORE` |
| P3_migrate | PASS | deploy + status |
| P4_seed | PASS | `easyhe_development_user` |
| P5_smoke | PASS | 四项烟测 |
| P6_alerts | PASS | 主库/演练库库存 |
| P7_backup | PASS | checkpoint dump |
| P8_inject_bad_change | PASS | nick→`M8QA02_BROKEN_RELEASE` |
| P9_rollback_restore | PASS | 昵称恢复；migrate 干净 |
| P10_republish | PASS | re-seed + smoke2 |

---

## 4. 问题与已知条件

| 级 | 记录 |
| --- | --- |
| INFO | 空库全量 `migrate deploy` 有历史依赖断点 → 新环境用快照基线（对齐 M8-BE-05） |
| INFO | 默认不用 TEMPLATE（会 `pg_terminate` 主库会话、打断现网 API）；可选 `EASYHE_M8QA02_TEMPLATE=1` |
| GAP | 云上滚动 / COS / `M8-FE-01` / QA-01 角色手工与缺陷库签字 / PM-02 阈值确认 |

演练中曾观测：TEMPLATE 模式会打挂 API 连接 → 已改为默认 dump/restore；`seed.ts` 对「固定 id 已被其它 openid 占用」做幂等处理。

---

## 5. 与下游关系

- **M8-REL-01**：依赖本卡 + `M8-PM-02`。本卡有条件 Self Test **不**等于可正式灰度；仍须 FE-01、阈值确认与 PM 放行。  
- 复跑：`npm run integrate:m8-qa-02`

**禁止**用本机 `RELEASE_DRILL_OK` 宣称生产已发布或里程碑 Accepted。

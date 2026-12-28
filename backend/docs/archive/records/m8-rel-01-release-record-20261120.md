# M8-REL-01 发布记录（2026-11-20，有条件）


依据：`docx/EasyHe-任务卡.md` M8-REL-01；门禁 [m8-pm-02-release-gate-decisions-20261120.md](m8-pm-02-release-gate-decisions-20261120.md)；演练 [m8-qa-02-release-drill-20261120.md](m8-qa-02-release-drill-20261120.md)；运维 [m8-be-06-ops-runbook-20261120.md](m8-be-06-ops-runbook-20261120.md)。

当时状态（2026-11-20）：**Self Test（有条件）— 正式发布 NO_GO**。
G0 本机干跑 `M8_REL_01_G0_DRYRUN_OK`；**不得**宣称已灰度扩量或里程碑 Accepted。

命令：`npm run integrate:m8-rel-01` → 证据 `docs/m8-rel-01-g0-dryrun-latest.json`

---

## 1. 为何领本卡

| 候选 | 结论 |
| --- | --- |
| M8-FE-01 | 已 Developing；不重领 |
| M7-FE-03 | FE；本仓默认不越权 |
| **M8-REL-01** | **本轮领取**：M8-QA-02 / PM-02 已有条件；下一张 M8 未领卡 |

---

## 2. 责任人

| 角色 | 本轮 |
| --- | --- |
| PM（主责） | Go/No-Go、阈值确认、正式放行（**未签**） |
| BE | G0 干跑自动化、观测证据、发布记录起草 |
| FE | `M8-FE-01` 真机矩阵（缺口） |

---

## 3. 决策摘要

| 项 | 结论 |
| --- | --- |
| G0 干跑（本机 migrate + ops smoke + QA-02 证据） | **PASS** |
| 进入 G1（≈1% / 友好用户） | **NO_GO** |
| 正式全量发布 | **NO_GO** |

NO_GO 原因：`fe01_device`、`pm02_thresholds`、`qa01_roles`、`cloud_rollout` 仍为 BLOCKED（见 JSON `checklist`）。

---

## 4. 灰度阶段执行情况

| 阶段 | 计划（PM-02） | 本轮 |
| --- | --- | --- |
| G0 内测 | ≤5 人 / 24h | **本机干跑等价**；无微信体验版实名单 |
| G1～G3 | 扩量 | **未开始** |

观察窗指标（提交成功率、崩溃率、客服工单）在无真机/无灰度流量下 **不可采集** → 记缺口，不造假绿。

---

## 5. 发布前检查表（对照 PM-02 §7.1）

| 项 | 状态 |
| --- | --- |
| compose / ops 烟测 | PASS（`integrate:m8-be-06`） |
| migrate status | PASS |
| QA-02 演练证据 | PASS（最新 JSON ok） |
| 密钥不入库 | 本机惯例；生产注入未实跑 |
| 备份可恢复 | PASS（QA-02 / BE-05 口径） |
| 告警通道 | 有条件（SQL 库存）；云监控未接 |
| 客服口径 | 文档已有；未做发布培训签收 |
| M8-FE-01 真机 | **BLOCKED** |
| PM-02 阈值书面确认 | **BLOCKED** |

---

## 6. 回滚判定（本轮）

未触发生产回滚。预置动作仍按 PM-02 §四：小程序回退 / 镜像回退 / DB 快照恢复（禁有数据 down.sql）。  
干跑若失败：修 ops/migrate 后重跑 `integrate:m8-rel-01`，**不得**跳级进 G1。

---

## 7. 问题与风险

1. `M8-FE-01` Developing：真机/弱网/分包未签收 → 最高停留 G0 文档级。  
2. 灰度阈值仍为建议值 → 无 PM 确认不得用阈值做正式暂停/回滚裁决。  
3. 无云滚动、无真实 COS、无微信灰度名单载体入库（名单不进仓库）。  
4. M1–M7 / M8-QA-01 累加与角色手工仍未 Accepted。

---

## 8. 下一步（解除 NO_GO）

1. 完成并签收 `M8-FE-01` 真机矩阵（至少 G0 实机冒烟）。  
2. 用户/PM 确认 `M8-PM-02` §二建议阈值（或修订表）。  
3. 云环境滚动 + 告警通道可达。  
4. 再跑 `integrate:m8-rel-01`，由 **PM** 书面改 `enterG1`；AI **不代签**。

**禁止**将本记录解释为「已上线」或「M8 Accepted」。

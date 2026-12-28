# M4-QA-01 里程碑汇合与 M1–M4 累加回归（2026-11-16）


历史验收原文：状态：**不通过（不可全量签收）**。本轮补齐本机 HTTP 核心链路联调脚本、加固多处测试清理（live Worker 写统计投影导致 FK），并核对真机缺口。按任务计划「必跑核心 E2E、数据与附件无孤儿、P0/P1=0」门禁，**真机编辑/删恢作废、补卡 UI、WSS 与无 live Worker 干扰的全量套件签字环境**仍不足，不得宣称 M4 里程碑通过。说明：`M4-PM-01`/`M4-PM-02` 产品冻结已于 2026-11-17 由 PM 正式有条件签收，**仍不**改变本 QA 卡「不通过」。

现行对应行为：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。


授权说明：用户指令「领取 M4-QA-01」及后续「继续」。本文件为回归证据与签收建议，非正式“已签收”。

## 1. 环境

| 项 | 值 |
| --- | --- |
| API / Worker | 本机已启动（含 exports / outbox / 统计投影） |
| Postgres / Redis | ready |
| 迁移 | **32/32** up to date |
| 历史条件：产品冻结 | [m4-pm-01](m4-pm-01-checkin-lifecycle-decisions.md) / [m4-pm-02](m4-pm-02-signin-makeup-decisions.md) **有条件冻结 · PM 正式签收（2026-11-17）**；现行：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |

## 2. M4 卡盘点

| 卡 | 代码 | 本机证据 | 真机/正式签收 |
| --- | --- | --- | --- |
| M4-PM-01/02 | 决策 md 已落盘 | 规则可对账 | **有条件签收（PM，2026-11-17）**；真机 UAT 仍缺 |
| M4-BE-01～08 | 已实现 + local-acceptance | 集成/E2E 在套件中；本轮 HTTP 联调覆盖主路径 | 文档仍「待联调」 |
| M4-FE-01～05 | 已交付页面/helpers | `npm run check` 含相关单测；文档「待联调」 | 见 device 备忘：打卡含图/历史/签到主路径部分通过；缺编辑删恢作废、补卡、WSS |

## 3. 本轮执行证据

### 本机 HTTP 核心链路

```bash
npm run integrate:m4-qa-01
```

结果：**23/26 PASS（3 SOFT）**

| 块 | 结果 |
| --- | --- |
| 打卡创建 / 幂等 / 编辑 / 删除 / 恢复 | PASS |
| 历史 days / day / detail / versions / 外人 404 | PASS |
| 历史条件：签到场次 / 一键签到 / 重复防护 / HTTP 进度与成员 | PASS（`signed=1 expected=2 rate=50`）；现行：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |
| 历史条件：补卡规则 / 申请 / 审批 / 补交（保留 targetDate + actualSubmittedAt）/ 外人拒绝 | PASS；现行：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。 |
| WSS 订阅 | SOFT（HTTP 轮询兜底已覆盖） |
| 真机生命周期 UI / M4-PM 正式冻结 | SOFT |

脚本：`backend/scripts/m4-qa-01-integration.cjs`；`package.json` → `integrate:m4-qa-01`。

### 自动化

- 前端 `npm run check`：**89/89**。
历史验收原文：- M4 聚焦单测（lifecycle / checkin / makeup / history / signin*）：隔离运行通过；清理已补月/年/全局统计。

现行对应行为：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。

- 全量 `npm test -- --runInBand --forceExit`：在 **live Worker 并行** 时出现过
  - `activity`/`invite` afterAll FK（已修清理）；
  - `outbox.integration` 死信 `retryCount` 期望 2 实得 5（**live Worker 与测试 Worker 抢同一队列**）。
- 上述 outbox / activity / invite **隔离复跑：3/3 套、15/15 项通过**。
- 结论：全量套件签字应在**停掉本机 `start:worker:dev`** 或隔离队列前缀下执行；当前并行环境不得记为“产品逻辑失败”。

### 本轮工程修复（计入回归）

1. 多套集成测试 `afterAll` 删除 `user_activity_*_stats` / `user_global_stats`（checkin / lifecycle / makeup / history / summary / statistics-query / activity / invite / template 及相关 api e2e）。
2. 新增 M4 核心 HTTP 联调脚本（场次字段 `startsAt`/`endsAt`，进度字段 `signed`/`expected`）。

## 4. 验收矩阵（任务计划 §12 / M4-QA 要点）

| 类型 | 本轮 |
| --- | --- |
| 打卡组合 / 幂等 / 版本 / 删恢 | 本机 HTTP + 集成通过；真机编辑删恢作废 **未**全量 |
| 历史 | 本机 HTTP 通过 |
| 历史条件：一键签到 / 进度 | 本机 HTTP 通过；扫码真机 / WSS **SOFT**；现行：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |
| 历史条件：补卡 | 本机 HTTP 通过；真机审批 UI **未**做；现行：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。 |
| 附件无孤儿 | 集成有绑定/生命周期用例；未做独立孤儿扫描报告 |
| 数据一致性 | 生命周期反向日计数有集成；与 M5 投影对账不在本卡扩签 |

真机索引：[device-uat-checklist-20261116.md](device-uat-checklist-20261116.md)、[m2-m5-device-partial-notes-20261116.md](m2-m5-device-partial-notes-20261116.md) — 明确 **M4-QA-01 不签收**。

## 5. 缺陷定级

| 级别 | 项 | 状态 |
| --- | --- | --- |
| P2 | 多测试清理未含统计投影，live Worker 下 afterAll FK | **已修** |
| P2/环境 | 全量套件与 live Outbox Worker 争抢导致 retryCount 漂移 | **未改产品码**；隔离可过；签字前停 Worker 或隔离前缀 |
| — | 本轮 HTTP 范围内无新增未关闭 P0 | — |

未执行真机/WSS **阻断全量签收**，不自动记为未关闭 P0。M4-PM 产品冻结缺口已关闭，不解除本 QA 不通过。

## 6. 签收建议

**结论：不通过。**

不得声称：

- M4-QA-01 全量通过；
历史实现说明：- 真机 WSS / 扫码 / 编辑删恢作废 / 补卡 UI 已验收。

现行对应行为：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。


已关闭（另文）：

- `M4-PM-01` / `M4-PM-02` 产品规则有条件冻结，PM 正式签收见对应决策 md（2026-11-17）。

对下游：

- **M5-PM-01** 已有条件冻结口径；**M5-QA-01** 仍为不通过（见既有报告）。
- M4 本机 HTTP 证据可作为后续重测基线；解除全量签收前须：停 Worker 重跑全量套件、按 PM 冻结口径补真机缺口清单并重测 UAT。

## 7. 签字栏

| 角色 | 结论 | 日期 |
| --- | --- | --- |
| QA 汇合 | **不通过** | 2026-11-16 |
| BE / FE | 本机自动化与 HTTP 联调已记录 | 2026-11-16 |
| PM | **产品冻结有条件签收**（M4-PM-01/02）；**不**签收本 QA 里程碑通过 | 2026-11-17 |

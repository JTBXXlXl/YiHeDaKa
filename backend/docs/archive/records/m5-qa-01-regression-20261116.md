# M5-QA-01 里程碑汇合与 M1–M5 累加回归（2026-11-16）


当时状态（2026-11-16）：**不通过（不可全量签收）**。本轮已执行本机自动化与既有联调脚本；发现并修复 2 处影响回归稳定性的问题。按任务计划门禁，P0/P1 清零 + 原始记录与报表对账 + 真机证据仍不足，**不得宣称 M5 里程碑通过**，也不得据此放开 `M6-PM-01` 正式开工。说明：`M5-PM-01` 口径已于 2026-11-17 由 PM 正式有条件签收，**仍不**改变本 QA 卡「不通过」。

授权说明：用户指令「领取 M5-QA-01 任务」。本文件为 QA 回归证据与签收建议，非正式“已签收”。

## 1. 环境与构建

| 项 | 值 |
| --- | --- |
| 日期 | 2026-11-16 |
| API | 本机 `start:dev` / `start:api`（127.0.0.1:3000） |
| Worker | `start:worker:dev`（含 exports / outbox / 统计校准） |
| Postgres / Redis | `health/ready`：up |
| 迁移 | `prisma migrate status` → **32/32** 已部署 |
| 口径 | [m5-pm-01](m5-pm-01-statistics-metric-decisions.md) **`metric_version=1` · PM 正式有条件签收（2026-11-17）**；`M4-QA-01` 里程碑仍不通过 |

## 2. M5 任务卡盘点

| 卡 | 代码交付 | 本机联调/自动化 | 真机/正式签收 |
| --- | --- | --- | --- |
| M5-PM-01 | 决策 md 已落盘 | 口径可对账 | **有条件签收（PM，2026-11-17）** |
| M5-BE-01～04 | 已实现 + local-acceptance | 单测/集成在全量套件中 | 待联调 / 无里程碑签收 |
| M5-BE-05 | 已实现 | `integrate:m5-be-05` **19/19** | FE 页面联调未全做 |
| M5-BE-06 | 已实现 | 导出集成单测 + FE-04 HTTP | 真实 COS / 24h 过期 / 压测未做 |
| M5-FE-01 | 已交付 | `integrate:m5-fe-01` **13/13**（2026-11-17） | 真机月历目视未做 |
| M5-FE-02/05/03 | 已交付页面与单测 | 文档仍「待联调」 | 真机部分查询见 device 备忘，非全量 |
| M5-FE-04 | 已交付 | `integrate:m5-fe-04` **23/26**（3 SOFT） | 真机 openDocument 未做 |

前置门禁：`M4-QA-01` 仓库内**无**正式签收；真机备忘明确「M4-QA-01 / M5-QA-01 不签收」。

## 3. 本轮实际执行证据

### 后端

- `npm test -- --runInBand`：**54 套 / 196 项通过**（复跑）。首轮曾出现 `checkin.integration` 并发用例失败 + `user_activity_monthly_stats` FK 清理失败（与**运行中 Worker 消费 Outbox 写聚合投影**叠加有关）；已加固测试 `afterAll` 清理月/年/全局统计后复跑通过。
- `npm run integrate:m5-be-05`：**19/19**。
- `npm run db:migrate:status`：32 migrations up to date。
- `npm run lint`：`prisma generate` 因本机 API 占用 Prisma Windows 引擎 DLL 报 **EPERM**（环境阻塞，非断言失败）。
历史实现说明：- `npm run format:check`：既有 3 文件风格告警（`signin-qr.service.ts`、`export.worker.ts`、`activity.api.e2e.spec.ts`），非本卡新增。

现行对应行为：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。


### 前端

- `npm run check`：**89/89** 通过（含 M5-FE-01～05 helpers）。
- `npm run integrate:m2-fe-02-to-06`：**5/5 scripts**（含 SOFT：URL Link、真机相册）。
- `npm run integrate:m5-fe-04`：**23/26**，SOFT：取消与 Worker 竞态、取消后下载门控跳过、24h EXPIRED。

### 本轮修复（计入回归，非新功能）

1. **P1（Worker 可用性）**：`DomainEventProcessor.onFailed` 在 Outbox 行已被测试清理删除时抛 `P2025`，**整进程崩溃**，导致导出任务长时间 `PENDING`。改为 `updateMany`，缺行只记日志不炸进程。
2. **P2（测试隔离）**：`checkin.integration.spec.ts` 清理补齐 `user_activity_monthly/yearly_stats` 与 `user_global_stats`，避免与 live Worker 投影冲突。
3. **联调脚本**：`m5-fe-04-integration.cjs` 将“取消输给快速 SUCCEEDED”记为 SOFT，避免误报硬失败。

## 4. 验收矩阵对照（任务计划 §12）

| 类型 | 本轮结论 |
| --- | --- |
| 主流程 E2E | 本机脚本覆盖登录→群组/活动→打卡→汇总/导出片段；**未**形成单一端到端报告包 |
| 角色权限 | 汇总/导出越权有自动化；客服/审核员不适用 M5 |
| 异常分支 | 部分（幂等、限频、敏感字段、弱网映射单测）；真机弱网未做 |
| 历史条件：数据对账 | **不足**：删除/恢复/补卡反向统计 vs 原始记录的系统对账未作为本轮签字证据；现行：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。 |
| 幂等与并发 | 打卡并发单测通过（偶发受 live Worker 干扰，已加固清理） |
| 安全隐私 | 脱敏确认、相对下载 URL、越权 404 有证据；真实 COS 签名未做 |
| 真机能力 | 见 [m2-m5-device-partial-notes-20261116.md](m2-m5-device-partial-notes-20261116.md)：查询主路径部分通过，**反向统计/校准/大导出/过期下载仍缺** |
| 兼容可用性 | 未系统执行 |

## 5. 缺陷与定级

| 级别 | 项 | 状态 |
| --- | --- | --- |
| P1 | Outbox `onFailed` 缺行导致 Worker 进程退出 | **已修**（本轮） |
| P2 | checkin 集成清理未含聚合统计表 | **已修** |
| P2 | format:check 既有 3 文件 | 未修（非阻断本轮结论） |
| — | 本轮自动化范围内**未发现未关闭的新增 P0** | — |

说明：未执行场景（真机反向对账、真实 COS、24h 过期、生产压测）**不计为已验证通过**，也不自动计为未关闭 P0，但**阻断全量签收**。

## 6. 签收建议

**结论：不通过。**

不得声称：

- M5-QA-01 全量通过；
- `M4-QA-01` 里程碑已通过；
- 真实腾讯云 COS / 生产规模导出已验收。

已关闭（另文）：

- `M5-PM-01` 口径有条件冻结，PM 正式签收见 [m5-pm-01-statistics-metric-decisions.md](m5-pm-01-statistics-metric-decisions.md)（2026-11-17）。

允许的下游状态（需产品另行拍板）：

- 仅可继续「本机/待联调」类准备工作（例如契约草案），**不可**把 `M6-PM-01` 标为 Ready；
历史验收原文：- 建议下一动作：补跑 M5-FE-02/03/05 HTTP 联调 → 补删除/恢复/补卡反向对账用例 → 再开一轮 M5-QA-01 重测。

现行对应行为：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。


## 7. 签字栏

| 角色 | 签字 | 日期 |
| --- | --- | --- |
| PM | **口径有条件签收**（M5-PM-01）；**不**签收本 QA 里程碑通过 | 2026-11-17 |
| BE | 本机自动化证据已记录 | 2026-11-16 |
| FE | 本机 check + 部分 integrate 已记录（含 M5-FE-01/04） | 2026-11-17 |
| QA 汇合 | **不通过** | 2026-11-16 |

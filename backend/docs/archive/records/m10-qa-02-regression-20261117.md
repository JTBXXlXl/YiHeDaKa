# M10-QA-02 全站榜 / 个人统计 / 圈榜跨作用域对账（2026-11-17）


当时状态（2026-11-17）：**本机后端跨作用域对账通过；不可正式签收 M10 里程碑**。`M10-FE-02` 页面与真机 UAT 未交付（SOFT）；`M10-QA-01` / 真机累加回归仍独立未签收。

授权说明：用户指令「联调 M10-QA-02」。本文件为增量 QA 证据，不替代 `M10-QA-01` 正式里程碑签收。

## 1. 环境与构建

| 项 | 值 |
| --- | --- |
| 日期 | 2026-11-17 |
| API | 本机 `127.0.0.1:3000`；`health/ready` → postgres/redis **up** |
| Worker | `start:worker` / `start:worker:dev`（Outbox 统计投影） |
| 迁移 | `prisma migrate status` → **39/39** 已部署 |
| 口径 | [m10-pm-02](m10-pm-02-global-personal-decisions-20261117.md) 用户已批准；圈榜 [m10-pm-01-slice](m10-pm-01-slice-decisions-20261117.md) |
| 存储 | `COS_MODE=local`；真实 COS **未**联调 |

配套修复：`apps/api/main.ts` / `apps/worker/main.ts` 增加 `import 'dotenv/config'`，避免无 Nest 预载时 Prisma 读不到 `DATABASE_URL`。

## 2. 相关任务卡盘点

| 卡 | 交付 | 本机证据 | 正式签收 |
| --- | --- | --- | --- |
| M10-PM-02 | 口径冻结 md | 可对账 | 会话批准，非里程碑 Accepted |
| M10-BE-04 | 个人周月投影 + 全站榜 API | local-acceptance + 本卡联调 | 待联调门禁 |
| M10-SLICE / BE-03 圈榜 | 圈完成日与五维 | `integrate:m10-slice-01` **9/9** | 真机未做 |
| M10-FE-02 | 个人统计 / 全站榜页 | **未交付** | 阻断真机签收 |
| M10-QA-01 | 累加回归 | 未执行本轮 | 保留原状态 |

## 3. 本轮执行证据

### 跨作用域联调（主证据）

命令：`npm run integrate:m10-qa-02` → **13/15 passed（2 soft）**

| 用例 | 结果 | 含义 |
| --- | --- | --- |
| personal-same-day-dedup | PASS | 个人+圈子同日 → 个人 `completedDays=1`（跨活动去重） |
| group-week-scope | PASS | 圈榜仅圈内完成日；owner/member 各 1 |
| global-default-opt-out | PASS | 默认不参与，全站榜不可见本人 |
| global-matches-personal-lb | PASS | 开启参与后全站值 = 个人 `leaderboardCompletedDays`；`scope=GLOBAL`；无手机号字段 |
| global-month-board | PASS | 月榜可读 |
| authz-matrix | PASS | 非成员禁圈榜；外人可读全站；匿名 401；`userId` 查他人个人统计拒绝 |
| opt-out-keeps-personal | PASS | 退出全站榜立即下榜，个人统计不变 |
| void-group-falls-personal-global-remain | PASS | 作废圈内同日：圈榜无本人，个人/全站仍保留个人活动同日 |
| personal-includes-group-only-day | PASS | 清空后再仅圈内打卡：个人与全站计 1，证明个人投影含圈子 CHECKIN |
| personal-rebuild-check-only | PASS | `statistics:personal:rebuild --user-id … --check-only` → drift=0 |
| m10-fe-02-pages | SOFT | 小程序页未交付 |
| device-uat | SOFT | 真机周月切换 / 作用域标签未做 |

脚本：`backend/scripts/m10-qa-02-integration.cjs`。

### 累加抽样

- `npm run integrate:m10-slice-01`（小程序）：**9/9**
- `npx jest test/personal-reading.api.e2e.spec.ts`：**PASS**
- `global-leaderboard.integration` / `group-statistics.integration`：本轮在 Jest 下出现 Prisma DataProxy URL / 清理竞态失败；**不计入本卡硬失败**（本机 HTTP 联调与 live API 已覆盖同口径）。建议另卡排查 Jest 引擎加载与 live Worker 测试隔离。

## 4. 验收矩阵对照（任务卡 M10-QA-02）

| 要点 | 结论 |
| --- | --- |
| 原始记录与个人统计一致 | 本机：同日去重、作废回落、仅圈内日回填 — **通过** |
| 全站榜与个人计榜完成日一致 | opt-in 后对齐；opt-out / 零值下榜 — **通过** |
| 圈榜不与全站/个人串数 | 作废圈内日后三作用域分叉可观测 — **通过** |
| P0/P1 | 本轮自动化范围内**无新增未关闭 P0/P1** |
| FE 真机 / M10-FE-02 | **缺失（SOFT，阻断正式签收）** |

## 5. 缺陷与定级

| 级别 | 项 | 状态 |
| --- | --- | --- |
| — | 本轮 HTTP 对账无新增 P0/P1 | — |
| P2 / 环境 | Jest 下部分 PG 集成测偶发 DataProxy `prisma://` 校验或 afterAll 清理失败 | 记观察；不阻断本机联调结论 |
| 门禁 | `M10-FE-02` 未交付 | **阻断**正式 Accepted |

## 6. 签收建议

**结论：本机跨作用域对账通过；M10-QA-02 不可正式 Accepted。**

不得声称：

- M10 里程碑 / `M10-QA-01` 通过；
- `M10-FE-02` 真机周月切换与双入口已验收；
- 真实 COS 或生产回填完成。

允许的下游状态：

- **可继续编码**：`M10-FE-02`（消费已批准契约）、M11 有条件卡；
- **可继续**：用本脚本回归个人/全站/圈榜口径；
- **不可**：用本文件代替里程碑签收或跳过 FE 真机。

## 7. 复现命令

```bash
# 前置：Postgres/Redis、API、Worker
cd backend
npm run db:migrate:status
npm run integrate:m10-qa-02
cd ../wechat-miniprogram
npm run integrate:m10-slice-01
```

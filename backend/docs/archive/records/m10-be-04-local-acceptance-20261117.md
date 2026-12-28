# M10-BE-04 本机验收


当时状态（2026-11-17）：**后端实现完成；本机 HTTP + Worker 联调通过**（`npm run integrate:m10-be-04` → 16/16，见 [m10-be-04-integration-20261117.md](m10-be-04-integration-20261117.md)）。仍缺 `M10-FE-02` 真机与 `M10-QA-01` 累加签收。用户已批准 `M10-PM-02` 口径，决策记录见 [m10-pm-02-global-personal-decisions-20261117.md](m10-pm-02-global-personal-decisions-20261117.md)。

## 交付

- 第 37 条迁移建立个人周／月阅读投影，第 38 条迁移建立全站榜显式参与设置，默认不参与；回滚脚本拒绝删除有数据的表。
- 个人与圈内 `CHECKIN` 的有效完成日跨活动按自然日去重；个人统计包含全部有效补卡，计榜完成日仅包含显式 `countForLeaderboard` 补卡。书数与 AUDIO 数量、时长采用当前有效版本。
- Outbox 消费事务中重算个人投影，沿用既有事件、去重、重试和死信机制；`statistics:personal:rebuild` 支持全量、指定用户和 `--check-only` 漂移校验。
- 个人统计只允许本人读取。全站榜仅列主动开启参与且有正数指标的 ACTIVE 用户，只公开昵称、头像和聚合值；同分名次跳号。参与设置写入与审计同事务，重复设置不产生重复审计。
- API、错误、分页、状态和部署说明见 [personal-reading-contract.md](../snapshots/personal-reading-contract.md)。

## 验证

- `npm run db:migrate:deploy`：本机部署至 38 条迁移。
- `npm run verify:m10-be-04:migrations`：隔离空库迁移、两张投影表与参与表约束、带数据拒绝回滚及清空重建通过。
历史验收原文：- PostgreSQL 定向测试：个人日去重、补卡计榜、全站榜 opt-in/opt-out、并发幂等审计、跨页同分名次和大整数时长通过。

现行对应行为：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。

- API E2E：匿名拒绝、任意 userId 拒绝、非法指标／周期／分页／布尔值拒绝通过。
- 本地回填后 `statistics:personal:rebuild --check-only`：142 个用户，0 漂移；不代表生产回填完成。
- `npm test -- --silent`：67 套中 66 套通过，232 项中 231 项通过。`storage.gateway.spec.ts` 的 60 秒签名测试在全量运行时因实际 `Expires=59` 失败；单独复测该文件 9 项全通过，属于秒级取整的既有时间边界波动，未修改本卡外 COS 代码。
- `npm --ignore-scripts run lint`、`npx tsc -p tsconfig.build.json`、`npx prisma validate` 与本卡 TypeScript 文件 Prettier 检查通过。全仓 `format:check` 仍有 5 个本卡外文件不符合格式。
- `npm run integrate:m10-be-04`：16/16 通过（跨活动去重、Worker 投影、全站 opt-in/out、鉴权、作废回落）。

## 剩余门禁

- `M10-QA-02` 本机跨作用域对账已于 2026-11-17 执行（`npm run integrate:m10-qa-02` → 13/15，2 soft）；见 [m10-qa-02-regression-20261117.md](m10-qa-02-regression-20261117.md)。**仍缺** `M10-FE-02` 真机与 `M10-QA-01` 累加签收；不得宣称 M10 里程碑通过。
- 既有 M5 `user_global_stats.total_completed_days` 是跨活动求和；M10 投影跨活动自然日去重。两者保留各自口径，前端应使用 M10 新接口展示个人与全站榜。

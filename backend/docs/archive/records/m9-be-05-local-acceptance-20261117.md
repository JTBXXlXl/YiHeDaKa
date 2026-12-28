# M9-BE-05 本机验收


当时状态（2026-11-17）：后端本机实现；**M9-FE-04 本机 HTTP 联调通过**（`npm run integrate:m9-fe-04` → 9/9，见小程序 `docs/M9-FE-04-integration.md`）。仍待真机与 `M9-QA-02` 正式增量回归。产品规则已由用户批准，见 [m9-pm-03-public-book-decisions-20261117.md](m9-pm-03-public-book-decisions-20261117.md)。

交付：公共书目录、用户书申请/撤回、后台审核与系统书创建、三类来源及可见/审核状态、对象级引用限制、独立迁移和审计。详见 [m9-be-05-public-book-contract.md](../retired/m9-be-05-public-book-contract.md)。

本地 PostgreSQL 测试覆盖审核前隐藏、审核后发现、撤回后禁止他人新打卡、历史绑定保留、越权拒绝、系统书幂等；API E2E 覆盖小程序发布流程与后台真实 token 鉴权。迁移验证覆盖隔离空库的全量部署、本卡逆序回滚与重建。

验证：`npm run verify:m9-be-05:migrations` 通过；`npm run db:migrate:status` 显示 44 条迁移已部署；`npm run build`、`npm --ignore-scripts run lint`、`npx prisma validate` 通过；`npm test -- --silent` 共 70 套、238 项通过。本卡文件 Prettier 格式通过。全仓 `npm run format:check` 仍有 9 个本卡外文件不符合格式，未改动它们。全量测试初次失败的 M10 榜单用例使用共享数据库的固定 2026-11 周期，碰到既存参与者；将其测试数据改为专用 2040-01 周期后单项与全量回归通过。

真实前端、真机、生产数据库与 M9-QA-02 尚未执行，不宣称 M9 里程碑通过。

# M5-BE-04 本地验收记录


当时状态（2026-11-16）：待联调。已按用户确认的默认统计口径实现本人月历/月度汇总、年度 12 月概览、存在年份列表，以及仅发起人可见的活动当日成员进度。真实 PostgreSQL 集成测试覆盖无要求日、无事实行的未完成日、已完成日、跨月概览、年份与越权 404；API 协议测试覆盖未登录、非法参数和路由鉴权传参。

验证：`npm test -- --runInBand` 49 套、170 项通过（新增 API 测试前的全量回归）；`npm test -- --runInBand test/statistics-query.api.e2e.spec.ts test/statistics-query.integration.spec.ts` 2 套、5 项通过；`npm run lint`、`npm run format:check`、`npm run build` 通过；`npm run db:migrate:status` 显示 28 个迁移均已部署。本卡无 schema 或迁移变化，无外部云调用；不适用 COS/微信真实云联调、压测和恢复演练。

前端 M5-FE-01/02/05 尚待联调；M4-QA-01 与 M5-PM-01 正式签收文档仍未在代码库中，统计公式采用会话中用户确认的默认口径。未发现本卡新增 P0/P1。

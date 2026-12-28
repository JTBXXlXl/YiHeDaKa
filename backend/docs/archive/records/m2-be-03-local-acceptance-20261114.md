# M2-BE-03 本地验收记录（2026-11-14）


当时状态（2026-11-14）：待联调。M2-PM-02 活动规则由临时产品经理权限冻结，见 `m2-pm-02-activity-decisions.md`；前端 M2-FE-03 尚未联调，M1-QA-01 全量门禁尚未签收。依据任务卡、首期设计方案及显式规则决策实施。

交付：个人与群组活动草稿、规则快照、创建者成员、创建幂等、详情/列表、编辑/发布/结束/归档状态机；群解散事务内结束已发布活动。活动业务写入、普通审计和 Outbox 处于同一 PostgreSQL 事务；群组与活动模块通过公共活动生命周期服务交互。无新增环境变量、队列或外部云依赖。

契约：新增 `/api/v1/activities` 路由和六类 `Activity.*.v1` Outbox 事件；只新增兼容接口与事件，不改变既有群组消费者。前端 M2-FE-03 应使用 `status`、`capabilities` 和服务器返回的规则快照，创建重试复用 `Idempotency-Key`。Worker 当前注册事件版本的幂等空处理器；通知、统计等后续卡按稳定 v1 契约接入。

验证证据：

- `npm test`：18 套件、64 用例通过，含 PostgreSQL 活动事务、状态、对象权限、API E2E 和既有 Outbox 回归。
- 增补后 `npm test -- --runTestsByPath test/activity.integration.spec.ts`：5 用例通过，含 5 路同键并发创建、群解散/Outbox 故障回滚。
- `npx eslint "{apps,src,test}/**/*.ts"`、`npm run format:check`、`npx tsc -p tsconfig.build.json`、`npx prisma validate`、`npm run db:migrate:status`、`docker compose config --quiet`、`git diff --check`：通过。
- 独立空库 `easyhe_m2_be_03_verify`：7 个迁移成功；本卡 down 脚本执行成功；重部署本卡迁移成功且状态为最新；验证后已删除该隔离库。
- `npm run lint`：其 `prelint` 的 `prisma generate` 在 Windows 运行中的 Node 进程占用 Prisma DLL 时失败（EPERM）；上述直接 ESLint 检查通过。先前本卡 `npm run build` 通过，最终增补测试后直接 `tsc` 通过。

未完成外部验收：M2-FE-03 真实前端联调、M1-QA-01 门禁签收。该卡不使用 COS/微信新凭证，也没有新增队列；无需声称真实云联调或生产压测已完成。群解散同步结束活动的事务时间与该群已发布活动数线性增长，生产大群压测应纳入后续性能门禁。

# M4-BE-08 本地验收记录（2026-11-16）

状态：待联调。月额度按“目标业务日期所在月”；产品口径已由 [m4-pm-02-signin-makeup-decisions.md](m4-pm-02-signin-makeup-decisions.md) 有条件冻结。前端真机联调与真实云 COS 仍待完成。

交付：补卡规则、申请、审批/驳回、补交 API；独立迁移与受保护回滚；目标日/月额度、活动额度、对象权限、服务端时区和窗口、申请/补交幂等、原打卡事务复用、Outbox 事件与文档。实际提交时间单独存储，原 `submitted_at` 不被改写。

验证：

- `npx prisma validate`、主库 `npx prisma migrate deploy`：通过。
- 隔离空库部署全部 25 个迁移、本卡 down、重部署、`prisma migrate status`：通过。
- `npx jest test/makeup.integration.spec.ts test/makeup-date.policy.spec.ts --runInBand`：4/4 通过，含并发申请、审批权限、额度、重复提交、时区/DST。
- `npx jest test/makeup.api.e2e.spec.ts test/makeup.integration.spec.ts --runInBand`：4/4 通过。
- `npm test -- --runInBand`：46 套、157 项通过；之后新增驳回释放额度断言并针对性重跑。
- `npm run lint`、`npm run format:check`、`npm run build`：串行执行通过。

未覆盖：前端联调；统计消费者的连续天数及排行榜投影属于后续统计卡，本卡只记录规则快照与事件；生产备份恢复及云 COS 联调未执行。无新环境变量或队列。

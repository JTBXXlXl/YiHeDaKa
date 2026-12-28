# M5-BE-05 本地验收记录


当时状态（2026-11-16）：**本机接口联调已通过**（2026-11-16，见 [m5-be-05-integration-20261116.md](m5-be-05-integration-20261116.md)）；FE/里程碑签收仍待。已实现活动汇总概览、成员与日期分页、群组活动横向汇总、纯文本名单和用户汇总预设。真实 PostgreSQL 测试覆盖无事实行的未完成成员、跨视图口径、对象级越权、脱敏手机号独立审计、文本名单稳定截断和预设幂等/冲突；API 测试覆盖未登录、参数拒绝及七个路由。

验证：`npm test -- --runInBand` 52 套、178 项通过；随后新增反向事实与敏感权限撤销断言，针对性集成测试 6/6 通过，本卡 API 协议测试 2/2 通过。`npm run lint`、`npm run format:check`、`npx tsc -p tsconfig.build.json` 通过。主库迁移状态 29/29；隔离空 schema 从零部署 29 个迁移、本卡 down 和重新执行本卡 SQL 均成功，隔离 schema 已清理。`npm run build` 曾在本卡代码完成前通过；最终重跑时 Windows 上 Prisma 引擎 DLL 被其他 Node 进程占用，`prisma generate` 返回 EPERM，故最终该命令未通过；TypeScript 编译单独通过。

无新增 Outbox 事件、队列或环境变量；不适用 COS/微信真实云联调。M5-FE-03 尚待联调，M4-QA-01/M5-PM-01 正式签收仍缺失。按当前会话确认的默认统计口径实施，未发现本卡新增 P0/P1。大群组跨活动聚合目前逐活动读取，需在生产规模压测中验证耗时。

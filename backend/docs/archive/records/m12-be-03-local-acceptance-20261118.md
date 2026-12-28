# M12-BE-03 本地自测（2026-11-18）


实现：计划模型与状态机、圈内计划分页/详情/编辑/发布/结束/归档 API，任务直接创建到计划及后续绑定、移出、必做调整；事务内写审计、变更历史和 Outbox。数据库复合外键保证任务与计划属于同一圈，旧活动保留 `planId=null`。圈子解散同事务结束已发布计划，不自动结束下属任务。

历史验收原文：验证：计划 API、计划集成、活动集成、活动 HTTP、圈子集成及 Outbox 相关测试通过；专项覆盖同圈多计划、草稿权限、独立任务兼容、跨圈与签到任务拒绝、时间无交集、迁入迁出留痕、创建与生命周期重试。`npx tsc -p tsconfig.build.json`、相关文件 ESLint 及 `npx prisma migrate status` 通过，本地数据库已执行两条 M12-BE-03 增量迁移。

现行对应行为：圈内新活动必须关联计划；任务全部可选，requiredInPlan 固定 false，解绑与圈完成规则写入返回 404；历史查询/合法迁入保留。


`npm run build` 中 Prisma generate 在 Windows 替换 query engine DLL 时遇到 `EPERM`；单独 TypeScript 编译通过。产品规则后续版本化、生效业务日和目标天数属于 M12-BE-04；计划每日完成事实属于 M14-BE-01。

**续：** 2026-11-19 本机联调已记入 `m12-be-03-integration-20261119.md`（jest 4/4 + FE-03 9/9 → Integrated 有条件；真机/QA 仍待）。

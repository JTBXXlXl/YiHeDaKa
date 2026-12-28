# M2-BE-01 本地验收记录（2026-11-14，待联调）


- 构建基准：`7db9772`，工作区含本卡未提交实现与文档。
- 环境：Windows 本机、Node.js v24.14.0、PostgreSQL 17 与 Redis 7.4 Docker 容器；隔离库 `easyhe_m2_be01_acceptance_20261114`。
- 规则依据：[产品规则决策记录](product-decisions-m1-m2-groups.md) 中 M2-PM-01；契约见 [群组契约 v1](../snapshots/group-contract.md)。
- 门禁前置：M1 后端有条件签收见 [M1-PM-02](m1-pm-02-conditional-acceptance-20261114.md)；M1-QA-01 全量仍未通过。

## 范围

本卡验收范围：群组建模、创建/编辑/查看、成员列表、加入申请与审核；成员唯一约束；非成员与无权角色无法读取或操作受保护资源；独立迁移且不改既有迁移；关键写操作同事务写业务、审计与 Outbox。

不在本卡：私有群邀请加入（M2-BE-04）；退出/移除/禁用/转让/解散的业务操作（M2-BE-02，本卡仅预留状态与权限边界）；前端联调与真机 UAT。

## 证据

- 静态门禁：`npm run lint`、`npm run format:check`、`npm run build`、`docker compose config --quiet` 均通过。
- 自动化：全量 14 个套件、49 个用例通过，失败 0；其中群组 `test/group.integration.spec.ts` 与 `test/group.api.e2e.spec.ts` 共 7 个用例通过。覆盖创建幂等与 OWNER 唯一、私有群隐藏存在性、可发现群申请去重、审核权限与状态冲突、DIRECT 加入幂等、Outbox 失败整单回滚、拒绝后重试/过期/撤销、Group v1 事件注册。
- 迁移：隔离空库 `migrate deploy` 顺序应用含 `20261114045148_m2_be_01_groups`、`20261114053000_m2_be_01_group_creation_idempotency` 在内的 5 条迁移；按文档倒序执行两份 `prisma/rollbacks/*m2_be_01*.down.sql` 后，仅保留 M1 三条迁移记录；再次 `migrate deploy` 仅重放两张群组迁移；`prisma migrate status` 显示 schema up to date。
- 实现落点：`GroupModule` / `GroupController` / `GroupService` / DTO；Prisma `Group`、`GroupMember`、`GroupApplication` 及状态枚举；契约与错误码、Outbox 事件说明已更新。

## 缺陷与阻塞

- 无本卡 P0/P1 自动化失败。
- 阻塞（联调/里程碑）：缺 FE 按契约联调证据；私有邀请入口属后续卡；M1 真机/UAT 未完成，故不得宣称 M2 里程碑已解锁或已验收。
- 工作区状态：本卡代码与文档在验收时点仍为未提交改动，收口前须入库。

## 结论

M2-BE-01 **本地实现与迁移验收通过**，状态标记为 **待联调**。可据此推进 FE 联调或 M2-BE-02 本地实现；**不得**标记本卡最终完成、Ready，或 M2 里程碑已验收。

# M1-QA-01 后端验收记录（2026-11-14）


- 构建号：`21a69b4`，工作区另有本次回滚脚本修复。
- 环境：Windows 本机、Node.js、PostgreSQL 17 与 Redis 7.4 Docker 容器；隔离库 `easyhe_m1_acceptance_20261114`。
- 迁移版本：`20261113050000_init_infrastructure`、`20261113070000_m1_bea_03_auth_sessions`、`20261113160000_m1_bea_04_phone_bindings`。
- 后端自动化：12 个套件、38 个用例通过，失败 0；覆盖登录 code 重放、refresh 轮换与并发、禁用账号、手机号绑定与换绑、审计、日志脱敏、Outbox 故障恢复和重复消费、API 响应与 OpenAPI 分组。
- 静态门禁：`npm run lint`、`npm run build`、`npm run format:check`、`docker compose config --quiet` 均通过。
- 数据库：隔离空库迁移成功；种子连续执行两次后 `users` 为 1 行；`prisma migrate status` 无待执行迁移。手机号迁移回滚脚本修复后，在隔离库执行回滚、重新部署和状态检查均通过。
- 数据对账：种子用户数量为 1；尚无真实微信登录及手机号业务数据可做端到端对账。
- PM 审阅：临时 PM 已出具 [M1-PM-02 有条件签收](m1-pm-02-conditional-acceptance-20261114.md)；规则冻结见 [产品规则决策记录](product-decisions-m1-m2-groups.md)。

## 缺陷与阻塞

- 已修复：手机号迁移回滚脚本未清除 `_prisma_migrations` 对应记录，导致回滚后不能重新部署。修复仅涉及回滚脚本；隔离库复测通过。
- 阻塞：微信真机登录、手机号授权及 iOS/Android 测试缺少真实小程序 AppID、微信凭证和可访问的测试 API 域名；FE 手工清单尚未执行。
- 已补齐：M1-PM-01 决策日志与 M1-PM-02 有条件签收记录。仍缺真机/UAT 证据与完整四角色签收；无条件全量签收未出具。

## 结论

后端现有自动化与迁移验收通过，且已获 PM **有条件**签收。M1 里程碑整体仍**暂不通过**，不能标记 M1-QA-01 全量签收，也不能宣称 M2 里程碑已解锁或已验收。M2-BE 可按已冻结规则做契约、模型与本地实现，状态须标为「待联调」。P0/P1 缺陷清零的全量结论须在真机和跨端联调后另行由 PM 确认。

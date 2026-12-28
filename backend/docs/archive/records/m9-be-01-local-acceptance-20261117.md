# M9-BE-01 本机验收记录（2026-11-17）


历史验收原文：状态：**本机 HTTP 联调通过**（2026-11-17 复验）。依据 `m9-pm-01-book-audio-decisions.md` 的有条件冻结规则实现 Book、GroupBook、ActivityBookBinding，创建/归档、群书架和活动绑书 API；**不**宣称 M9-QA-01 / 真机签收。

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。


交付：`20261117090000_m9_be_01_books` 独立迁移及受数据保护的 rollback；复合主键、用户范围创建幂等键、活动行锁串行化 50 本上限；对象权限、封面文件归属/状态校验及保留；同事务审计。OpenAPI DTO、错误码、分页和接口兼容说明见 `book-contract.md`。无新增 Outbox 事件、队列或环境变量。D7 零绑定纯录音提交校验归 M9-BE-03，本卡只提供绑定集合。

测试证据：

- `npx prisma validate`：通过。
- `npm run db:migrate:deploy`、`npm run db:migrate:status`：主库 33/33 已部署。
- `npm run verify:m9-be-01:migrations`：隔离空 schema 33 条迁移、该卡回滚与重建通过。
- `npm run verify:m5-be-06:migrations`：隔离空 schema 33 条迁移及既有导出回滚重建通过。
- `npm test -- --runInBand`：在新增 API 用例前运行，55 套、198 项通过。
- `npx jest test/book.integration.spec.ts test/book.api.e2e.spec.ts --runInBand`：最终增量 2 套、3 项通过，含并发创建幂等、权限、重复绑定、50 本上限、活动结束、HTTP 校验。
- `npm --ignore-scripts run lint`：通过；`npx tsc -p tsconfig.build.json`：通过。
历史验收原文：- `npm run format:check`：未通过，仅既有四文件告警：`signin-qr.service.ts`、`signin-scene.store.ts`、`export.worker.ts`、`activity.api.e2e.spec.ts`；本卡文件已单独执行 Prettier。

现行对应行为：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。

- `npm run build`：Prisma Windows query engine DLL 被运行中进程占用，`prisma generate` 返回 EPERM；同轮直接 TypeScript 构建通过。

已关闭本机联调：M9-FE-01 HTTP 路径与本卡 Jest 均通过。仍缺：真机书架操作、M9-QA 全量门禁。

## 2026-11-17 本机联调复验

- API `health/ready`：postgres/redis up；`db:migrate:status`：36 migrations up to date。
- `npx jest test/book.integration.spec.ts test/book.api.e2e.spec.ts --runInBand --forceExit`：2 套 / 3 项通过。
历史验收原文：- 小程序 `npm run integrate:m9-fe-01`：**7/7**（创建书、群书架、移除 ACL、活动绑书）。

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。

- 结论：本卡可从「待联调」记为「本机已联调」；≠ M9-QA-01。

## 2026-11-17 回滚缺陷复验

- 修复 `verify-book-migration.cjs`：在完整 35 条迁移的隔离空 schema 中按 M9-BE-03 → M9-BE-02 → M9-BE-01 逆序执行现有 rollback，再按 01 → 02 → 03 重建并检查 `checkin_submission_versions_book_id_fkey`。不修改历史迁移，也不使用 `DROP ... CASCADE`。
- `npm run verify:m9-be-01:migrations`：通过；`npm run db:migrate:status`：主库 35 条迁移已部署。
- `npx jest test/book.integration.spec.ts test/book.api.e2e.spec.ts --runInBand --silent`：2 套 / 3 项通过；小程序 `npm run integrate:m9-fe-01`：7/7 通过。
- 这关闭了 M9-QA-01 记录的 P2 回滚脚本缺陷。真实微信录音、COS 私有桶及 M9 里程碑签收仍由后续卡/汇合验收，不据此宣布 M9-QA-01 通过。
- `npm test -- --silent`：61 套 / 221 项通过；`npm --ignore-scripts run lint`、`npx tsc -p tsconfig.build.json --noEmit`、`node --check scripts/verify-book-migration.cjs` 通过。
- `npm run build` 在 Windows Prisma query engine DLL 重命名时再次报 EPERM；全仓 `npm run format:check` 因 6 个非本卡 TypeScript 文件告警失败。本卡只修改回滚验证脚本与文档。

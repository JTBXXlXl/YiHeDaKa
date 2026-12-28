# REL-BE-04 本地上传短事务租约：本机验证（2026-11-23）


当时状态（2026-11-23）：Review（有条件），非 Accepted。独立 PostgreSQL/Redis/对象目录的本机隔离环境已测试，仍共用本机 CPU/内存与压测机，不能推断生产 2000 人容量。

## 改动与不变量

- 新迁移 `20261123110000_rel_be_04_upload_stream_leases` 记录随机租约 ID、会话/用户、临时对象 key、ACTIVE/RELEASED/EXPIRED 和 55 秒或会话到期的较早截止。容量领取在短事务内用非阻塞 PostgreSQL advisory 闸串行计数；全局最多 8、用户最多 2、同会话最多一条 ACTIVE。忙时 429，未消费请求体。
- 流写入租约 ID 专属对象，不持数据库事务。流成功后重新锁会话，复核归属、PENDING、到期、声明大小/MIME、租约世代，再发布到原对象 key；`complete` 仍核验签名/音视频元数据并在短事务内写文件、审计、Outbox。`complete`/`cancel`/视频 assemble 拒绝未到期 ACTIVE 租约，避免确认写入中的对象。普通文件在 PENDING 下允许重传不同内容；视频同号分片同内容可重试、异内容返回 409。COS 直传路径未改。
- 断线、过期和发布失败不会返回成功；租约临时对象即时尝试删除，进程退出遗留对象由 Worker 每分钟按租约记录清理，超过截止 60 秒才回收。已确认文件不由该清理路径删除。代码回退前须等待/核对 ACTIVE 租约和临时对象；迁移可保留空表。隔离库确认无后续依赖时的 down 脚本为 `prisma/rollbacks/20261123110000_rel_be_04_upload_stream_leases.down.sql`。

## A/B 与正确性

- 独立资源改前：300 次 3 秒慢上传 8×200、292×429；并行 Feed 71 次全 200，p95/p99 2251.1/2549.7 ms，`idle in transaction` 峰值 18。
- 首版阻塞式容量闸：300 次中 71×500，已废弃并修为非阻塞闸；原失败保留在记录中。
- 初版非阻塞闸：300 次 3 秒慢上传 5×200、295×429、0×5xx；并行 Feed 67 次全 200，p95/p99 554.9/710.1 ms，数据库阻塞峰值 0。此瞬时样本的 `idle in transaction` 峰值 19 包含大量短领取事务，不能用峰值单独判断持有时长。8 次 10 秒慢流组仅 1 路被接纳，期间 179 次 Feed 全 200，p95 40 ms，`idle in transaction` 峰值 1。
- 突发领取调优：每实例至多 12 个领取尝试进入连接池；容量闸忙时在事务外短暂重试，数据库租约仍是跨实例容量真源。单实例连续两轮 300 次 3 秒慢上传均为 8×200、292×429、0×5xx；并行 Feed 各 66 次全 200，p95 为 100.1/104.4 ms，p99 为 269.7/271.7 ms，数据库阻塞峰值 0。`idle in transaction` 瞬时峰值 12/13 来自短领取事务，不代表慢流持有连接。
- 双 API（3305/3311）逐一占满 8 条流，第 9 条 429，保持 8 条流期间 ACTIVE 租约最少 8、`idle in transaction` 峰值 0；10 次 Feed 全 200，首次 p95 44.7 ms、最终脚本重跑 p95 58.6 ms，释放后 ACTIVE=0。该测试证明跨实例上限与连接释放，不代表突发请求可填满 8 槽。
- 双 API 同时各发起 300 次慢上传：3305 为 5×200/295×429，3311 为 3×200/297×429，合计 8×200/592×429、0×5xx；两侧并行 Feed 各 66 次全 200，p95 300.2/318.4 ms，数据库阻塞峰值 0，结束后 ACTIVE 租约 0。该样本证明双实例突发时共享上限，没有推断更多实例或生产容量。
- 隔离库对账时 `upload_sessions` 为 UPLOADED=35、CANCELED=787、EXPIRED=110，`files=35`，已上传会话无文件行 0；租约无 ACTIVE。压测原始聚合输出在系统临时目录 `easyhe-rel-be-04-upload300-*.json`；双实例驱动为 `scripts/rel-be-04-two-instance-slots.cjs`。

## 验证与限制

- 最终 `npm run build` PASS；触达文件定向 ESLint/Prettier PASS。全仓 ESLint FAIL：50 个其它文件的存量错误，触达文件不在错误列表。隔离库 `prisma migrate deploy` 和 `migrate status` PASS，77 个迁移。
- 隔离空测试库 `test/upload.api.e2e.spec.ts` 11/11 PASS：同内容/异内容分片、个人 2 槽、断线后重试、会话过期、完成/取消竞态及原有 COS/本地契约；`test/file-cleanup.integration.spec.ts` 5/5 PASS，包括遗留租约对象回收。压测库直接跑清理套件曾因既有过期会话污染而失败，故改用空测试库复跑。
- 本轮最终代码的定向 Prettier、ESLint、`tsc -p tsconfig.build.json` 通过；隔离空测试库上传 API 11/11 PASS。双实例突发后 ACTIVE 租约为 0。最终 `npm run build` 在 `prisma generate` 替换 Windows DLL 时两次报 EPERM；停止本轮两个隔离 API 后仍复现，表明还有其它本机进程占用，未为本卡停止其它进程。编译步骤已单独通过；上一轮代码版本的完整 build PASS，最终版本完整 build 待 DLL 释放后复跑。
- 未完成：尚未测真实进程强杀、存储 rename 后 DB 故障、真实 COS 端到端，以及长期积压清理。当前不签收生产容量。
- 默认开发库 `npm run db:migrate:status` 显示既有 M14 迁移历史分叉（本地 `20261118143000/143100` 与库内 `20261118110000/111000`），因此**未向默认库执行 migrate deploy**。仅隔离库部署新迁移；默认开发库在修复迁移历史前不得使用新本地上传路径。

2026-11-23 联合复验补充：300 次慢上传仍为 8×200/292×429、Feed 66×200。强杀隔离 API 后客户端网络错误、会话 PENDING/文件 0；Worker 到期宽限后删除 1 条租约及临时对象，原会话重传并确认后 UPLOADED/文件恰好 1。真实 COS 与存储发布后 DB 故障仍未测试；完整证据见 `rel-pending-tests-20261123.md`。

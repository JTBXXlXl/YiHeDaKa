# easyhe 全业务数据重置


2026-11-23：用户撤销保留/迁移旧文件的要求，明确授权清空服务器 PostgreSQL `easyhe` 的全部业务数据，保留表结构。本记录仅交付操作脚本；未连接或清空服务器，非生产执行证据。

脚本：[reset-easyhe-business-data.sql](../../../scripts/reset-easyhe-business-data.sql)。范围是当前 Prisma 模型和本仓历史 SQL 迁移定义的 88 个已知表名中实际存在于 public 的应用表，包括用户、角色授权、圈子、活动、打卡、书本、文件、模板/帮助内容、提醒、通知、会话、统计、Outbox、消费幂等及旧审计。保留表/约束/索引、`_prisma_migrations` 全部记录，另写一条重置操作审计。不删除文件系统对象、OSS 对象或 Redis 数据。

执行前停止所有 API、Worker 和写入任务，完成 pg_dump 备份及恢复验证。以下命令在服务器后端根目录执行，用户名按实际替换，密码通过提示或受控 pgpass 提供：

```bash
pg_dump -h 127.0.0.1 -p 5432 -U 数据库用户名 -d easyhe -Fc -f /受控备份目录/easyhe-before-reset.dump
psql -X -h 127.0.0.1 -p 5432 -U 数据库用户名 -d easyhe -v ON_ERROR_STOP=1 -f scripts/reset-easyhe-business-data.sql
```

只有命令退出 0、出现 `COMMIT` 和 `EASYHE_BUSINESS_RESET_OK` 才算成功。脚本拒绝非 easyhe 数据库、缺少基础 EasyHe 表或迁移历史、存在未知 public 表的情况。不使用 CASCADE，外部表外键依赖会使事务失败。锁等待最多 5 秒，语句最多 120 秒；事务内检查业务表确实清空及迁移记录未变，异常全部回滚。

清空成功后设置 `COS_MODE=oss`，原 OSS 配置保持不变；同时将 API/Worker 的 `QUEUE_PREFIX` 改为一个未使用的新值，例如 `easyhe_oss_reset_20261123`，避免原 Redis 队列重放已删除业务的任务。这里隔离旧队列，不执行 FLUSHALL，不影响其他项目。不要自动跑开发 seed。

重启 API/Worker 后，所有微信用户需重新登录；新账号可由登录自动创建，平台运营角色须按既有流程重新授予。不能把旧业务外键/原 fileId 当成有效新数据。旧本地对象先保留，不属于本次数据库清理。

提交前可依靠事务回滚；提交后没有 SQL 逆操作，恢复需在停写下从备份恢复，并与原配置/原队列重新对齐。未验证真实 OSS 配置前不宣称上线完成。

本机验证：临时容器 `easyhe-reset-test-20261123`，用户 reset_test，独立端口，数据库 easyhe；现有 77 个 Prisma 迁移部署成功。`node scripts/reset-easyhe-business-data.test.cjs` 6 项场景 PASS：错误库拒绝、未知表拒绝、截断后校验失败完整回滚、跨 schema 外键阻止清理、清空业务并完整保留迁移记录/新增审计、表结构仍可插入并可再次重置。首轮允许名单仅包含 Prisma 模型，测试发现 SQL-only 提醒/通知表遗漏，已加入本仓迁移定义后重跑通过。未改应用运行代码/依赖/schema，lint/build/新增迁移为 N/A；本项有效检查为真实 PostgreSQL 演练。

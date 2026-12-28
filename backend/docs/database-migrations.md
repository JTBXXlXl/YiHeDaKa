# 数据库迁移与恢复

Prisma schema、版本化迁移与回退脚本位于 prisma/。按版本顺序部署迁移，不修改已经提交的迁移。数据库是事实来源，代码回滚不等于数据回滚。

## 开发与部署

```powershell
npm run prisma:generate
npm run db:migrate:status
npm run db:migrate:dev -- --name <change_name>
```

migrate:dev 只用于开发库生成迁移。审查 SQL、锁与索引成本，再在隔离环境验证升级。部署使用 `npm run db:migrate:deploy`，完成后检查状态与相关功能；生产不运行开发迁移或 seed。

## 回退与投影

执行前确认 DATABASE_URL、完整备份及恢复步骤。有数据的生产环境优先前向修复或一致性备份恢复；prisma/rollbacks 中的 down 脚本仅在满足脚本前置条件、无后续依赖并取得相应操作授权后执行。

统计事实和聚合可通过 package.json 的 statistics:*:rebuild 命令重建，校准见 [统计校准契约](statistics-calibration-contract.md)。重建会写入目标环境，运行前备份并监控锁等待与慢查询。文件和数据库共同恢复见 [备份与恢复](backup-restore.md)。

- [Prisma schema](../prisma/schema.prisma)
- [版本化迁移目录](../prisma/migrations)
- [部署说明](../deploy/README.md)

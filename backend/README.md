# EasyHe 后端

NestJS 11 模块化 API 与 Worker，共用 Prisma 6 和 PostgreSQL；Redis/BullMQ 承载可恢复异步任务。主要能力包括微信账号、圈子与成员、计划内普通打卡、记录互动、文件授权、内容审核、统计排行、消息提醒和微信平台角色运营。模板、导出及统计查询还提供后端接口。

## 开发

Node.js ≥20.19。以 .env.example 配置本地环境，确认数据库与存储目标后执行：

```powershell
npm ci
npm run infra:up
npm run db:migrate:deploy
npm run start:dev
```

另开终端执行 `npm run start:worker:dev`。检查命令为 `npm run lint`、`npm run build`、`npm test` 和 `npm run format:check`。集成测试需要对应依赖，详细步骤见 [开发与验证](../docx/EasyHe-开发与验证.md)。

- [后端文档目录](docs/README.md)
- [API 契约](docs/api-contract.md)
- [开发规则](AGENTS.md)
- [部署说明](deploy/README.md)
- [运行与故障排查](docs/operations.md)
- [备份与恢复](docs/backup-restore.md)

[历史归档](docs/archive/README.md)

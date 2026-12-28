# 运行与故障排查

## 启动和健康检查

API 与 Worker 使用同一数据库、Redis 和存储配置。按 [部署说明](../deploy/README.md) 构建并部署；配置项见 .env.example 与 src/config/environment.ts。Compose 提供 api、worker、postgres、redis 及部署迁移服务。

```powershell
docker compose ps
docker compose logs --tail 100 api worker
curl.exe -fsS http://127.0.0.1:3000/api/v1/health/live
curl.exe -fsS http://127.0.0.1:3000/api/v1/health/ready
```

live 只证明 API 存活；ready 检查 PostgreSQL 和 Redis，依赖失败返回 503。公网故障依次检查 DNS/TLS、Nginx、API 监听、Compose 状态和依赖；不要仅凭 504 判断唯一原因。

## 请求、文件与消息

按 requestId 关联 HTTP 响应、结构化日志和审计。区分 401 会话、403 业务权限、404 不存在或不可读、409 状态/版本/额度冲突、429 限流及 503 依赖错误。日志中不放 token、完整手机号、正文、精确位置、临时凭证或签名 URL。

上传故障按创建会话、对象直传、complete、文件绑定、access 和客户端实际加载逐步核对。授权 URL 签发成功不等于微信下载成功。OSS 排查与离线迁移见 [存储说明](oss-storage-contract.md)，微信审核见 [媒体审核契约](wechat-media-review-contract.md)。

微信提醒需正确发送模式、模板凭证和用户可用订阅额度；站内信与微信发送分别判断。本人测试接口及投递状态见 [通知契约](notification-delivery-contract.md)。

## Worker 与恢复

观察 domain-events、文件清理、统计校准、导出及通知队列的积压、重试和死信。先修复依赖或业务原因，再按 [Outbox 契约](outbox-contract.md) 回放；文件清理恢复见 [清理契约](file-cleanup-contract.md)。投影重建和校准会修改数据库，先备份并核对目标。

具体事件、SQL 查询与日志字段见 [观测说明](observability.md)。告警阈值、容量、RPO/RTO 应由实际部署监测与恢复演练确定。

- [备份与恢复](backup-restore.md)
- [数据库迁移](database-migrations.md)

# M1-BEB-02 日志、审计与监控


API 和 Worker 输出结构化 JSON 日志。HTTP 请求使用 `x-request-id` 关联响应和错误；Outbox/队列使用 `eventId` 与 `jobId` 关联。日志仅保存请求方法、无查询参数的路径、状态码、错误码、异常类型和耗时。不得记录原始请求/响应正文、完整手机号、令牌、微信 code、精确位置或签名 URL。

脱敏覆盖 `code`、`wxCode`、`wechatCode`、`wxLoginCode`、`smsCode` 等授权字段名；`errorCode` 等稳定错误枚举保留以便聚合。新增外部适配器字段时须补充真实 JSON 日志输出测试，不能只检查中间对象。

## 错误监控

- `GET /api/v1/health/live` 仅检查 API 进程存活，跳过默认 IP 与会话两个限流器；Redis 故障时仍应为 200。`GET /api/v1/health/ready` 也跳过限流，但依赖 PostgreSQL/Redis 探测，任一依赖不可用时返回 503。不要把 live 的 200 解读为业务请求可用。

- 5xx 错误发出 `event=http_request_failed`，包含 `requestId`、`method`、`path`、`status`、`errorCode`、`exceptionType`；不记录异常消息和堆栈。
- 4xx 作为警告日志保留稳定错误码。告警系统按 5xx 数量和比例聚合，使用 `requestId` 定位一次请求；不要将请求正文作为告警标签。
- Worker 的 `domain_event_dead_lettered` 与 `outbox_publish_dead_lettered` 应立即告警。死信排查和重放命令见 [outbox-contract.md](outbox-contract.md)。

## 慢查询

`SLOW_QUERY_THRESHOLD_MS` 默认 500。超过阈值时发出 `event=slow_database_query`，只包含 `durationMs` 和 `target`；SQL 和绑定参数可能含敏感数据，不能进入普通日志。日志平台按事件计数与 P95 耗时观察趋势，持续超阈值时检查数据库慢查询视图或受控 `EXPLAIN`。

## 审计追踪

关键业务操作由调用模块在同一数据库事务内调用 `AuditService.write`。记录 `actor_id`、`action`、`target_type`、`target_id`、`request_id`、时间；可选元数据在入库前脱敏。通过 `request_id` 可关联 API 错误日志与审计记录：

```sql
SELECT actor_id, action, target_type, target_id, request_id, created_at
FROM audit_logs
WHERE request_id = $1
ORDER BY created_at;
```

告警接入阈值与运维手册见 [m8-be-06-ops-runbook-20261120.md](../records/m8-be-06-ops-runbook-20261120.md)；本卡交付日志事件及可执行查询口径。
# M3-BE-03 文件清理观测

Worker 记录 `file_cleanup_tick` 的入队/完成数，以及 `file_cleanup_retry`、`file_cleanup_dead_lettered` 的 jobId 和尝试次数；不记录 objectKey、文件名、签名 URL 或合规原因。任一 `DEAD_LETTER` 应告警，`RUNNING` 超过 120 秒租约和最早待处理任务持续增长也应告警。

```sql
SELECT status, count(*) AS total, min(created_at) AS oldest
FROM file_deletion_jobs
WHERE status IN ('PENDING', 'FAILED', 'RUNNING', 'DEAD_LETTER')
GROUP BY status;
```

## M4-BE-06 扫码签到观测

按 HTTP `errorCode` 聚合 `SIGNIN_TOKEN_INVALID`、`SIGNIN_TOKEN_EXPIRED`、`SIGNIN_TOKEN_CONSUMED`、`RATE_LIMITED` 与 `SERVICE_UNAVAILABLE`，按分钟观察异常增长；Redis 不可用导致扫码 503 应立即告警，持续 429 应排查恶意高频或共享 IP 误伤。不要将令牌、jti、设备标识、原始 IP 或签名密钥写入日志/告警标签。成功扫码及场次关闭可通过 `audit_logs` 的 `SIGNIN_COMPLETED`、`SIGNIN_SESSION_CLOSED` 与 `request_id` 追踪；`Signin.SessionClosed.v1` 死信按 Outbox 既有告警和重放流程处理。

REL-BE-02 后，全站共享 IP 保险丝由 `HTTP_IP_RATE_LIMIT_PER_MINUTE` 配置（默认 30000/60 秒），每会话仍为 120/60 秒；无效会话同 IP 达 120/60 秒后，后续鉴权请求在 60 秒内被 429 阻断。排查 429 须区分全站 IP、会话、无效鉴权及扫码专用桶；同一 NAT 下恶意请求触发无效鉴权阻断也可能影响合法用户。见 [rel-be-02-shared-ip-rate-limit-20261123.md](../records/rel-be-02-shared-ip-rate-limit-20261123.md)。

## M4-BE-07 WebSocket 进度

告警关注 `signin_progress_publish_failed` 和 `signin_progress_subscribe_failed` 的持续增长；WebSocket 异常时前端 5–10 秒轮询 `/checkin-sessions/:id/progress`。进度由 PostgreSQL 原始记录重算，不能因 Redis Pub/Sub 中断把旧缓存标为最终状态。记录 WebSocket 连接数及 404/401 比例，不记录认证消息或成员明细。详见 [signin-progress-contract.md](../retired/signin-progress-contract.md)。

## M5-BE-06 导出观测

监控 `exports` 队列积压、任务表 `PENDING/PROCESSING` 停留超过 10 分钟、`export_retry` 持续增长与 `export_dead_lettered` 任意出现。成功日志 `export_completed` 只记录任务 ID 和行数；普通日志不记录字段内容、正文、脱敏前手机号、对象签名 URL 或下载 token。失败任务保留在任务列表和 BullMQ 失败集合，用户用新幂等键重新提交；参见 [export-contract.md](export-contract.md)。
# M5-BE-02 聚合统计投影

聚合统计沿用 `domain-events` 的重试、死信和重复消费指标。统计处理失败时使用 `eventId`、`eventType` 和 `jobId` 定位，不记录用户正文、位置或附件。`DEAD_LETTER` 增长及队列积压按现有 Outbox 告警处理；修复原因后通过 `npm run outbox:replay -- <eventId>` 人工重放。旧事件回填或投影校准使用 `npm run statistics:aggregate:rebuild`；运行时监控 PostgreSQL 锁等待、慢查询和投影行数，不将聚合数字当作业务真相源。

# M5-BE-03 校准差异告警

`statistics_calibration_difference` 出现任意差异即应告警；`statistics_calibration_dead_lettered` 立即告警；`statistics_calibration_retry` 持续增长及运行记录 `RUNNING` 超过 2 小时应告警。日志只包含 `runKey`、Job ID、检查/差异/修复计数及错误类型。排查可查询 `statistics_calibration_runs` 的状态与时间，不在普通日志或告警标签写用户 ID、正文、精确位置和文件信息。人工处理见 `docs/statistics-calibration-contract.md`。

## M9-BE-02 音频上传

监控 `POST /uploads/sessions/:id/complete` 的 `CONFLICT`、`SERVICE_UNAVAILABLE` 比例和耗时；音频解析失败或持续超过 10 秒应调查微信真机格式、COS 读延迟或损坏对象。只记录 requestId、状态码和错误码，普通日志不记录 objectKey、签名 URL、原始录音、临时密钥或音频内容。`BOUND` 音频误入孤儿删除队列为 P1；按 fileId 核对 `file_deletion_jobs` 与 `files.status`，停止清理并恢复私有对象后重跑测试。

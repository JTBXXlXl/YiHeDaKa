# M8-BE-06 生产部署与运维手册（2026-11-20，有条件）


依据：`docx/EasyHe-任务卡.md` M8-BE-06；前置 M8-BE-05 Self Test（有条件）；观测口径真源 [observability.md](../snapshots/observability.md)；备份 [m8-be-05-backup-restore-20261120.md](m8-be-05-backup-restore-20261120.md)。

当时状态（2026-11-20）：**Self Test（有条件）**。不宣称云告警平台已接入 Accepted；阈值最终以 M8-PM-02 灰度门禁为准。

命令：`npm run integrate:m8-be-06` → 证据 `docs/m8-be-06-ops-smoke-latest.json`

---

## 一、部署拓扑

| 服务 | 镜像/进程 | 端口 | 健康检查 |
| --- | --- | --- | --- |
| postgres | `postgres:17-alpine` | `${POSTGRES_PORT}` | `pg_isready` |
| redis | `redis:7.4-alpine` AOF | `${REDIS_PORT}` | `redis-cli ping` |
| migrate | build `migration` | — | one-shot `prisma migrate deploy`（profile `deploy`） |
| api | build `runner` → `dist/apps/api/main.js` | `${API_PORT:-3000}` | `GET /api/v1/health/ready` |
| worker | 同 runner → `dist/apps/worker/main.js` | 无 HTTP | `node scripts/worker-healthcheck.cjs`（PG+Redis） |

历史实现说明：WebSocket（签到进度等）挂在 **API 同进程**；API `live/ready` 覆盖进程存活，WS 专项告警见 §四。

现行对应行为：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。


共享卷：`file_storage` → `/app/storage`（API 与 Worker **必须**同卷）。时区：`Asia/Shanghai`。

公网入口：**`https://yhdk.yihetiancheng.top/api/v1`**（Nginx TLS → `127.0.0.1:3000`）。配置见 [`deploy/README.md`](../../../deploy/README.md) 与 [`deploy/nginx-yhdk.yihetiancheng.top.conf`](../../../deploy/nginx-yhdk.yihetiancheng.top.conf)。

| 变量 | 生产建议 |
| --- | --- |
| `PUBLIC_API_BASE_URL` | `https://yhdk.yihetiancheng.top/api/v1` |
| `API_PUBLISH` | `127.0.0.1:3000`（仅本机反代） |
| `API_CORS_ORIGINS` | 空（纯小程序） |

微信合法域名（不含路径）：`https://yhdk.yihetiancheng.top` / `wss://yhdk.yihetiancheng.top`。公网 504 优先查本机 `curl http://127.0.0.1:3000/api/v1/health/live`。

---

## 二、发布步骤（生产）

1. 备份：按 M8-BE-05 做 Postgres dump/快照 + 对象卷（或 COS 清单）。  
历史实现说明：2. 密钥：仅注入运行环境（`AUTH_TOKEN_PEPPER`、`SIGNIN_QR_SECRET`、微信/`COS_*`、`PHONE_*`）；禁止写入镜像或日志。

现行对应行为：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。

3. 构建：`docker compose build api worker migrate`  
4. 迁移：`docker compose --profile deploy run --rm migrate`（仅 `db:migrate:deploy`）  
5. 滚动：先起/换 worker，再 api；确认两边挂同一 `file_storage`。  
6. 烟测：`npm run integrate:m8-be-06` 或等价 curl：  
   - `GET /api/v1/health/live` → 200  
   - `GET /api/v1/health/ready` → postgres/redis `up`  
7. 观察 15–30 分钟：Outbox DEAD_LETTER、export 积压、5xx、慢查询。  
8. 回滚：镜像回退 + 必要时 DB 快照恢复（**禁止**对有数据生产执行历史 down.sql）。

本地等价：

```bash
npm run infra:up
npm run db:migrate:deploy
npm run start:prod:api    # 或 start:dev
npm run start:prod:worker
npm run integrate:m8-be-06
```

---

## 三、健康检查

| 探针 | 路径/命令 | 失败含义 |
| --- | --- | --- |
| API live | `GET /api/v1/health/live` | 进程挂死/未监听 |
| API ready | `GET /api/v1/health/ready` | Postgres 或 Redis 不可用 → 503 |
| Worker | `scripts/worker-healthcheck.cjs` | 同依赖不可达（非业务队列空闲） |
| Compose | `docker compose config` | 编排语法/插值错误 |

Compose 已为 api/worker 配置 `healthcheck`；worker 脚本已打进 runner 镜像。

---

## 四、指标与告警清单（可告警）

| 信号 | 来源 | 建议阈值（有条件） | 动作 |
| --- | --- | --- | --- |
| `http_request_failed` 5xx | API 日志 | 5m 突增或错误率 >1% | 按 `requestId` 查审计/日志 |
| `slow_database_query` | Prisma | P95 持续 >阈值或计数陡增 | `EXPLAIN`/索引；勿打 SQL 正文进告警标签 |
| `outbox_*_dead_lettered` / `DEAD_LETTER` 行 | Worker / SQL | **任意新增立即** | `npm run outbox:replay -- <eventId>` |
| Outbox `PENDING/DISPATCHING` 最老年龄 | SQL | >10m | 查 Worker/Redis/锁 |
| `export_dead_lettered` / `PENDING|PROCESSING`>10m | Worker / SQL | 立即 / 滞留 | 新幂等键重提；查 COS |
| `file_cleanup_dead_lettered` | Worker / SQL | 立即 | `file:cleanup:replay` |
| `statistics_calibration_difference` | Worker | 任意差异 | 校准契约；低峰 rebuild |
| `notification_delivery_failed` / DEAD_LETTER | Worker | 持续增长 | 模板/授权/限流 |
| 历史条件：`signin_progress_*_failed` | API | 持续增长 | FE 轮询兜底；查 Redis Pub/Sub；现行：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |
| COS/`SERVICE_UNAVAILABLE` 上传完成 | API | 比例升高 | 桶权限/STS/网络 |
| Redis 扫码 503 | API | 立即 | Redis 恢复；限流误伤另查 |

### 库存 SQL（冒烟已跑）

```sql
-- Outbox
SELECT status, count(*) AS total, min(created_at) AS oldest
FROM outbox_events
WHERE status IN ('PENDING','DISPATCHING','FAILED','DEAD_LETTER')
GROUP BY status;

-- 文件清理
SELECT status, count(*) AS total, min(created_at) AS oldest
FROM file_deletion_jobs
WHERE status IN ('PENDING','FAILED','RUNNING','DEAD_LETTER')
GROUP BY status;

-- 导出
SELECT status, count(*) AS total, min(created_at) AS oldest
FROM export_jobs
WHERE status IN ('PENDING','PROCESSING','FAILED')
GROUP BY status;

-- 校准长时间 RUNNING
SELECT count(*) FROM statistics_calibration_runs WHERE status='RUNNING';
```

日志平台按 `event` 字段聚合；**禁止**把手机号、token、objectKey、签名 URL、打卡正文、精确坐标作为标签。

---

## 五、日志查询

- 关联键：HTTP `requestId` / `x-request-id`；异步 `eventId`、`jobId`。  
- 审计：`SELECT ... FROM audit_logs WHERE request_id=$1`。  
- 5xx：`event=http_request_failed`（已脱敏，无 stack）。  
- Worker：按 `event`（如 `export_dead_lettered`、`notification_sent`）过滤。  
- 留存建议：应用日志 ≥30 天；审计按合规更长；密钥轮换记录独立保管。

---

## 六、日常 / 应急

| 场景 | 步骤 |
| --- | --- |
| 队列积压 | 确认 worker healthy → 查 Outbox 最老 PENDING → 扩容或修消费者 → 死信 replay |
| 统计漂移 | `statistics:calibrate` / 对应 rebuild；低峰执行 |
| 导出失败 | 查 `export_jobs.error_code` + COS；用户换幂等键 |
| 附件丢失 | M8-BE-05 对账；COS 版本回滚或快照 |
| 全站不可用 | ready 503 → PG/Redis；回滚镜像；必要时 DB 快照 |

灰度暂停阈值见 [m8-pm-02-release-gate-decisions-20261120.md](m8-pm-02-release-gate-decisions-20261120.md)（建议稿待用户确认）；本手册只提供**可观测信号**，不代签产品阈值。

---

## 七、本轮验证（2026-11-20）

| 检查 | 结论 |
| --- | --- |
| `docker compose config` | PASS |
| `integrate:m8-be-06` | PASS → `OPS_SMOKE_OK`（证据 `docs/m8-be-06-ops-smoke-latest.json`） |
| Worker healthcheck 入镜像/compose | 已落地 |
| 云监控产品接入 / 生产滚动实测 | **未做（条件）** |

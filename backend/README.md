# EasyHe 后端

基于 NestJS 的模块化单体。API 与 Worker 共用代码库、独立进程，PostgreSQL 是事实来源，Redis/BullMQ 承载可恢复的异步任务。

## 本地启动

要求：Node.js 20.19+、Docker 和 Docker Compose。

```bash
cp .env.example .env
npm install
npm run infra:up
npm run db:migrate:deploy
npm run db:seed
npm run start:dev
```

另开一个终端启动 Worker：

```bash
npm run start:worker:dev
```

- API：`http://localhost:3000/api/v1`
- 平台运营：`/api/v1/staff/*`（微信会话 + 平台角色）
- OpenAPI UI：`http://localhost:3000/docs`
- OpenAPI JSON：`http://localhost:3000/docs-json`
- 密码 `/api/admin/v1` 与 `admin:create` **已停用删除**（2026-11-19）
- PostgreSQL：`localhost:55434`（避开本机已占用的 5432/55432/55433）
- Redis：`localhost:56380`（避开宿主机遗留的 Redis 3.x）
- 存活检查：`GET /api/v1/health/live`
- 就绪检查：`GET /api/v1/health/ready`
- 上传会话：`POST /api/v1/uploads/sessions`。本地运行设置 `COS_MODE=local`，文件保存在后端项目根目录的 `storage/`（`LOCAL_STORAGE_ROOT`，仅允许项目内相对路径），已由 Git 忽略；请自行备份该目录。真实 COS 私有桶配置与状态机见 `docs/upload-contract.md`。

Windows PowerShell 可用 `Copy-Item .env.example .env` 代替 `cp`。

## 验证

```bash
npm run lint
npm test
npm run build
docker compose config
```

## 目录边界

```text
apps/api               HTTP API 启动入口
apps/worker            Outbox relay 与 BullMQ consumer 启动入口
src/common             响应、错误、requestId、日志脱敏
src/config             环境变量校验和类型化配置
src/database           Prisma 生命周期与慢查询观测
src/infrastructure     Audit、Outbox、Queue
src/modules            业务模块边界（暂不实现未冻结规则）
prisma                 数据模型、迁移与开发种子
```

领域写操作应在同一个 PostgreSQL 事务中同时写业务数据和 `outbox_events`。Worker 用稳定 `eventId` 投递，并通过 `processed_events` 保证消费者幂等。失败任务会按指数退避重试，耗尽次数后标记为 `DEAD_LETTER`。

公共响应、错误、版本、分页和幂等约定见 [docs/api-contract.md](docs/api-contract.md)。
微信登录与会话契约见 [docs/auth-contract.md](docs/auth-contract.md)。
手机号绑定、换绑和解绑见 [docs/phone-binding-contract.md](docs/phone-binding-contract.md)。
M2-BE-01 群组接口、权限、幂等与联调边界见 [docs/group-contract.md](docs/group-contract.md)。
M2-BE-02 群组管理、审计、转让与解散见 [docs/group-management-contract.md](docs/group-management-contract.md)。
M2-BE-03 活动、规则、状态机和群解散联动见 [docs/activity-contract.md](docs/activity-contract.md)。
M2-BE-04 统一邀请、私有群加入与活动审核见 [docs/invite-contract.md](docs/invite-contract.md)。
M2-BE-05 微信分享载体、扫码场景别名与临时素材见 [docs/invite-carrier-contract.md](docs/invite-carrier-contract.md)。

修复失败根因后可用原始事件 ID 人工重放，命令会拒绝非死信事件：

```bash
npm run outbox:replay -- 00000000-0000-4000-8000-000000000000
```

Worker 日志使用 `eventId`、`jobId`、`eventType` 和重试次数关联投递、消费、重复抑制与死信；不记录事件正文。

## 迁移约定

- 已提交迁移不可重写；每张任务卡创建独立迁移。
- 部署环境只运行 `npm run db:migrate:deploy`。
- `prisma migrate dev` 只用于开发环境生成新迁移。
- `npm run db:seed` 只用于开发或验收环境，种子可重复执行且不会创建重复数据。
- PostgreSQL、Redis 和应用统一使用 `Asia/Shanghai`；数据库时间字段仍使用 `timestamptz`/UTC 瞬时值。
- 迁移回滚、快照恢复和隔离验证流程见 [docs/database-migrations.md](docs/database-migrations.md)。

## 配置与安全

启动时会严格校验环境变量。普通日志默认脱敏 authorization、cookie、code、token、手机号、密码和签名地址；不要在业务日志中记录正文、精确位置或完整手机号。生产环境必须覆盖示例数据库密码，并通过密钥管理系统注入真实凭证。

日志事件、审计查询、错误和慢查询告警口径见 [docs/observability.md](docs/observability.md)。  
生产部署、健康检查、告警清单与运维手册见 [docs/m8-be-06-ops-runbook-20261120.md](docs/m8-be-06-ops-runbook-20261120.md)（`npm run integrate:m8-be-06`）。  
生产域名 `https://yhdk.yihetiancheng.top/api/v1`：Nginx 反代与上线步骤见 [deploy/README.md](deploy/README.md)。

M2-BE-06 邀请渠道与事件统计契约见 `docs/invite-analytics-contract.md`；群组审核统计恢复命令：`npm run invite:analytics:rebuild`。

M2-BE-07 模板分类、权限与从模板创建活动草稿的 API/事件契约见 `docs/template-contract.md`。

M3-BE-02 文件元数据、状态机及后续绑定和短期访问的边界见 `docs/file-contract.md`；打卡版本绑定尚未开放。

M3-BE-03 文件自动清理、合规删除、重试与人工重放见 `docs/file-cleanup-contract.md`。

M3-BE-04 视频分片与封面契约：见 `docs/video-contract.md`。初期部署使用服务器私有持久化卷 `/app/storage`，API 与 Worker 共享，`COS_MODE=local`；真实帧提取待补。后期 COS 迁移必须复制并校验历史对象、更新数据库存储位置并验证旧记录访问，不能只切换 `COS_MODE`。阶段性验收见 `docs/m3-qa-01-conditional-acceptance-20261116.md`。

M4-BE-01 打卡提交与位置快照契约：见 `docs/checkin-contract.md`。每日上限并发防穿透由 M4-BE-02 实现。

M4-BE-02 每日上限与幂等见 `docs/checkin-daily-quota-contract.md`。

M4-BE-03 打卡编辑、删除、恢复、作废契约见 `docs/checkin-lifecycle-contract.md`。

M4-BE-04 打卡日历史与版本查询契约见 `docs/checkin-history-contract.md`。
# M4-BE-05 一键签到

已提供签到活动场次创建和成员一键签到，接口及事件契约见 [docs/signin-contract.md](docs/signin-contract.md)。本地运行需执行 `npx prisma migrate deploy`。

M4-BE-06 已提供 45 秒轮换动态签到码、扫码提交和提前关闭。配置 `SIGNIN_QR_SECRET`（至少 32 字符），并确保 Redis 可用；扫码与运维说明见 [docs/signin-contract.md](docs/signin-contract.md)。

M4-BE-07 提供签到发起人进度、成员分页与 `/api/v1/ws/signin` 实时快照；断线后轮询恢复。协议见 [docs/signin-progress-contract.md](docs/signin-progress-contract.md)。
# M4-BE-08 补卡

补卡规则、申请、审批和补交见 [docs/makeup-contract.md](docs/makeup-contract.md)。本地 PostgreSQL 执行 `npx prisma migrate deploy` 后可使用；无需腾讯云 COS 凭证，附件继续使用当前本地存储适配器。

# M5-BE-01 日统计事实

日事实口径及重建方式见 [docs/daily-fact-contract.md](docs/daily-fact-contract.md)。迁移部署后运行 `npm run statistics:daily:rebuild` 校准历史记录；命令在低峰执行并先备份 PostgreSQL。

# M5-BE-02 聚合统计

月、年、全局投影口径见 [docs/aggregate-statistics-contract.md](docs/aggregate-statistics-contract.md)。部署迁移后运行 `npm run statistics:aggregate:rebuild` 回填旧事件所涉数据；命令可重复执行，生产环境请先备份并在低峰运行。

# M5-BE-03 统计校准

Worker 每日执行统计校准；按日期、活动或用户修复时使用 `npm run statistics:calibrate -- --from YYYY-MM-DD --to YYYY-MM-DD [--activity-id UUID] [--user-id UUID]`。差异、重试、死信及排行索引见 [docs/statistics-calibration-contract.md](docs/statistics-calibration-contract.md)。

# M5-BE-04 历史统计查询

本人月历、年度 12 月概览、存在年份列表和发起人活动当日成员进度查询见 [docs/statistics-query-contract.md](docs/statistics-query-contract.md)。本卡无需数据库迁移或云凭证。

# M5-BE-05 汇总与预设

活动发起人汇总、群组活动横向汇总、可复制纯文本及个人字段预设见 [docs/summary-contract.md](docs/summary-contract.md)。本地需执行 `npm run db:migrate:deploy`；不需要云凭证。

# M5-BE-06 异步 Excel 导出

执行 `npm run db:migrate:deploy` 后，API 与 Worker 共用 Redis `exports` 队列和私有存储目录。启动 `npm run start:worker` 后才能处理任务和过期清理。本地使用 `COS_MODE=local`，真实 COS 需配置私有桶与凭证。接口、状态和恢复方式见 [docs/export-contract.md](docs/export-contract.md)。

# M9-BE-02 音频上传

执行 `npm run db:migrate:deploy` 后可用 `AUDIO` 上传会话；`UPLOAD_MAX_AUDIO_MB` 默认 10，最大可配置值 10。M4A/MP3/AAC 白名单、时长复核和短期播放规则见 [docs/audio-upload-contract.md](docs/audio-upload-contract.md)。本地 `COS_MODE=local` 可验证；真实 COS 与微信真机需另行联调。

# M10-BE-02 圈子周月投影

部署 M10-BE-01 迁移后，先运行 `npm run statistics:group:rebuild -- --check-only` 检查历史投影漂移，再在低峰执行 `npm run statistics:group:rebuild` 回填，最后再次 check-only 确认漂移为 0。可用 `--group-id UUID`、`--user-id UUID` 缩小范围。Worker 从现有 Outbox 事件事务内更新群投影；口径、失败恢复和兼容边界见 [docs/group-statistics-projection-contract.md](docs/group-statistics-projection-contract.md)。

# M10-BE-04 个人周月阅读统计

部署个人阅读投影迁移后，以 `npm run statistics:personal:rebuild -- --check-only` 检查历史漂移，低峰运行 `npm run statistics:personal:rebuild` 回填，再次 check-only 对账。可用 `--user-id UUID` 局部修复。本人读取 API 为 `GET /api/v1/statistics/reading?period=YYYY-Www|YYYY-MM`；口径与全站榜契约见 [docs/personal-reading-contract.md](docs/personal-reading-contract.md)。
全站榜另有独立参与迁移，默认关闭；本人通过 `PUT /api/v1/leaderboards/global/participation` 主动开启，`GET /api/v1/leaderboards/global` 只展示已参与且状态有效的用户。启用前运行个人投影回填；隐私与指标口径见 [docs/personal-reading-contract.md](docs/personal-reading-contract.md)。
本机 HTTP + Worker 联调：`npm run integrate:m10-be-04`（记录见 [docs/m10-be-04-integration-20261117.md](docs/m10-be-04-integration-20261117.md)）。

# M9-BE-05 公开书目录

部署两条 M9-BE-05 迁移后，作者可申请公开并撤回，后台审核通过后公开目录可发现。后台系统书创建使用稳定 Idempotency-Key。详见 [docs/m9-be-05-public-book-contract.md](docs/m9-be-05-public-book-contract.md)。

# M11-BE-01 圈主管理成员打卡摘要

无需迁移。列表和详情可查成员本群打卡的状态、当前版本书本与录音数量/时长；播放 access 与审计留给 M11-BE-02。见 [docs/group-member-checkin-contract.md](docs/group-member-checkin-contract.md)。

# M11-BE-02 圈主管理录音播放

部署 M11-BE-02 枚举迁移后，当前 ACTIVE 圈主/管理员可为本群成员有效打卡录音申请 60 秒 PREVIEW 地址；审计可从群管理日志查询。接口、权限和真机联调要求见 [docs/m11-be-02-audio-access-contract.md](docs/m11-be-02-audio-access-contract.md)。

# EasyHe 后端

> 2026-12-26 按当前工作区核对。NestJS 模块化单体，API 与 Worker 共用源码、独立进程。PostgreSQL 是事实来源，Redis/BullMQ 承载可恢复异步。

## 当前业务范围

挂载账户/会话、个人资料/主题、手机号、圈子/成员管理、计划、普通 CHECKIN 活动、多媒体打卡/版本/互动/举报、邀请、文件、统计/完成度/榜单、提醒/站内信、帮助和微信平台角色接口。

ExportModule、TemplateModule 及导出 Worker 仍装配，不能因为小程序隐藏页面而认定后端已删除导出或模板。HistoryModule 本身是空模块，打卡历史由 CheckinModule 的控制器提供。帮助 API 与管理接口保留，当前前端帮助阅读使用本地内容。

补卡、书籍、签到 HTTP/WS 和反馈模块不在当前 API 注册链中。圈内无计划独立任务禁止新增/展示/提交；计划任务全部可选，圈子完成规则写入及任务解绑返回 404。个人普通打卡、计划内任务、普通附件上传保留。历史模型、服务、迁移和消费者兼容保留。

完整范围与前后端差异见 [实际功能说明](../../../../docx/archive/snapshots/EasyHe-实际功能与文档导航.md)；关闭边界见 [关闭契约](../retired/retired-features-contract.md)。

## 本地启动

要求 Node.js 20.19+、Docker/Compose。以下命令在 backend/ 运行；复制示例前先确认没有需保留的 .env。

~~~powershell
Copy-Item .env.example .env
npm install
npm run infra:up
npm run prisma:generate
npm run db:migrate:deploy
npm run db:seed
npm run start:dev
~~~

先按 .env.example 配置本地数据库、Redis、认证及存储参数。db:seed 只用于开发/验收环境。另开终端：

~~~powershell
npm run start:worker:dev
~~~

API 默认 http://localhost:3000/api/v1；健康检查 GET /api/v1/health/live 和 /ready；Swagger /docs，JSON /docs-json。Swagger 中残留的历史标签不是接口开放证据。平台运营用 /api/v1/staff/* 和微信平台角色，密码 /api/admin/v1 已停用。

Compose 基础镜像 postgres:17-alpine、redis:7.4-alpine，宿主 PostgreSQL/Redis 端口由 POSTGRES_PORT/REDIS_PORT 配置，Compose 缺省分别为 5432/6379；本机若有端口占用应显式配置。COS_MODE=local 时使用项目内 LOCAL_STORAGE_ROOT 对象目录；生产按 COS/OSS 配置适配，勿将示例当作线上配置。

前端当前所有微信环境指向服务器 HTTPS 地址，启动本地后端不会自动让小程序连接本机。前端开发和域名说明见 [小程序 README](../../../../wechat-miniprogram/docs/archive/snapshots/README.md)。

## 验证入口

~~~powershell
npm run lint
npm run build
npm test
npm run format:check
docker compose config
~~~

build 包含 Prisma generate 和 TypeScript 编译；npm test 使用 Jest 串行执行。具体集成套件可能依赖 PostgreSQL/Redis、测试环境和外部服务配置。不可把无环境、跳过或历史通过记为当前通过。本次仅修改文档和知识库生成器，未重新执行上述产品门禁。

## 架构与可靠性

apps/api 与 apps/worker 为进程入口，src/modules 为领域，src/common 为 HTTP/错误/脱敏/并发公共逻辑，src/infrastructure 为 Audit/Outbox/Queue，prisma/ 为模型和迁移，test/ 为 Jest 测试。

领域事务写入业务与适用的 Outbox/审计记录；Relay 投递 BullMQ，ProcessedEvent 用于消费幂等，失败重试及死信处理见 Outbox 契约。Worker 装配文件清理、统计校准、导出、通知和活动到期处理。重放与 statistics:*:rebuild 等命令会改目标环境，执行前核对环境及数据恢复方案。

活动创建以 targetCheckinDays（1–366）推导时间并固定每日打卡，计划使用 startDate/endDate。图片/音频与文档/压缩包/视频的微信审核策略不同，不将所有附件描述为均经微信审核。上传、绑定和读取分别核对权限与状态。

## 契约、配置与运维

- [API 公共契约](api-contract.md) 是入口索引；参数、状态码、权限继续核对领域 contract、Controller/DTO/Service。
- [数据库迁移](database-migrations.md)：已提交迁移不重写，部署使用 db:migrate:deploy；迁移、种子、回填须区分开发与生产。
- [可观测性](observability.md)、[Outbox](outbox-contract.md)、[部署说明](../../../deploy/README.md)：环境、健康检查、重放、备份和运行记录。
- [技术实现说明](../../../../docx/archive/snapshots/EasyHe-项目技术设计与实现说明.md)、[源码索引](../../../../docx/archive/snapshots/EasyHe-项目知识库-源码索引.md)：架构及注册边界。
- src/config/environment.ts 和 .env.example 为配置定义。日志按 redaction.ts 脱敏，不记录 token、手机号、正文、精确位置或签名 URL；对象访问继续使用短期授权。
- docs/ 内带日期的验收、压测和故障记录保留当时结论；历史 PASS 不证明当前线上部署、容量或真机签收。开发政策另见 AGENTS.md。

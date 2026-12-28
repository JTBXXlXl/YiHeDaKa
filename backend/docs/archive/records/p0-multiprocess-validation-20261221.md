# 本地完整多进程故障链验证


日期：2026-12-21，Asia/Shanghai。结论：最终完整运行 9 项检查，8 PASS、1 FAIL、0 未执行；发现导出崩溃后的孤儿对象回收缺口。不是全绿、Accepted 或生产发布结论。本轮没有修改业务源码，没有提交或部署。

## 执行方式与范围

- 完整 API 入口 `dist/apps/api/main.js`、完整 Worker 入口 `dist/apps/worker/main.js` 在独立 Node 子进程运行，控制器另为一个进程。
- 测试预加载器只在实际上传、领取、事务或队列确认边界暂停；不伪造业务返回值、不替换数据库/队列、不手工改任务状态或移除锁来制造重投。随后以 SIGKILL 强制终止目标进程，由替代 Worker 恢复。
- Windows 下由 Node 强制终止子进程；不是 Unix 信号语义/容器编排器自动重启验收。替代 Worker 由测试控制器启动。
- BullMQ 使用当前应用默认锁 30 秒、stalled 扫描 30 秒；未在测试中缩短这些参数。Outbox 使用有效测试配置：轮询 250ms、数据库租约 2000ms；没有宣称验证生产默认 60 秒租约的恢复时延。
- 用户、活动、会话在隔离库准备；会话由真实 AuthService issuer 生成并保存，HTTP 请求经过完整认证与对象授权。未调用微信登录交换；内容安全使用 sandbox。上传/导出使用真实本地文件，Redis/BullMQ/PostgreSQL 实际运行。
- 打卡与导出通过实际 HTTP 接口创建；Outbox 故障针对 Checkin.Submitted 事件及真实统计投影，不使用 Noop 事件替代业务副作用验证。

新增可重跑脚本：`scripts/p0-multiprocess-validation.cjs`、`scripts/p0-multiprocess-preload.cjs`。未覆盖已有 `scripts/p0-validation-isolated.cjs`。

## 最终运行环境

| 项目 | 实际值 |
| --- | --- |
| 运行ID | mp-22af1aa1 |
| 证据目录 | ../tmp/mp-22af1aa1/ |
| Node / 平台 | v24.14.0 / win32 |
| PostgreSQL | 独立 postgres:17-alpine 容器；127.0.0.1:52742；easyhe_mp_22af1aa1 |
| Redis | 独立 redis:7.4-alpine 容器；固定 127.0.0.1:52744；DB0；AOF；队列前缀 mp-22af1aa1 |
| API | 127.0.0.1:52748，PID 44160，故障阶段没有重启 |
| 最终 Worker | PID 3720，在两轮 Redis 停止/恢复期间持续运行，随后完成实际导出 |
| 存储 | tmp/mp-22af1aa1/objects，仅隔离夹具 |
| 构建/迁移 | 当前工作区执行 Prisma generate、生产 TS 编译、空库 migrate deploy，均成功；未用 db push 兜底 |

DOTENV_CONFIG_PATH 指向不存在的测试路径；连接端口和测试模式显式设置。没有使用原业务库或原 Redis 容器注入故障。源码指纹见 source-manifest.json。

## 最终逐项结果

| ID | 故障/路径 | 实际结果 | HTTP / DB / MQ / 文件与审计证据 | 状态 |
| --- | --- | --- | --- | --- |
| MP-EXP-01 | 实际上传完成、成功事务前强杀 Worker；替代 Worker 接管 | 真实 stalled 事件后同 jobId 重投，恢复 SUCCEEDED | HTTP 创建 201；队列 completed；成功对象存在；成功审计恰好 1 条；新旧执行对象键不同 | PASS |
| MP-EXP-02 | 检查上述崩溃执行的旧上传对象 | 旧 XLSX 及 metadata 仍存在，不在任何导出任务 objectKey 引用集合 | 最终 4 个导出对象，3 个被引用、1 个无引用；两轮均复现 | FAIL |
| MP-EXP-03 | DB 已 SUCCEEDED、BullMQ 尚未确认时强杀 | stalled 重投后保持成功，不重复生成 | 对象键与强杀前一致；文件存在；EXPORT_SUCCEEDED 审计仍为 1 条 | PASS |
| MP-OB-01 | 已领取为 DISPATCHING、尚未发布时强杀 | 数据库租约到期后新 Worker 发布并消费同 eventId | 强杀前队列无该 job；恢复后 PUBLISHED、processed_events=1、月投影提交数=1 | PASS |
| MP-OB-02 | 真实投影已在消费事务中写入但尚未提交时强杀 | 去重和投影回滚，随后真实 stalled 重投成功 | 强杀前后外部读去重=0、投影仍=1；恢复后去重=1、投影=2，与原始有效提交一致 | PASS |
| MP-OB-03 | 消费事务提交后、队列确认前强杀 | 重投返回 duplicate=true，跳过重复副作用 | PUBLISHED；去重恰好 1 条；月投影保持 3；真实 stalled 事件及新 Worker IPC 结果可关联 | PASS |
| MP-REDIS-01 | Redis 停止并保持故障，再启动同容器/同端口 | 同 API PID 自动恢复，无人工重启 | auth/me：503/SERVICE_UNAVAILABLE → 200；live=200，ready=503 → 200；同一有效会话仍可使用 | PASS |
| MP-REDIS-02 | 再次停止/恢复 Redis | 原 API 与 Worker 再次恢复 | 同 PID 44160；故障响应 503，恢复 200；实际端口仍 52744 | PASS |
| MP-API-01 | Redis 故障后实际创建、生成、签链、下载并解析 Excel | 完整链成功，数据正确 | 创建 201；成功任务；签链/下载 200；实际 Excel 2 行（含表头），提交数=3 | PASS |

本轮为 9 项脚本检查，不把它与前轮 165 条 Jest 测试合并或宣称已重跑全仓测试。`summary.json` 的 cases、counts、unexecuted 为事实记录。脚本退出码为 1，原因是 MP-EXP-02 的真实失败，不是把失败改成通过。

## 实测恢复时间

从被强杀进程退出到恢复断言完成，包含替代 Worker 启动和真实队列等待：

| 路径 | 时间 |
| --- | --- |
| 导出上传后崩溃恢复 | 62.572 秒 |
| 导出提交后未确认恢复 | 62.279 秒 |
| Outbox 领取后未发布恢复 | 2.459 秒（数据库租约测试配置 2 秒） |
| Outbox 消费事务中途崩溃恢复 | 62.260 秒 |
| Outbox 提交后未确认恢复 | 62.270 秒 |

两轮 Redis 故障到恢复的总观测时长分别为 4.461、4.536 秒，包含人为保持故障 3.5 秒及启动/请求耗时，不等于纯重连时延，也不是容量/SLO 验收。

证据：recovery-timings.json、api-recovery-http.json、API/各 Worker 日志、summary.json 的时间线。

## 已复现剩余缺陷 MP-V01

| 字段 | 记录 |
| --- | --- |
| 模块/类型 | 导出／跨 DB 与对象存储的崩溃补偿缺口；关联前期 EX-V05 风险族的强杀分支 |
| 建议优先级/严重性 | P1／中；涉及敏感导出保留策略时需结合真实规则重新评级 |
| 条件 | putExport 已实际完成，任务尚未保存 objectKey，Worker 被强制终止 |
| 复现 | 运行本脚本；在 export-uploaded 检查点强杀；等待真实 stalled 重投成功；对照最终 DB objectKey 与实际对象清单 |
| 预期 | 崩溃执行的未发布对象可被识别并进入可靠回收路径，不能只依赖该进程 catch/finally |
| 实际 | 第一轮 3 对象/2 引用，第二轮 4 对象/3 引用；每轮均残留 1 个无引用 XLSX，metadata 也仍存在 |
| 证据 | 两轮 object-inventory.json；第二轮旧键为 exports/14427874-6dee-49d1-b2a7-83288fe21084/641bb6f8-c3a9-429d-8f85-0521b7d8c0e3.xlsx；最终任务保存的是不同执行键 |
| 根因 | 强杀绕过 catch/finally；上传前没有持久化尝试对象引用；任务成功后仅保留胜出对象键，普通到期清理无法据该任务行找到旧键 |
| 影响 | 存储持续占用、潜在导出保留期管理缺口；本轮未证明未授权读取、真实敏感数据泄露或违反某个已确认分钟级清理 SLO |
| 修复建议 | 上传前持久化尝试/对象意图，发布后区分胜出和废弃对象；后台以任务终态及有效租约安全回收未发布对象，删除失败可重试；对象生命周期作为兜底 |
| 修复后验证 | 重跑 MP-EXP-01/02/03；增加并行执行、上传后取消、DB 提交失败、删除失败恢复与到期清理，保证不误删胜出/在途对象 |

本轮仅验证，未修改业务源码修复该缺口，也未删除保留为证据的测试对象。未进行 24 小时等待，不把观察到的残留直接表述为已证实永久不删除。

## 首轮环境问题及处置

首轮证据 `../tmp/mp-5694fef0/` 完整保留：5 PASS、1 FAIL、3 BLOCKED。

- 首轮使用 Docker 随机发布端口，Redis restart 后从 55119 变为 49822；API 仍连接原端口，恢复等待超时。Redis 本身已经 ready，因此这是故障脚本的端点配置问题，不能认定为 API 自动恢复产品缺陷。
- 首轮已完成的导出、Outbox 结果仍有效；Redis 两项与最终下载当时被阻塞，没有计为通过。
- 首轮 API/Worker 结束后，为使旧端口上的测试队列连接完成清理，曾启用仅连接这两个测试端口的短时转发，15 秒后关闭；该转发不用于取得恢复通过结果。
- 脚本改为创建前选定并显式发布固定 loopback 端口，重启后断言端口不变；清理先断开队列连接再 close，避免依赖离线时无限等待 QUIT。
- 第二轮在全新库、全新 Redis、同一 API PID 中重新执行全部 9 项，端点固定检查通过；不是只补跑几个断言后拼接成一条连续链。

## 保留改动与清理

开始前记录 122 个已有修改/未跟踪文件哈希。复核所有这 122 个文件均未变化，HEAD 未变。只新增本轮两个脚本、本报告与测试证据；未修改旧测试、业务源码、真实 .env 或已有运行脚本。

两轮各自的 API/Worker 子进程全部结束；四个自建数据库/Redis 容器均已删除。没有停止或清理原项目容器。测试 XLSX、metadata 与日志留在各自 tmp/mp-* 证据目录，其中无生产数据；系统临时工作目录的长期回收未纳入本次断言。

## 剩余阻塞/未验证项

| 项目 | 状态与原因 |
| --- | --- |
| 最终 9 项本地故障链 | 全部执行，无未执行项；MP-EXP-02 为真实失败，不是环境阻塞 |
| 孤儿对象恢复/回收 | 尚未修复；本轮授权为验证与记录 |
| 生产编排器自动拉起、双存活 Worker 同时竞争 | NOT_RUN：本轮使用控制器启动替代进程；未部署编排器 |
| Outbox 生产默认租约时延 | NOT_RUN：本轮租约为 2 秒，不冒充默认 60 秒实测 |
| Redis 数据丢失、集群/哨兵、网络黑洞 | NOT_RUN：本轮为独立 Redis 停止/恢复且保留 AOF |
| COS/OSS、微信 live | BLOCKED：没有本轮独立云资源、账号与回调环境；使用 local/sandbox |
| 生产代理、NAT 容量、长期压力 | BLOCKED/NOT_RUN：没有正式拓扑与容量验收条件 |

## 重跑

在 backend 工作目录、依赖已安装、Docker 可用且本地已有 postgres:17-alpine/redis:7.4-alpine 镜像时：

```powershell
New-Item -ItemType Directory -Path tmp -Force | Out-Null
node scripts/p0-multiprocess-validation.cjs
```

每次生成新的 tmp/mp-* 目录与容器名称；脚本不读取真实 .env，不复用现有业务库，结束时清理自身容器和进程。当前版本发现未修复的 MP-EXP-02 时退出 1，逐项结果以该次 summary.json 为准。语法与 Prettier 检查已执行通过。

# REL-BE-03 定向预实验（2026-11-23，未达到独立资源准入）


当时状态（2026-11-23）：部分完成 / 容量与故障注入 BLOCKED。此记录只用于决定下一步测量，不是 2000 人容量签收或 REL-BE-04/05 实施批准。

## 环境与阻塞

本机 Docker 已有 PostgreSQL/Redis 容器健康，但新容器 `easyhe-rel-be-01-pg` 停在 `Created`；`docker start` 和最小 `docker run --rm --network none postgres:17-alpine true` 均未完成。未重启 Docker Desktop，以免中断其它项目容器。因此沿用独立**数据库** `easyhe_rel_be_01`、Redis DB 15 / `relbe01` 前缀、API 3303 与 Worker 的逻辑隔离环境，底层进程/硬件仍共享开发实例。没有执行 Redis 断连、Worker 停顿或 300 并发负载；独立资源 REL-BE-03 仍未满足。

**10:07 本机 Docker 恢复记录**：Docker Desktop 在本轮检查前已重新启动。此前卡住的最小 `docker run --rm --network none postgres:17-alpine true` 现于约 1 秒结束，原 `easyhe-rel-be-01-pg` 已由 `Created` 启动为 `running`，使用容器配置中的用户和数据库执行 `pg_isready` 成功。Docker 日志显示此前 VM 关闭和 WSL VHDX 卸载超时，重启后 Engine/WSL 恢复；这支持 Docker/WSL 状态卡住的判断，但不足以确定更底层的根因。旧预实验仍是共享资源结果；独立 Redis、存储、API/Worker 和完整压测尚未就绪，REL-BE-03 容量状态仍 BLOCKED。

## 10:10 隔离资源复测与停止条件

新建独立 Redis 容器 `easyhe-rel-be-03-redis`（本地 56382）、独立 PostgreSQL 容器 `easyhe-rel-be-01-pg`（55435）内专用库 `easyhe_rel_be_01`、专用存储目录 `storage/rel-be-03-20261123`、API 3305 和 Worker。迁移 76 个全部部署；测试用户与会话 2000/2000 有效、活动成员 4000。隔离的是数据库/Redis/对象目录，仍共用本机 CPU、内存和压测机，因此不代表生产容量。凭证与环境文件留在系统临时目录，不入库。

10 秒 10 RPS 混合冒烟：100/100 完成、0 dropped；Feed 61/61、打卡 27/27、签到 12/12 均 200。300 人同活动同时提交：75×200、225×500；数据库 `checkin_submissions` 增 75，成功 p95/p99 为 6725.5/6906.6 ms，64 个采样中阻塞/锁等待峰值均 17、连接峰值 20。API 日志中 500 为 Prisma `Transaction API error: Unable to start a transaction in the given time.`，说明连接/事务获取在热点锁等待下超时；源代码 `CheckinService.submit` 在事务开头对同一 `activities` 行 `FOR UPDATE`。这属于可复现的 P1 性能/错误语义故障；尚需用锁关系采样排除其它等待贡献。

300 次 3 秒慢上传尝试：8×200、292×429；成功上传 p95/p99 均 3244.7 ms，71 次并行 Feed 均 200，但 Feed p95/p99 达 2251.1/2549.7 ms。38 个数据库采样中 `idle in transaction` 峰值 18、连接峰值 22；8 次完成、292 次取消、0 次终态失败。对账 `upload_sessions` 为 `UPLOADED=8/CANCELED=292`，`files=8`，已上传无文件行 0。两份压测脚本原输出中的 `isolation: logical-only` 仅由**数据库名称**推断，不能描述此轮拓扑；该误导字段已从脚本移除。原始聚合结果在系统临时目录 `easyhe-rel-be-03-hot300-*.json`、`easyhe-rel-be-03-upload300-*.json`。

因 300 人热点场景已产生 225 个 500，按 No-Go 停止 500→1000→2000 高阶混合与故障注入，不给出容量数字，也不把单机隔离环境当独立压测机。下一修复应先处理活动行热点锁和 Prisma 超时错误语义，保留同用户额度、幂等、删除/恢复竞态；上传长事务同时有独立测量证据，但尚不能断言两个热点的先后顺序。修复后同配置复跑 300 人和上传旁路短请求，再进入混合阶梯。

测试会话按既有 15 分钟规则重新签发，fixture 放系统临时目录，不入库；脚本要求显式确认目标 host，并只接受 `easyhe_rel_be_01` 或未来 `easyhe_rel_be_03` 数据库。`scripts/rel-be-03-hot-checkin.cjs` 发不同用户同活动新键提交并每 100ms 采样 `pg_stat_activity`/`pg_blocking_pids`；`scripts/rel-be-03-slow-upload.cjs` 创建合法上传会话，延迟发送文件流，同时读取 Feed，结束后完成成功上传、取消拒绝会话。输出只有聚合状态与耗时，不含凭证或正文。

## 有效结果

| 场景 | 请求/结果 | 成功 p95/p99 | DB 采样 | 限定 |
| --- | --- | --- | --- | --- |
| 同活动 30 人同时提交 | 30×200；`checkin_submissions` 增 30 | 3024 / 3074.8 ms | 29 个样本；blocked 峰值 17、lock wait 峰值 17、连接峰值 23 | 共用底层 PostgreSQL；不是 300 人实验 |
| 3 条 1s 慢流冒烟 | 3×200，3×完成；33 次 Feed 全 200 | 上传 1028.1 / 1028.1 ms；Feed 53.4 / 71.3 ms | `idle in transaction` 峰值 3 | 验证驱动和状态链 |
| 12 次 3s 慢上传 + Feed | 8×200、4×429；8×完成、4×取消；66 次 Feed 全 200 | 上传 3025.9 / 3025.9 ms；Feed 44.3 / 46.2 ms | 40 个样本；`idle in transaction` 峰值 9、空闲后查询为 0、连接峰值 23 | 最多 8 路接纳，不能换算 300 上传容量 |

存储/DB 对账：本轮所有 `probe.png` 测试会话（含一次作废的工具冒烟）共 19 个 `UPLOADED`、16 个 `CANCELED`；19 条文件行对应 19 个已确认会话，`UPLOADED` 无文件行数 0。作废冒烟的上传均已完成或取消，**其性能数字不采用**：首次工具配置“3 次”却因切片上界错误实际发出 20 次，随后已修正 `Math.min(i + 20, attempts)` 并重新运行 3 次和 12 次有效实验。

有效原始聚合输出在系统临时目录：`easyhe-rel-be-03-hot30.json`、`easyhe-rel-be-03-upload3-corrected.json`、`easyhe-rel-be-03-upload12.json`。它们与本机环境有关；不能用于跨机器容量比较。当前 `rel-be-01-http-baseline.cjs` 仍只支持单次 HTTP 请求，尚未覆盖点赞/评论/扫码/WS/视频/弱网或多实例。

## 判断与下一步

30 人同活动被锁等待拖慢、8 条慢流期间出现 9 个长时间 `idle in transaction`，分别支持 REL-BE-05 与 REL-BE-04 的**热点假设**。两个结果均缺独立资源、300 规模和稳定混合到达率；不能断定哪个是 2000 人场景首瓶颈，也不能据此改锁或放宽 8 槽。

1. 由运维修复 Docker 新容器无法启动，或提供独立 PostgreSQL/Redis/存储 staging；确认数据快照、压测机资源和目标 SLO。其它项目容器运行中，不在此任务擅自重启 Docker Desktop。
2. 在独立资源上复跑脚本 S0 10/100，再扩 300 上传尝试与 8 路慢流旁路短请求、300 人同活动提交；分别采集活动行与连接池等待图。增加成功 p95/p99、429/5xx 和只读对象/原始行/Outbox 对账。需先验证脚本配置尝试数与实际请求数一致。
3. 首瓶颈证实后，按 `rel-concurrency-followup-plan-20261123.md` 准入 REL-BE-04 或 05；期间仍可单独修复视频同分片异内容 503→409 的契约偏差，不把正确性修复当性能改造。

验证：`node --check` 与 Prettier 检查两份脚本；本机 API/DB 定向实验如上。未运行项目 lint/build（仅新增 `.cjs` 压测工具和本记录，无 `apps/src/test` 行为修改）；独立资源容量、故障注入、多实例 N/A/BLOCKED 如上。

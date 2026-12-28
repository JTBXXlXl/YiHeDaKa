# 进行中任务联合验证（2026-11-23）


当时状态（2026-11-23）：本机隔离环境的自动化与负载复测完成；REL-BE-01/03/04/05/06、M8-FE-01、M12-QA-01 仍非 Accepted。隔离 PostgreSQL/Redis/对象目录与本机 API/Worker 共用 CPU、内存和压测机，不能推断生产 2000 人容量。凭证与原始 JSON 结果位于系统临时目录，未写入仓库。

## 自动化门禁

- 后端隔离测试库全量 Jest 初跑 92 套通过、3 套失败、1 套跳过；失败复现后修正三项测试夹具：上传安全测试补租约 mock、文件合规 API 补 `FileReviewService`、图书测试为成员可读场景设置已审核文件并把清理放入 finally。最终全量 `jest --runInBand` 为 **95 套通过、1 套跳过；339 通过、5 跳过、0 失败**。原始 Jest JSON：系统临时目录 `easyhe-rel-all-jest-final-20261123.json`。跳过项未当作通过。
- 5 个跳过项来自 `prelaunch-security.integration.spec.ts` 的专用数据库名称门槛。另建 `easyhe_prelaunch_202611230001` 隔离库并部署 77 个迁移后，以 `EASYHE_PRELAUNCH_ISOLATED=1` 单独复跑 **5/5 PASS**。Jest `--detectOpenHandles` 报一处 ioredis 命令定时器，来自故意连接不可达 Redis 的 fail-closed 测试；退出码仍为 0，句柄告警留作测试资源清理债务。合并口径为 344 个用例均已有通过证据，但并非单次套件全绿且未跳过。
- 后端 `npx tsc -p tsconfig.build.json` 与本轮触达 TS 文件定向 ESLint 通过；全量直接 ESLint 为 25 个文件 50 个错误，触达文件无错误。`npm run build` 在 `prisma generate` 替换 Windows DLL 时仍报 EPERM，即使本轮 API/Worker 进程停止；未停止其它既有本机 Node 进程。图书测试及 `group-member-checkin.service.ts` 存在既有 Prettier 差异，本轮未格式化整文件。隔离库 `prisma migrate status`：77 个迁移、schema up to date。
- 小程序 `npm run check` 初跑 204/206：活动编辑页把范围外的已保存时间错误显示为范围首日；客服 session-from 测试仍要求当前隐私契约已排除的页面路径。修复显示函数并更新陈旧断言后，最终 **206/206 通过**，TypeScript 检查通过。`npm run baseline:m8-fe-01` 通过：主包配置 80 页、尚未分包；仓库文件 11.58 MB 不是微信上传包体积。
- M12 FE-01～04 的 HTTP 联调在隔离库的非生产 API 副本上全部通过。生产模式副本故意拒绝 `local:` 测试登录；连续脚本一度触发共享 IP 429，限流窗口结束后 FE-04 单独重跑通过。没有调整生产登录或限流规则。

## REL 负载与对账

- REL-BE-05：300 人同活动新键提交 **300×200、0×5xx**，原始提交行 +300，成功 p95/p99 3866.8/3959.3 ms，锁等待峰值 0。现有同用户额度、原键与生命周期集成测试包含在全量 Jest 中；规则编辑/结束、删除/恢复与提交交错的专项并发编排仍未执行。
- REL-BE-04：300 次 3 秒本地慢上传 **8×200、292×429、0×5xx**；并行 Feed 66×200，p95/p99 203/384.8 ms，8 次完成、292 次取消、0 次终态失败。强杀专项：会话 `4880ea9f-47b0-46c7-8d53-b540d5e797f3` 领取 ACTIVE 租约后强制结束隔离 API，客户端仅收到网络错误；会话 PENDING、文件 0。Worker 在租约到期与 60 秒宽限后清理 1 条租约，临时对象、元数据和 parts 不存在；原会话重传与 complete 均 200，最终 UPLOADED、文件行恰好 1。存储发布后 DB 失败、真实 COS 端到端仍未演练。
历史验收原文：- REL-BE-01/03：2000 合法测试会话按 10 秒、200 RPS 发出 **2000/2000** 混合 HTTP 请求，0 dropped；Feed 1414×200，p95/p99 3017.3/3912.9 ms；打卡 386×200，p95/p99 2009.6/2085.2 ms；签到 200×200，p95/p99 1363.7/1453.6 ms。首次运行使用已过期签到场次，188 次 409；新建有效场次后的上述结果才用于有效混合样本。窗口内原始打卡 386、签到 200，`CHECKIN_SUBMITTED`/`SIGNIN_COMPLETED` 审计 386/200，`Checkin.Submitted`/`Signin.Completed` Outbox 386/200；该打卡活动 900 个用户日期组与日统计 `valid_submission_count` 不一致数 0。Worker 追平后 PENDING/FAILED/DISPATCHING/DEAD_LETTER 均为 0，超租约 0；11 个旧 BullMQ failed job 均无对应 Outbox 行。此 10 秒窗口不满足方案中的每阶 5 分钟稳态和独立压测机前置。

现行对应行为：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。

- REL-BE-06：停 Worker 积压与原 eventId 合成死信重放见 `rel-be-06-drill-20261123.md`；本轮混合流量后的 Outbox 追平与投影日统计对账补充了恢复证据。真实 Redis 容器停机被自动审批以 `blocked by policy` 拒绝，已用不可达 Redis 端口验证 API 503 和恢复路径；真实 WebSocket 丢信号/重连、真实死信告警接收与处置仍未完成。
历史验收原文：- 签到 WebSocket 回归扩展：连接断开期间仅改变进度真值、不发送信号，重连订阅返回新的 signed=2/unsigned=0 快照；`test/signin-progress.gateway.e2e.spec.ts` 3/3 PASS。此测试使用进度服务替身，另有隔离库 HTTP 进度与原始签到行 12/2000 对账；仍缺真实 Redis Pub/Sub 中断与微信真机重连。

现行对应行为：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。


## 仍需外部环境或人工验收

- 运维/QA 确定 SLO、资源上限与告警接收人；独立压测机及每阶至少 5 分钟的 500/1000/2000 混合稳态，含上传、点赞评论、扫码、存储慢故障与真实 Redis 故障。当前结果仅供瓶颈排序和正确性判断。
- REL-BE-04 存储 rename 后数据库故障；REL-BE-05 规则/生命周期交错；REL-BE-06 真实 Redis Pub/Sub 中断、真实死信告警；均不能以现有单测或合成演练冒充完成。
- 小程序 M8 与 M12 的 iOS/Android 真机、微信基础库、隐私弹窗、权限拒绝、弱网/前后台及实际预览包大小仍需 QA/PM 记录。未签收 Accepted。

# REL-BE-01｜2000 人峰值操作波基线（方案，2026-11-23）


当时状态（对应开发阶段）：隔离数据环境已建立并完成首轮 2000 会话测试；生产容量结论仍 BLOCKED。本卡先建立测量与正确性证据，不预先修改锁、限流或上传实现。`M8-BE-04` 的 8/8 是 Jest 正确性套件及墙钟时间，不能用作 QPS、p95 或 2000 人容量结论。关联 `docs/m8-be-04-concurrency-baseline-20261120.md`。

## 2026-11-23 隔离环境与首轮实测

Docker 创建独立网络/容器停在 `Created`，因此改为**逻辑隔离 staging**：现有本机 PostgreSQL 实例内新建 `easyhe_rel_be_01` 数据库，应用 76 个迁移；Redis 使用 DB 15 与 `relbe01` 前缀；独立 API/Worker 进程监听 `127.0.0.1:3301`，本地存储根为 `storage/rel-be-01-20261123`。配置、随机密钥与 Bearer fixture 在当前用户系统临时目录，不进入仓库。API 的 live/ready 均为 200。该环境共享开发机 PostgreSQL/Redis **进程和硬件**，且只有一套 API/Worker；其吞吐不代表独立 staging 或生产容量。

历史验收原文：`scripts/rel-be-01-seed.cjs` 仅允许 `easyhe_rel_be_01` 空库，生成 2000 个无真实身份的测试用户、2000 条按现有 HMAC 规则签发的 15 分钟 access 会话、CHECKIN/SIGNIN 活动及 4000 条成员关系。`scripts/rel-be-01-verify.cjs` 对全部 fixture 凭证逐条检查哈希、有效期、账号状态及撤销状态；结果 **2000/2000 合法**，抽查第 1/1000/2000 个会话 Feed 均为 200。若会话过期，需在隔离库重建 fixture 或另行实现刷新，不得延长服务端正常 15 分钟寿命冒充合法会话。

现行对应行为：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。


当前运行实例的配置位于当前用户临时目录 `easyhe-rel-be-01-20261123.app.env`，凭证 fixture 为 `easyhe-rel-be-01-20261123.fixture.json`；这两个文件含秘密，不得复制进仓库或测试报告。运行 `EASYHE_REL_BE_01_FIXTURE=<fixture>` 与 `node --env-file=<app.env> scripts/rel-be-01-verify.cjs` 可核对当前有效会话。API/Worker 进程和隔离数据库保持运行；测试结束后只按 `easyhe_rel_be_01`、Redis DB 15 / `relbe01` 前缀及专用存储目录清理，不能对共享开发实例执行 `down -v` 或 Redis 全库清空。Docker 尝试创建的独立项目容器停在 `Created`，未作为本轮服务使用。

REL-BE-02 复测后，最终测试 API 改为 `127.0.0.1:3303`，旧版端口 3301/3302 已关闭。`scripts/rel-be-01-renew.cjs` 仅允许隔离数据库，在系统临时目录另写一个 fixture，按原规则重新签发 15 分钟 access token；可用 `EASYHE_REL_BE_01_BASE_URL` 指向当前测试 API。该工具直接更新隔离库的测试会话哈希，不是微信登录/刷新业务路径，也不生成认证审计或 Outbox，不能用于生产。当前续签 fixture 为临时目录 `easyhe-rel-be-01-20261123-renewed.fixture.json`；全部 2000 条再次核验有效，截止 2026-11-23 09:26:29+08:00。

负载工具按单个本机入口 IP、单 API 实例运行：10 RPS ×10 秒 + 50 RPS ×20 秒混合流量共 1100 请求，全部到达且无网络错误；Feed 117×200 / 663×429，打卡 120×200 / 91×429，签到 109×200。DB 对账：120 条打卡、109 条签到，229 条 Outbox 与 229 条 processed_events、0 死信。采集窗口内 PostgreSQL 曾见 active 4、idle 10、idle in transaction 1；这只是一次瞬时样本，不作为峰值。

第一次 2000 请求单路径运行仍在上一轮 Redis 限流阻断期，2000/2000 为 429，不用于独立容量判断。限流窗口结束后重新运行：**2000 个不同会话各发一次 Feed，200 RPS ×10 秒；120×200、1880×429、0 丢弃、0 网络错误。** 工具记录全部响应的 p95=30.5 ms / p99=56.2 ms；因混合了 429，不能解释为成功请求延迟。原始聚合结果在系统临时目录 `easyhe-rel-be-01-20261123-smoke.json` 与 `easyhe-rel-be-01-20261123-feed2000-retry.json`，不含令牌。

结论：当前全站 `default` 限流按 IP 每 60 秒 120 次，`session` 限流另按会话每 60 秒 120 次；共享 NAT 下合法不同用户会先触发全站 IP 桶。该结果足以确认**共享 IP 误伤**，不足以判断 PostgreSQL 锁、上传或 2000 人容量。下一修复切片需调整已认证 API 的限流维度，同时保留未认证/伪造 token 的入口保护与扫码专用 IP/用户/设备限制；修改后在同一隔离环境复跑 2000 会话与恶意伪 token、共享 NAT、Redis 故障测试。不能简单删除 IP 限流或把阈值任意调高。

## 2026-11-23 本地测试结论与据此设计

- `npm run integrate:m8-be-04` 首次 7/8：提醒套件在编译阶段 TS2352，0 个用例运行；将 `test/nudge.integration.spec.ts` 的测试桩改为明确的双重断言后，单跑 3/3 PASS，最终完整复跑 **8/8 域、45/45 用例 PASS**。原始结果在 `docs/m8-be-04-baseline-run.json`，本次用时约 61.8 秒。该时间只反映串行 Jest 执行。
- `npx jest test/upload.api.e2e.spec.ts --runInBand` **8/8 PASS**，覆盖本地视频分片、音频确认、成员权限、幂等和会话批次并发；没有慢流、2000 用户或多实例吞吐证明。
- `npx eslint test/nudge.integration.spec.ts`、`npx tsc -p tsconfig.build.json --noEmit`、`npx prettier --check test/nudge.integration.spec.ts scripts/rel-be-01-http-baseline.cjs` PASS。并行运行的 `npm run lint` / `npm run build` 均在 `prisma generate` 重命名 Windows 引擎 DLL 时 EPERM，**没有完成对应检查**；不将直接 ESLint/tsc 检查写成完整脚本 PASS。
- 代码检查确认 local 上传在 `receiveLocal` 中用最多 55 秒的 PostgreSQL 事务包住流读取，持有每用户/全局 advisory 槽和会话行锁；存储读取最长 45 秒。**这是连接占用风险，不是已测得的 2000 人瓶颈。** 当前本地环境无独立 staging 和合法 2000 会话，不能给出可承载人数、生产 p95/p99 或是否需要改锁的结论。

依据上述结论，先在隔离环境分别测 COS 直传与 local 上传，记录流持续时间、DB active/idle-in-transaction 连接、锁等待、上传 429 与非上传 API p99。只有确认 local 长事务先于其他资源达到上限，才实施以下改造：短事务原子领取有到期时间的上传租约，并在领取事务中检查全局 8 槽/每用户 2 槽；流写入唯一临时对象，不持有 DB 事务；发布前以租约世代号校验会话仍为 PENDING、租约仍属于写入者，再原子发布；complete/cancel 与发布互斥；崩溃或过期租约由清理任务回收临时对象。新旧实现用同一拓扑、样本与负载 A/B，对账文件对象、会话、审计和 Outbox。该设计需要独立迁移、恢复说明和失败注入测试，不能只把现有锁移出事务。

## 目标与边界

目标：在与拟上线拓扑一致的 API/Worker 副本数、PostgreSQL 连接池、Redis、代理和存储模式下，重现 2000 个**同时在线会话**的峰值操作波，找到首个违反正确性或服务目标的资源。在线会话数与同时发请求数分别记录；不得把 2000 VU 当作 2000 QPS。对每个阶段记录实际到达率、完成率及丢弃迭代数，避免闭环压测在服务变慢时自动减压。

历史实现说明：前置：独立 staging 与独立 DB/Redis/存储桶或本地卷；部署版本与配置快照（脱敏）；至少 2000 个合法脱敏测试账号、各自 Bearer、活动/群成员资格、可用签到场次、上传样本；固定随机种子及可清理的资源 ID 前缀。令牌、正文、坐标、签名 URL、对象字节不进入结果文件。压测账号不得复用真实用户；测试前后由运维确认备份、环境隔离、清理范围和故障注入窗口。生产不执行故障注入。

现行对应行为：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。


## 流量模型与场景

先从脱敏访问日志/产品路径得到每分钟操作占比；缺样本时以下仅作**起始假设**，报告必须标注并做 0.5×、1×、1.5× 敏感性运行。每个 VU 按会话停顿发请求，峰值使用到达率控制器；预热 5 分钟、稳态 15 分钟、峰值 5 分钟、恢复 10 分钟，所有时长和目标 RPS 写入运行清单。先跑单路径，再跑混合，最后故障注入；每次从同样数据规模恢复快照。

| 操作波初始占比 | 实际路径 | 数据与并发条件 |
| --- | --- | --- |
| 35% Feed / 今日列表 | `GET /api/v1/activities/:activityId/checkins/feed`、`today` | 冷/热数据、第一页与后续页分别计数 |
| 25% 打卡提交 | `POST /api/v1/checkins` | 不同用户/同用户同日；新键提交、同键同参弱网重试、同键异参冲突；部分带位置快照 |
| 15% 点赞/评论 | 打卡互动接口 | 热帖与均匀分布分开，评论使用脱敏固定内容 |
| 历史条件：10% 签到扫码 | `POST /api/v1/checkin-sessions/scan` | 有效动态码、已用码、过期码；进度 GET 另按真实发起人数每 5–10 秒轮询，WebSocket 单独测；现行：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |
| 10% 上传 | 会话创建→上传→complete | 图片与视频分开；COS 直传测 COS，local 模式测 API 分片；重试保持原键/原分片 |
| 5% 其他读取 | 活动、历史等真实请求 | 仅在有访问日志佐证时引入 |

上传字节量、大小分布及比例必须单列：COS 模式的视频字节不经过 API；local 模式 `PUT /api/v1/uploads/local/:id/parts/:partNumber` 会占用 API 和 DB 连接。不能把二者合并成一个“上传 QPS”。当前 local 上传每用户 2 槽、全局 8 槽，上传流在 PostgreSQL 事务内持有 advisory lock；429 `RATE_LIMITED` 是预期保护信号，需同时测连接占用与其他 API 的尾延迟。图片、视频样本分别符合 `upload-contract.md`、`video-contract.md`；不用无效文件头代替真实上传。

共享 NAT 单独建组：多个独立账号共用**真实入口 IP**，扫码 IP 桶为每 60 秒 120 次、每用户 12 次、设备 12 次；不能仅伪造 `X-Forwarded-For` 绕过代理信任链。预期 429 与业务错误分开统计。弱网注入延迟、超时及断线后只对幂等安全请求重试，复用原 `Idempotency-Key`；记录首次结果未知的比例。Redis 中断时扫码应为 503，不允许绕过限流；进度推送可丢失但 HTTP 原始数据可恢复。存储变慢与 Worker 停顿分别运行，恢复后观察队列追平时间、死信与投影一致性。

## 采集、对账和停止条件

每次运行保留：Git 版本、拓扑与脱敏配置、DB 数据规模、种子/输入分布、时间窗、压测机 CPU/网络饱和情况、逐请求场景/状态/错误码/耗时原始样本及 p50/p95/p99。后端同时取 API CPU/事件循环延迟/连接数、PostgreSQL `pg_stat_activity` 中 active/idle in transaction/wait_event 与连接池使用率、锁等待时间、Redis 延迟与错误、对象存储延迟/吞吐、Worker 队列深度、`outbox_events` 最老未完成年龄和新增 `DEAD_LETTER` 速率。统计全站 429/503 与上传 429，按路径、原因和阶段拆开；记录业务成功率与传输成功率两个口径。

压测前后对同一批测试资源核对：提交原始行与每日上限、`(user_id,idempotency_key)` 唯一性；签到 `(session_id,user_id)` 唯一性；互动去重；上传会话/文件元数据和实际对象；相关审计、Outbox eventId、`processed_events(event_id,consumer)` 以及投影。投影允许异步延迟，但在停止发流并等待队列清空后的约定时间窗必须一致；不以 Worker 结果代替业务原始行。对账脚本只读，按本次资源 ID 范围查询，报告聚合数与失败样本 ID，不导出敏感字段。环境无法提供某项指标时记 `BLOCKED`，不得写成 0。

出现业务重复/超额、越权、数据丢失、持续增长的死信，或 DB/存储达到运维预设硬上限时立即停止该阶段并保留证据。延迟/错误率目标和资源上限由 QA/运维在执行前根据产品 SLO 具名确认；本卡不自定生产合格阈值。

## 执行次序与后续修复决策

当前已加入 `scripts/rel-be-01-http-baseline.cjs`，用于**第一阶段 HTTP 到达率与延迟基线**。fixture JSON 放在仓库外，含 `baseUrl`、`users:[{id,token,vars}]`、`scenarios:[{name,weight,path,method?,body?,idempotent?}]`、`stages:[{seconds,rps}]`；路径/请求体可引用 `{{userId}}`、`{{idempotencyKey}}` 和用户 `vars`。运行前设置 `EASYHE_REL_BE_01_FIXTURE`、`EASYHE_REL_BE_01_CONFIRM_HOST`（必须精确等于 URL host）和可选 `EASYHE_REL_BE_01_OUT`，然后运行 `node scripts/rel-be-01-http-baseline.cjs`。输出只有聚合状态码/延迟，不保存令牌、请求体或响应体。目标必须是 HTTPS 或 localhost。启动前确认压测目标为隔离 staging，并从小流量逐级上调。

该驱动目前仅覆盖单次 HTTP 请求；**上传会话链、同键弱网重试、WebSocket、Redis/存储/Worker 故障注入、DB 对账和资源观测尚未实现**，不得用它单独签收 REL-BE-01 或宣称 2000 人容量。对涉及写入的场景须准备合法测试资源及外部只读对账。脚本运行时 `dropped` 或网络错误会令退出码非零；业务 4xx/5xx 原样统计，是否合格由场景预期和 QA 阈值决定。

1. QA/运维确认 staging 隔离、目标 SLO、样本分布、故障注入和清理窗口；BE 核对契约与固定数据生成方式。
2. 实现可复跑的负载驱动和只读对账，先用 10/100 会话验脚本、认证、错误分类及对账，再运行 500/1000/2000 会话阶梯；压测机本身不得先饱和。
3. 混合流量、共享 NAT、弱网原键重试、Redis 中断、存储变慢、Worker 停顿分别运行并恢复；故障期间与恢复期各留原始结果。
4. 以首个瓶颈和对账结果排序修复卡。若 local 上传的长事务占满 DB 连接，单独设计流租约与状态协调，保持跨 API 实例限流、会话独占、对象校验和失败恢复，再做修前/修后同拓扑 A/B；若锁等待集中在每日统计行，先核实是否为同一用户热点及真实业务上限，再考虑缩短事务或分散热点。不得直接放宽保护性限流或删除锁以换取吞吐。
5. 交付原始数据、采集脚本版本、清洗/统计方法、逐场景正确性结果、瓶颈排序、可支撑会话数及其**操作率和环境限定**。只有 QA/运维确认阈值后才可给容量签收；后续代码改造另卡、另证据。

验证状态：本文件为方案细化，未运行 staging 压测；脚本、原始结果、容量数字均 `BLOCKED` 于前置环境与数据。无 schema/API 变更，迁移和契约更新 N/A。

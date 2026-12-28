# REL 并发修复后续任务设计（2026-11-23，细化版）


当时状态（2026-11-23）：REL-BE-03 在本机独立数据库/Redis/对象目录复测发现打卡与上传热点；REL-BE-05 和 REL-BE-04 均已做本机改造，仍有各自有条件验收项，2000 混合容量未签收。非 Accepted。证据见 `rel-be-03-preliminary-baseline-20261123.md`、`rel-be-05-local-acceptance-20261123.md`、`rel-be-04-local-acceptance-20261123.md`。

编号说明：REL-BE-02 已用于共享 NAT 限流，REL-BE-03 已用于独立资源混合基线，REL-BE-04 已预留上传改造。用户草案编号与本仓执行编号映射如下，不覆盖旧卡。

| 用户草案 | 本仓执行编号 | 优先级 | 准入 |
| --- | --- | --- | --- |
| （已完成）共享 NAT 限流 | **REL-BE-02** | P0 | 已本机 Review（有条件） |
| 独立资源混合基线 | **REL-BE-03** | P0 | 独立 staging / 运维确认 SLO |
| 本地上传长事务 | **REL-BE-04** | P1 | REL-BE-03 证明 local 上传是连接/锁首瓶颈 |
| 同活动热点锁 | **REL-BE-05** | P1 | REL-BE-03 提供同活动锁等待图 |
| 异步恢复 | **REL-BE-06** | P1 | 独立 Redis/Worker；可与 04/05 准备并行 |
| 错误与弱网 | **REL-FEQA-01** | P2 | 错误码核对；本人签到只读能力（若产品需要） |

---

## 总判与执行顺序

```text
REL-BE-02（已修）→ REL-BE-03（测瓶颈）→ 按证据启动 04/05 → REL-BE-06 演练 → REL-FEQA-01
```

| 顺序 | 动作 | 停止条件 |
| --- | --- | --- |
| 1 | 保持 REL-BE-02：`HTTP_IP_RATE_LIMIT_PER_MINUTE` 默认 30000 + 会话 120 + 无效鉴权阻断 | 不得为提吞吐删会话限流或扫码限流 |
| 2 | REL-BE-03 独立资源混合阶梯 100→500→1000→2000 会话 | 无独立环境 → 容量结论 BLOCKED；04/05 **不进实现** |
| 3 | 若 local 上传长事务先打满连接/锁 → REL-BE-04 | 首瓶颈不是上传 → 04 记 N/A，保留现实现 |
| 4 | 若活动行 `FOR UPDATE` 等待占主导 → REL-BE-05 | 首瓶颈不是活动行 → 05 记 N/A |
| 5 | Worker/Redis/死信恢复演练 → REL-BE-06 | 未违反积压 SLO → 不调高 Worker 并发 |
| 6 | FE/QA 弱网与错误语义 → REL-FEQA-01 | 本人签到只读未补契约前，FE 不得用写请求冒充查询 |

最新证据的决策含义：`m8-be-04-baseline-run.json` 于 2026-11-23 记录 **8/8 域、45/45 Jest 用例 PASS**，覆盖并发正确性和恢复用例；它没有请求到达率、上传流持续时间、锁等待分布或连接池峰值。`rel-be-02` 的 2000 Feed A/B 只证明同 IP 限流误伤已在单路径本机实验中消除。因此 BE-04/05 的**触发条件仍未满足**；先补可复跑的定向基线，再选择实现卡。不得把“测试全绿”写成“上传/活动热点已测定”。

---

## REL-BE-03｜独立资源混合基线（执行门槛）

### 环境准入

| 项 | 要求 |
| --- | --- |
| 拓扑 | 独立 PostgreSQL / Redis / 存储卷（或运维 staging）；**禁止**与开发库共享后再做故障注入 |
| 进程 | ≥1 API + ≥1 Worker；记录副本数与 `DATABASE_URL` 连接池 |
| 会话 | 2000 合法脱敏账号；15 分钟 access 按窗口 `scripts/rel-be-01-renew.cjs` 续签（仅隔离库） |
| 驱动 | `scripts/rel-be-01-http-baseline.cjs`（HTTP 到达率）；上传链/WS/故障注入仍缺，须补齐或外挂工具 |
| 观测 | `pg_stat_activity`（active / idle in transaction / wait_event）、`pg_locks`、连接池、Redis、BullMQ 深度、`outbox_events` 最老年龄 |
| 报告口径 | **成功请求**单独 p95/p99；429/409/503 分场景计数；`dropped`/网络错误非零不得当 PASS |

执行前先给负载工具补三项能力：① 上传会话→流/分片→assemble/complete 的状态链、慢速可控字节源与断线；② 300 用户同活动提交及规则/生命周期交错的固定种子；③ 按本轮资源 ID 的只读 DB/对象对账。现有 `rel-be-01-http-baseline.cjs` 仅支持单次 HTTP 请求，不能代替以上链路。连接/锁采样按阶段关联请求窗口，使用 `pg_blocking_pids`、`wait_event_type/wait_event` 与 `pg_stat_activity`；输出聚合耗时和资源 ID，不记录用户正文、精确位置或凭证。

### 场景阶梯（每阶稳态 ≥5 min，预热 ≥30s）

| 阶段 | 会话数 | 流量 |
| --- | --- | --- |
| S0 | 10/100 | 脚本冒烟 + 对账 |
| S1 | 500 | 混合（见下表） |
| S2 | 1000 | 同上 |
| S3 | 2000 | 同上 |
| F1–F4 | 500+ | Redis 断 / Worker 停 / 存储慢 / 共享 NAT 扫码 |

起始占比（缺访问日志时标注为假设，并做 0.5×/1.5× 敏感度）：Feed 35% / 打卡 25% / 点赞评论 15% / 签到扫码 10% / 上传 10% / 其它读 5%。COS 与 local 上传**分列**，不可合并成同一「上传 QPS」。

### 对账清单（只读脚本）

- 打卡：`(user_id,idempotency_key)` 唯一；日额度不超；Outbox + 审计同行数
- 签到：`(session_id,user_id)` 唯一；进度 HTTP 与原始行一致
- 互动：点赞 `(submission_id,user_id)`；评论 `request_key` 不双写
- 上传：会话终态 ↔ 对象存在；无「200 但无 file 行」
- 投影：停流 + 清空队列后约定窗内与原始行一致；死信不静默增长

**Go**：首个瓶颈有证据图（资源名 + 指标峰值 + 用户症状）。**No-Go**：环境共享开发实例、压测机先饱和、或对账失败却宣称容量。

---

## REL-BE-04｜缩短 local 上传的 DB 连接占用（P1）

### 现状（代码真源）

- `UploadService.receiveLocal`：`timeout: 55000`、`maxWait: 2000` 的事务内持有：
  - `pg_try_advisory_xact_lock` 每用户 2 槽、全局 8 槽、会话槽
  - `upload_sessions … FOR UPDATE`
  - `StorageGateway.putLocalStream`（最长约 45s 读流）
- COS 直传不走该路径；`complete` 的 HEAD/seal/文件头及音视频探测在事务外，最终会话/文件/审计/Outbox 写入在短事务内。改造时必须处理外部对象与最终事务之间的竞态和孤儿候选
- 契约偏差：`putLocalStream` 同分片不同内容当前易表现为存储不可用（503），`video-contract.md` 期望 **409 CONFLICT**——改造前须先修并加回归，避免计入容量 5xx

### 修前实验（强制）

分开运行两种负载，避免保护性限流掩盖连接风险：A 组为 300 **同时上传尝试** + Feed/点赞/评论，核对最多 8 路被接纳、其余保护性 429；B 组先占满 8 条受控慢流，再持续发送短请求，量出其 DB 连接和尾延迟影响。COS 直传用单独的对照组，不计入 local 8 槽。各组在同拓扑、同样本和相同到达率下做修前/修后比较。分桶记录：

| 桶 | 指标 |
| --- | --- |
| 接纳流 | `idle in transaction` 峰值、流时长、连接占用 |
| 拒绝 | 429 率、错误码 |
| 旁路短请求 | 成功 p95/p99、5xx |
| 跨实例 | 两 API 合计槽 ≤8；单用户 ≤2 |

若首瓶颈不是上传长事务 → **本卡 N/A**，保留现实现。

### 改造设计（仅准入通过后）

**1. 迁移：`upload_stream_leases`（独立 Prisma 迁移 + `prisma/rollbacks/*.down.sql`）**

| 列 | 约束意图 |
| --- | --- |
| `lease_id` UUID PK | 随机世代；路径含此 id |
| `session_id` UUID + 仅 ACTIVE 的部分唯一索引 | 一会话至多一条活跃租约；已释放/过期记录不妨碍重试 |
| `owner_id` | 与会话 owner 一致 |
| `expires_at` | 有界续租；过期可清理 |
| `status` | ACTIVE / RELEASED / EXPIRED |
| `created_at` | 审计 |

领取：**短事务** → 锁容量闸（advisory 或闸表行）→ 清过期租约 → 计全局≤8 / 用户≤2 → 写租约 → 提交。流写入只碰 `…/lease_id/…` 临时对象，**不持 DB 事务**。

同一容量闸内计算全局/用户活跃且未过期租约，避免两实例都看到空槽后同时插入；续租只用短查询，续租失败须中断流。租约过期后旧写入者只能留下带旧 `lease_id` 的临时对象，不能发布。新迁移的部分唯一索引需写在 SQL 迁移并有隔离库校验，不能误用 Prisma 普通 `@@unique([sessionId])` 配合 RELEASED 历史行。

**2. 发布 / complete / cancel**

- 发布前：`FOR UPDATE` 会话 + 校验 `lease_id` 世代、PENDING、未过期、大小/MIME/哈希；`complete` 的预检与最终写事务都拒绝活动租约，避免 seal 到写入中的旧对象
- 原子 rename 到最终 key；rename 成功但元数据写入/DB 提交失败时要保留可重试或可清理的持久线索。清理先核对 DB 的 `files`、会话和租约引用，再删除孤儿 tmp；不能只凭文件年龄删除
- 视频分片：同号同哈希 → 成功；同号异哈希 → **409**（先修现有 503）
- `assemble`/`complete` 不得越过他人活动租约；取消与完成竞态仅一终态

**3. 故障注入矩阵**

断线、45s 读超时、领取后进程杀、rename 后退出、会话过期、重复分片、complete∥cancel、双实例抢槽。

**4. 回退**

停新流 → 等/杀在途租约 → 核对临时对象与 `files`；已确认对象不删；数据前向修复。代码回退可不立刻 down 迁移（空表可保留），有依赖时按 rollback 脚本隔离演练。

### 验收

| 项 | 判据 |
| --- | --- |
| 连接 | 接纳慢流期间无长期 `idle in transaction` 占连接 |
| 额度 | 全局 8 / 用户 2 / 跨实例不破 |
| 语义 | 幂等、409/429、对象级鉴权不退化 |
| 对账 | 无重复 file、无可验证失败的「成功」、无不可清理孤儿（约定窗） |
| 门禁 | migrate status、lint、build、`upload.api.e2e` + 新增故障/跨实例用例、契约更新 |

---

## REL-BE-05｜同活动打卡热点锁（P1）

### 现状锁顺序（必须统一，禁止只改一处 SQL）

| 路径 | 文件 | 当前顺序 |
| --- | --- | --- |
| 提交 | `checkin.service.ts` `create` | ① `activities FOR UPDATE` → ② makeup（如有）→ ③ daily_stats upsert + `FOR UPDATE` → ④ submission/version/files/audit/outbox |
| 删/恢复/作废 | `checkin-lifecycle.service.ts` | ① `checkin_submissions FOR UPDATE` → ② `activities FOR UPDATE` → ③ daily_stats `FOR UPDATE` |
| 规则编辑/结束 | activity 写路径 | 活动行独占锁（与提交互斥） |

`withDeadlockRetry`：仅 `40P01`/`40001`，默认 5 次、`40ms * attempt`；普通行锁等待不会触发重试。最新本机测试证明小规模正确性，并未采集 300 人同活动的等待图。

开放入群首次提交依赖活动行锁串行化 `activity_members` upsert——改为 `FOR SHARE` 时须另证成员 upsert 幂等与并发安全。

### 先测再改

| 实验 | 规模 | 记录 |
| --- | --- | --- |
| 同活动不同用户同时提交 | 300 | 活动行 vs 统计行 wait 分布；成功 p95/p99 |
| 同用户同日多键 | 按日上限 | 不超限；唯一键 |
| 同键同参 / 异参 | 并发 | 首次结果 / 409 |
| 规则编辑∥提交、结束∥提交 | 交错 | 规则版本与状态线性化 |
| 删除/恢复∥提交 | 交错 | 无丢更新 |

活动行不是首瓶颈 → **本卡 N/A**。

### 候选改造

- 提交对活动行改为 `FOR SHARE`（多用户提交并行；与活动 `FOR UPDATE` 互斥）
- **统一**生命周期与活动更新的锁顺序，避免：A 路径 submission→activity，B 路径 activity→submission 形成环
- 日额度仍仅由 `(activity_id,user_id,stat_date)` 行锁 + 有效提交计数决定
- 规则版本取提交事务内所见快照；原键首次结果在后续额度变化后仍可读

### 验收

原始行数、唯一键、日额度、规则版本、附件、审计、Outbox 全对账；无新增死锁/5xx；正确性失败 → **立即回退代码**，保留现事务。无 schema 时迁移 N/A。

---

## REL-BE-06｜异步积压、死信与进度恢复（P1）

### 不预先调高的硬顶

| Worker | 并发 | 调高前置 |
| --- | --- | --- |
| domain-events | BullMQ 配置为准 | 积压违反 SLO + 幂等已证 |
| notification | 1 | 同上 |
| export | 2 | 同上 |
| statistics-calibration | 1 | 同上 |

### 演练步骤

1. 停 Worker → 持续业务写 → 确认**原始行成功**、Outbox PENDING 堆积  
2. 恢复 Worker → 测追平耗时；`processed_events(event_id,consumer)` 与投影对账；重复投递不双写  
3. Redis 短断 → 扫码/全局限流 503（fail-closed），**此时 HTTP progress 也可能因全站限流依赖 Redis 而返回 503**；Redis 恢复后，发起人重连并立即调用鉴权 `GET …/progress`，从 PostgreSQL 原始行获得正确快照  
4. 人为投影失败 → `DEAD_LETTER`；隔离环境 `npm run outbox:replay -- <eventId>`；告警与处置记录  
5. 观测：最老 PENDING/FAILED 年龄、超时 `DISPATCHING`、BullMQ waiting/active/failed、死信增长率  

### 测试注意（本机已证实）

`test/outbox.integration.spec.ts` 与其它套件共用数据库/Redis 或长驻 Worker 时会发生环境争抢（曾出现进度信号超时、`retryCount` 与用例内 `OUTBOX_MAX_ATTEMPTS=2` 不一致）；Jest 使用 `--runInBand`，仍需隔离 Redis DB/前缀并停止会抢同一队列的 Worker。隔离单跑 5/5 PASS。REL-BE-06 故障演练须使用独立 Redis 实例，不能中断共享开发 Redis。

---

## REL-FEQA-01｜错误语义与弱网（P2）

| 情况 | 客户端策略 |
| --- | --- |
| 429 上传槽满 / 扫码限流 | 提示稍后重试；退避 |
| 503 依赖不可用 | 提示暂不可用；有界重试 |
| 历史条件：网络超时（结果未知） | 打卡/评论/上传创建/一键签到：原 `Idempotency-Key` + 同参；点赞：同 PUT/DELETE；现行：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |
| 日额度 409 | **不**自动重试 |
| 历史条件：`SIGNIN_TOKEN_CONSUMED` | 明确冲突；**禁止**再签到冒充查询；现行：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |
| WS 断线 | 发起人立即 GET progress；展示轮询 5–10s |

缺口：成员侧「本人是否已签」只读接口未实现（`/progress` 仅发起人）。产品若要求先查再展示，BE 先补契约 + 对象级鉴权测试，再 FE。

真机：共享 NAT、连点、断线、超时原键重试、码过期/已用、撤权。

---

## 本机验证结论（2026-11-23 本轮复跑）

> 下列为**正确性/回归**证据，**不是** 2000 人生产容量签收。容量仍 BLOCKED 于 REL-BE-03 独立环境。

| 命令 | 结论 | 摘要 |
| --- | --- | --- |
| `npx jest test/environment.spec.ts test/auth.integration.spec.ts test/prelaunch-security.spec.ts test/checkin-interaction.integration.spec.ts --runInBand` | **PASS** | 4 套件 / 28 用例；含 IP 限流默认 30000、鉴权、点赞评论幂等并发 |
| 历史条件：`npx jest test/checkin.integration.spec.ts test/signin.integration.spec.ts test/signin-scan-rate.integration.spec.ts test/upload.api.e2e.spec.ts test/outbox-relay.spec.ts --runInBand` | **PASS** | 打卡日限并发、签到去重、扫码限流、上传 8/8、relay；现行：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |
| `npx jest test/outbox.integration.spec.ts --runInBand`（隔离） | **PASS** | 5/5；与多套件混跑曾 FAIL（环境争抢，非本卡功能回退） |
| 历史条件：`npx jest test/checkin-lifecycle.integration.spec.ts test/makeup.integration.spec.ts test/signin-progress.gateway.e2e.spec.ts --runInBand` | **PASS** | 10/10；现行：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |
| `npm run integrate:m8-be-04` | **PASS** | 8/8 域 BASELINE_OK；结果写入 `docs/m8-be-04-baseline-run.json` |

| 已证实 | 未证实 / BLOCKED |
| --- | --- |
| 幂等与唯一约束在 Jest 并发下正确 | 2000 混合写路径生产 p95/p99 |
| REL-BE-02 限流配置与单测 | 独立资源下上传慢流是否首瓶颈 |
| Outbox 幂等/死信在隔离下正确 | Worker 积压恢复 SLO |
| 上传会话批次并发正确性 | 跨多 API 实例槽位与租约 |

历史 2000 Feed A/B（REL-BE-01/02）：修前 120×200+1880×429；修后 2000×200 / 0×429（本机单路径空 Feed）——见 `rel-be-02-shared-ip-rate-limit-20261123.md`。

---

## 交付状态与停止规则

- 本文件是**细化设计 + 本机正确性结论**；不含生产容量数字、不含未准入的代码改造。
- REL-BE-03 未拿到独立环境与瓶颈证据前，**禁止**实现 BE-04/05 性能优化；允许先补压测驱动、对账脚本、409 分片冲突回归、锁顺序注释。
- 每张 BE 卡：独立迁移（如有）+ 回滚说明 + 契约 + 任务卡状态；只有 QA/PM 可标 Accepted。
- 不得用放宽限流、删除行锁、或把 429 改成 200 来「通过」压测。

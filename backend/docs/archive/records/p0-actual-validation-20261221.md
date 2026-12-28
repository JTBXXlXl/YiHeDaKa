# P0 核心路径与高风险候选：实际执行记录


记录时间：2026-12-21，Asia/Shanghai，以本机执行日志为准。

被测基线：`a890c6618cea5b81eceb9340bbcc355045f54ebf` 加工作区已有未提交变更。不是纯提交版本，也不是线上构建。未修改生产源码、既有测试或真实 `.env`，未提交、发布或部署。

## 结论

- 原先 5 条失败均由数据库前置连接失败造成；测试体未执行，不能认定产品 FAIL。本轮在隔离 PostgreSQL 上重跑，5 条全部通过。
- 本轮既有核心集成、安全与补充测试：64 + 35 + 5 = 104 条通过。
- 加上前轮已通过的 38 条，按测试文件及完整名称去重、采用最新结果：146 条不同测试，142 PASS、4 FAIL、0 pending。不是原设计用例覆盖率，也不是完整项目测试总量。
- 新增定向测试的 4 条失败断言对应 3 类缺陷：导出重叠执行删除成功对象、Outbox 迟到失败写入覆盖已消费状态、限流 Redis 客户端终止后不自动恢复。三轮均出现相同失败。
- 这些是受控条件下执行真实实现得到的结果；不等于已在生产复现，也不证明远程攻击者可触发。

## 环境与隔离

| 项目 | 实际情况 |
| --- | --- |
| Node / npm | v24.14.0 / 11.9.0 |
| PostgreSQL | 新建临时容器 `easyhe-qa-p0-pg-20261221`，postgres:17-alpine；宿主仅绑定 127.0.0.1:56436 |
| Redis | 新建临时容器 `easyhe-qa-p0-redis-20261221`，redis:7.4-alpine；宿主仅绑定 127.0.0.1:56437 |
| 数据库 | 主测试库 easyhe_qa；预发布安全套件使用符合其保护规则的 easyhe_prelaunch_000000000001 测试克隆 |
| 迁移 | 在空的 easyhe_qa 执行 prisma migrate deploy，成功；未使用 db push 替代迁移验证 |
| 配置 | 显式设置测试 DATABASE_URL、Redis 端口；DOTENV_CONFIG_PATH 指向不存在的测试路径，避免加载真实 .env |
| 外部能力 | 微信身份/内容安全等按既有测试使用桩；文件使用本地实际文件系统；Outbox、导出既有集成包含真实 BullMQ/Redis |
| 清理 | 夹具按套件 afterAll 清理；临时容器在取证后停止并由 --rm 删除。清理结果另见 cleanup.log |

启动 Docker Desktop 后，原有容器也可能因自身 restart 策略启动；本轮测试明确使用新端口、新容器及新库，不对原有容器实施故障或清理。

## 原先 5 条失败的分类

| 原失败测试 | 原因与证据 | 分类 | 本轮结果 |
| --- | --- | --- | --- |
| auth API：login and refresh return AuthTokens envelopes matching the FE contract | beforeAll 第 74 行连接 127.0.0.1:59998 失败，未到业务断言 | 环境前置失败；测试编排错误 | PASS |
| auth API：refreshes when only the access token has expired | 同上 | 同上 | PASS |
| auth API：logout returns user envelope and rejects old access and refresh | 同上 | 同上 | PASS |
| auth API：maps missing auth, bad refresh, and invalid bodies to stable error envelopes | 同上 | 同上 | PASS |
| IDOR HTTP：returns 403 without auth and 404 RESOURCE_NOT_FOUND for outsider or forged group id | beforeAll 第 59 行连接同一保护性空端口失败 | 环境前置失败；测试编排错误 | PASS |

编排责任：前轮将两个依赖 PostgreSQL 的套件误选入无数据库测试组，主动设置保护性空端口。原始 Jest 结果保留，不篡改历史；业务执行状态应解释为 BLOCKED，而不是已发现 5 个产品缺陷。

测试健壮性问题：上述两个套件的 afterAll 在初始化失败后仍尝试访问数据库，产生额外清理报错。这是辅助测试问题，不能将其计作额外产品缺陷；本轮未修改既有测试。

## 实际运行结果

| 运行文件 | 范围 | 结果 | 证据 |
| --- | --- | --- | --- |
| baseline.json | 前轮 10 个套件 | 38 PASS / 5 前置连接失败 | ../tmp/p0-validation-run-001/baseline.json |
| core-integration.json | 11 个套件：认证/API、IDOR、打卡、生命周期、计划、群管理/解散、导出、Outbox | 64 PASS | ../tmp/p0-validation-run-001/core-integration.json |
| additional-p0.json | 6 个套件：完成事实、注销、成员开放规则、文件访问与媒体策略 | 35 PASS | ../tmp/p0-validation-run-001/additional-p0.json |
| security-integration.json | 文件审核/授权与 Redis 原子限流、到期、故障拒绝 | 5 PASS | ../tmp/p0-validation-run-001/security-integration.json |
| risk-reproduction.json | 新增受控缺陷复现，第 1 轮 | 4 FAIL | ../tmp/p0-validation-run-001/risk-reproduction.json |
| risk-confirmation.json | 同一缺陷集第 2 轮；含 open-handle 检查 | 4 FAIL，相同断言 | ../tmp/p0-validation-run-001/risk-confirmation.json |
| risk-final.json | 最终测试版本，第 3 轮；含 open-handle 检查 | 4 FAIL，相同断言 | ../tmp/p0-validation-run-001/risk-final.json |
| execution-summary.json | 按文件和测试完整名去重，保留最新结果 | 142 PASS / 4 FAIL | ../tmp/p0-validation-run-001/execution-summary.json |

通过范围包括：空内容拒绝、幂等键边界、Outbox 写入失败回滚、同日额度/重试竞争、删除恢复竞争及额度保护、三会话上限/刷新重放、计划竞争绑定、群管理与解散、对象级越权、导出读取/过期/重试与真实队列投递、重复消费和未知版本死信等。每项精确测试名见 execution-summary.json。

历史验收原文：部分测试聚合多个断言，不能将“一条 Jest 测试”与“一条设计用例”直接等同。Outbox 既有套件包含两个遗留签到信号回归，其通过不表示重新启用或验收 SIGNIN 产品。

现行对应行为：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。


## 已复现缺陷

### EX-V01：重叠生成删除已成功导出对象

| 项目 | 实际记录 |
| --- | --- |
| 建议级别 | P0 验证/修复优先级；高影响可靠性缺陷，非已证实远程利用漏洞 |
| 触发条件 | 同一任务处于 PROCESSING，两执行重叠；第二执行在第一执行提交成功后完成上传 |
| 复现步骤 | 用真实 ExportService 创建任务；设置处理中以模拟恢复中的任务；两个真实 ExportWorker 同时处理；仅在 putExport 外增加执行屏障；A/B 均到上传点后放行 A；数据库确认 A 为 SUCCEEDED 后放行 B |
| 真实依赖 | PostgreSQL、ExcelJS 实际生成、StorageGateway 实际落盘；创建时 enqueue 用桩，未通过两个真实 BullMQ Worker 制造 stalled 重投 |
| 预期 | SUCCEEDED 任务所指向的文件保持存在且可读取 |
| 实际 | uploads=2，status=SUCCEEDED，objectExists=false；三轮同样失败 |
| HTTP/业务码 | Worker 内部调用，不适用；未将其报告为实际 HTTP 下载错误 |
| 根因 | PROCESSING 可再次执行；对象键固定为 exports/<jobId>.xlsx；终态条件更新为零后，失败竞争者删除共享对象键 |
| 影响 | 成功任务文件丢失，下载失败；内容覆盖也存在风险，但本轮直接断言的是对象被删 |
| 修复建议 | 任务执行租约/fencing；每次尝试独立对象键；以状态及执行身份原子发布；补偿仅删除本次拥有的对象 |
| 验证用例 | EX-22；新增测试第一个 it；修复后保留重叠、取消、上传后 DB 失败与普通成功回归 |

### IF-V01：迟到失败写入使 PUBLISHED 倒退

| 项目 | 实际记录 |
| --- | --- |
| 建议级别 | P0 验证/修复优先级；高影响一致性缺陷 |
| Consumer 分支步骤 | 创建真实 Noop 事件，调用真实消费者完成事务；随后注入耗尽尝试的迟到 onFailed 回调 |
| Consumer 实际 | processed_events=1，Outbox 却由 PUBLISHED 变为 DEAD_LETTER；三轮一致 |
| Relay 分支步骤 | 创建真实事件；queue.add 适配器先执行真实消费事务，再模拟发布确认丢失抛错；进入真实 Relay catch |
| Relay 实际 | processed_events=1，Outbox 却变为 FAILED；三轮一致 |
| 真实依赖与边界 | PostgreSQL 与生产消费者/Relay 逻辑真实；回调和发布丢确认顺序由测试注入，不等于已复现 BullMQ 自然调度下的完整崩溃链 |
| 预期 | 已提交消费的成功状态不被旧失败尝试覆盖 |
| HTTP/业务码 | 后台调用，不适用；业务 Noop 不产生其他业务副作用 |
| 根因 | 失败更新按事件 ID 写入，缺少成功状态保护与尝试版本/fencing；未联合核对已提交去重结果 |
| 影响 | 错误失败/死信状态、误告警、人工重放风险；去重仍存在，不能据此断言已发生重复业务副作用 |
| 修复建议 | 条件更新与尝试版本；成功消费状态保护；对已提交去重进行一致性恢复；失败回调不能覆盖新执行状态 |
| 验证用例 | IF-16；新增测试第二、三个 it；修复后补真实多进程丢确认/迟到回调复验 |

### IF-V02：Redis 恢复后限流连接仍终止

| 项目 | 实际记录 |
| --- | --- |
| 建议级别 | P0 验证/修复优先级；高影响可用性缺陷 |
| 复现步骤 | 创建 TCP 代理转发至独立真实 Redis；限流首次 increment 成功；关闭代理和连接直至 limiter 客户端状态为 end；重启相同代理端口；新客户端 PING=PONG；再等待 1.5 秒并使用原 limiter 调用 increment |
| 预期 | 依赖恢复后原服务实例能重新执行限流，不要求人工重启 |
| 实际 | upstream=PONG，原客户端 redisStatus=end，recovered=false，code=SERVICE_UNAVAILABLE；三轮一致 |
| HTTP边界 | 实际执行的是 RedisThrottlerStorage，返回 AppException；生产配置映射为 503，但本故障未通过完整 HTTP 请求链重放 |
| 根因 | retryStrategy 在两次后返回 null，连接进入终态；业务调用未显式重建或连接恢复 |
| 影响 | Redis 短故障可能变为该 API 实例持续拒绝请求；正常原子限流和 fail-closed 测试通过不消除这一恢复缺陷 |
| 修复建议 | 保留单请求有界超时，同时允许后台持续重连或安全重建客户端；增加连接终态告警与恢复回归 |
| 验证用例 | IF-23；新增测试第四个 it；修复后补完整 API、持续故障、反复故障和多实例恢复 |

## 测试代码与质量检查

新增 `test/p0-risk-reproduction.integration.spec.ts`，只验证安全不变量，未修复生产实现。该套件预期在当前缺陷版本上 FAIL，不应将断言改为接受错误结果。

为防误连，必须显式设置 EASYHE_P0_ISOLATED=1，且目标主机为 127.0.0.1、数据库名为 easyhe_qa；保护不满足时在连接前失败，清理阶段不访问数据库。

- 新增测试 ESLint：最终通过；初版出现的 3 个 require-await 问题已仅在新增测试中修正。
- TypeScript 全项目 `tsc --noEmit --incremental false`：通过。
- 首次定向运行及既有 prelaunch 套件曾出现 Jest 退出前异步句柄提示；第二次定向运行加 detectOpenHandles 后未报告遗留句柄。该提示单独保留，不算产品缺陷，也不隐去测试结果。
- 补充保护性清理改动后最终确认：risk-final.json 中 4 条相同断言失败；新增测试 ESLint 与全项目 TypeScript 最终检查退出码均为 0。
- 清理已完成：两个指定临时容器停止后由 --rm 删除，docker ps -a 按两个名称查询无残留；未停止或删除原有项目容器。见 cleanup.log。
- source-manifest.json 记录被调查实现及新增测试的 SHA-256，便于区分提交基线与已有工作区变更。

## 未执行或尚未完成的验证

| 范围 | 状态 | 具体原因/最小下一步 |
| --- | --- | --- |
| 微信内容安全/通知/登录 live | BLOCKED（本轮环境） | 未建立独立 live 测试账号、回调链路及可控数据；未读取真实 .env 或调用线上能力；需专用联调资源 |
| COS/OSS 签链、上传部分成功、对象版本 | BLOCKED（本轮环境） | 本轮只有本地存储隔离；需专用私有桶和测试角色，不能用 local 结果代替云存储 |
| 生产代理 XFF 与 NAT 60000 容量 | BLOCKED（拓扑/验收条件） | 未取得正式代理链、直连限制和容量 SLO；本地原子限流通过不等于生产容量或绕过测试通过 |
| 导出真实 stalled 重投、Outbox 多进程崩溃链 | NOT_RUN | 已完成真实实现+受控屏障复现；还需独立 API/Worker 进程、锁失效与确认丢失网络场景 |
| 百万行、500MiB、磁盘耗尽与长时间积压 | NOT_RUN | 本轮优先最小正确性与故障复现，尚无容量预算和专用资源限制 |
| 已确认缺陷修复后回归 | NOT_RUN | 用户本轮授权为验证与记录；生产实现尚未修改，不宣称修复完成 |
| 全路由覆盖/全套测试 | NOT_RUN | 当前为风险优先执行集，不是全部设计用例、全仓全部测试或线上验收 |

## 重跑方式

所有端口仅为本次临时容器端口，容器清理后必须重新获取，不能照抄连接到其他环境。

```powershell
$env:NODE_ENV='test'
$env:DOTENV_CONFIG_PATH='tmp/p0-validation-run-001/no-dotenv'
$env:DATABASE_URL='postgresql://qa@127.0.0.1:<隔离PG端口>/easyhe_qa?schema=public'
$env:REDIS_HOST='127.0.0.1'
$env:REDIS_PORT='<隔离Redis端口>'
$env:REDIS_DB='0'
$env:REDIS_PASSWORD=''
$env:EASYHE_P0_ISOLATED='1'
node node_modules/jest/bin/jest.js --runInBand --runTestsByPath test/p0-risk-reproduction.integration.spec.ts --detectOpenHandles
```

完整执行测试名、逐测试状态与原始失败断言保存在 `tmp/p0-validation-run-001/`。不以本记录替代 PM/QA Accepted 或发布批准。

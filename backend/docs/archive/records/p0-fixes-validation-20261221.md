# P0-FIX-20261221：三个已复现缺陷修复与回归


当时状态（2026-12-21）：本机实现及风险优先回归通过，待 QA/业务验收；非 Accepted。未提交、未部署。

历史依据：[实际验证记录](p0-actual-validation-20261221.md)。历史失败证据保留在 `tmp/p0-validation-run-001/`，本轮证据独立保存于 `tmp/p0-fix-run-001/`，没有覆盖原始失败结果。

## 修复与结果

| 缺陷 | 修改 | 验证结果 |
| --- | --- | --- |
| EX-V01：重叠生成误删成功导出 | StorageGateway 每次 putExport 生成独立 `exports/{jobId}/{attemptId}.xlsx`。沿用 Worker 的 PROCESSING 条件发布，竞争失败或取消仅清理该执行自己的对象 | 两执行均上传，键不同；成功对象存在，竞争者对象删除。取消上传无成功审计、无残留对象。旧/新路径均可读取并删除 |
| IF-V01：迟到失败覆盖成功状态 | Consumer 非终态/耗尽失败回调、Relay 发布失败与 failed Job 恢复均使用原子 updateMany 排除 PUBLISHED；未命中时不记录误导性的失败/死信日志；completed 恢复清除旧错误码 | 耗尽回调、非终态回调、发布丢确认及旧 failed Job 恢复后均保持 PUBLISHED；消费去重保留；成功记录不写入迟到错误元数据 |
| IF-V02：Redis 恢复后限流仍终止 | Redis 后台持续重连，退避上限 2 秒；保留 maxRetriesPerRequest=1、connectTimeout=2 秒、commandTimeout=2 秒及 fail-closed | 超过原两次重试预算的故障期间返回 SERVICE_UNAVAILABLE/503；相同客户端在 Redis 恢复后变为 ready，increment 成功，无需重启 |

没有增加数据库字段或迁移。导出修复保证对象归属和结果发布正确性，不声称完全消除重复计算；全局执行租约/大规模资源治理不在本次实现范围。

## 触达文件

| 范围 | 文件 |
| --- | --- |
| 生产实现 | src/modules/file/storage.gateway.ts；src/infrastructure/outbox/domain-event.processor.ts；src/infrastructure/outbox/outbox-relay.service.ts；src/common/http/redis-throttler.storage.ts |
| 回归测试 | test/p0-risk-reproduction.integration.spec.ts；test/storage.gateway.spec.ts；test/outbox-relay.spec.ts；test/export.integration.spec.ts |
| 离线迁移兼容 | scripts/oss-local-migration.cjs；scripts/oss-local-migration.test.cjs |
| 契约/索引 | docs/export-contract.md；docs/outbox-contract.md；docs/api-contract.md 仅追加本轮索引；本记录 |

新路径只增加 UUID 子目录白名单，保留旧路径，不开放任意路径。COS 上传保持 private ACL；授权、手机号确认、短链接 TTL 和任务到期规则未放宽。离线迁移清单同时覆盖新旧键，避免迁移时遗漏仍有效导出。

## 隔离环境

- Node v24.14.0；新建 PostgreSQL 17 与 Redis 7.4 临时容器，分别为 `easyhe-qa-p0-fix-pg-20261221`、`easyhe-qa-p0-fix-redis-20261221`，仅发布到 127.0.0.1。
- PostgreSQL 端口 64732、Redis 端口 64733，仅本次执行有效；主库 easyhe_qa，安全套件使用 easyhe_prelaunch_000000000002 测试克隆。
- 全新主库执行 `prisma migrate deploy` 成功。既有业务库及容器不承担故障注入。
- DOTENV_CONFIG_PATH 指向不存在的测试路径；显式传入隔离端口和测试配置，不读取真实 .env。
- PostgreSQL、Redis、BullMQ、本地文件实际运行。微信身份/内容安全等使用既有桩；COS SDK 契约测试使用桩，不代表 live 云存储验收。

## 实际检查与测试

| 执行项 | 实际结果 | 证据 |
| --- | --- | --- |
| 触达 TS 文件 ESLint | PASS | lint-final.log |
| npm run build | PASS，含 Prisma generate 和生产 TS 编译 | build.log |
| 全项目 tsc --noEmit --incremental false | PASS | typecheck-final.log |
| 触达 TS/CJS 文件 Prettier check | PASS | format-check.log |
| 全仓 npm run lint | FAIL：18 条错误，均位于本轮未修改的既有测试文件 | lint-full.log；preservation-check.json |
| 首轮定向：复现＋存储＋Relay | 3 套件，21 PASS | targeted.json |
| 较大 P0 回归首轮 | 24 套件，132 PASS、1 FAIL；失败为仍断言旧对象键格式的测试 | p0-regression.json |
| 最终定向：8 个风险/相邻场景＋存储＋Relay＋导出全套 | 4 套件，36 PASS | targeted-final.json |
| 安全回归 | 5 PASS | security-regression.json |
| 离线迁移脚本 node:test | 4 PASS，含新旧导出清单/引用兼容 | migration-script-tests.log |
| 当前所选 Jest 测试按文件及完整名称去重、保留最新结果 | 28 套件，160 PASS、0 FAIL、0 pending | execution-summary.json |

160 是所选 Jest 测试数；另有 4 条 node:test，不是设计用例覆盖率或全仓测试总量。前一轮的 4 个失败安全不变量现已通过，另补取消、旧键兼容、非终态迟到失败与 failed Job 恢复回归。

Redis 复现测试调整的是故障维持条件：从“等待旧客户端 end”改为“end 或超过原重试预算”，保留必须恢复的断言，并增加故障期间 503 断言。旧实现仍不满足恢复要求；没有把失败结果改成预期正确。

首轮遗漏了导出集成测试中的旧对象键正则，导致 1 条测试契约失败；只更新对象键归属/格式断言，后续下载、Excel 内容、审计及到期断言继续执行并通过。原失败 JSON 没有删除或改写；没有重复执行未变化且已通过的全部套件来增加测试计数。

安全套件使用 detectOpenHandles 后报告一个 ioredis Command 的短时 Timeout（故障拒绝用例），进程最终退出 0。此前安全套件也曾出现退出前句柄提示；本轮保留诊断，不宣称零句柄，也不把该提示计作功能测试通过之外的额外产品结论。

## 全仓 lint 与未提交改动保护

全仓 18 条错误分布：auth.api.e2e 8 条、checkin-content.policy 5 条、checkin-lifecycle.integration 1 条、group-dissolve-checkin.integration 2 条、plan.integration 1 条、target-progress-calendar.integration 1 条。它们主要为 no-unsafe-assignment、no-unsafe-argument、no-unsafe-enum-comparison。本轮没有修改这些文件，不为清除存量告警覆盖用户工作。

修改前保存了 106 个已有修改/未跟踪文件的内容哈希。允许变化的已有内容仅为：

- docs/api-contract.md：追加本轮索引；原始字节前缀保持一致。
- test/p0-risk-reproduction.integration.spec.ts：按本轮授权强化复现及相邻回归；保留安全不变量。

其他已有改动按哈希核对，结果见 preservation-check.json；本轮未执行 git add、commit、push、部署或重置。

最终核对：106 个已有文件中，仅上述两项按授权变化，unexpected=[]；API 原始字节前缀和 HEAD 均保持一致。本轮两个临时容器已停止并通过 --rm 删除，按名称查询无残留；原有容器未停止或删除，见 cleanup.log。

## 剩余限制与阻塞

| 项目 | 状态/原因 |
| --- | --- |
| 全仓 lint 全绿 | 未达到；18 条既有测试错误，触达文件 lint 已通过 |
| 微信 live、COS/OSS 实际上传与权限 | BLOCKED：本轮未建立独立 live 账号/回调/私有桶/IAM 测试资源。新 exports 层级的真实云策略及生命周期仍需验证 |
| 正式代理链、共享 NAT 60000 容量 | BLOCKED：没有正式拓扑、直连限制及容量 SLO；不能用本地限流通过替代 |
| 真实多进程 stalled 重投与崩溃链 | NOT_RUN：当前使用真实实现/DB/文件与受控屏障，未执行完整多进程网络故障链 |
| 大文件、磁盘耗尽、长期重试风暴 | NOT_RUN：未执行专用容量与长时间稳定性测试 |
| 全 HTTP 链的长故障恢复 | NOT_RUN：已测真实限流存储与既有安全测试，长故障恢复复现直接调用基础设施服务 |
| 历史受损任务/误死信 | 未批量修复；代码防止新状态倒退，不自动恢复历史缺失文件或重放死信。若真实环境有对应数据，需独立对账与审批处理 |
| 降级兼容 | 新版本读取新旧键；降级旧版本本地读取器前需保留新键支持或等待新键任务到期清理 |
| 发布与业务验收 | 未执行；用户明确要求不提交、不部署 |

## 重跑入口

临时容器删除后须重新创建并获取端口；不要直接使用旧端口。

```powershell
$env:NODE_ENV='test'
$env:DOTENV_CONFIG_PATH='tmp/p0-fix-run-001/no-dotenv'
$env:DATABASE_URL='postgresql://qa@127.0.0.1:<隔离PG端口>/easyhe_qa?schema=public'
$env:REDIS_HOST='127.0.0.1'
$env:REDIS_PORT='<隔离Redis端口>'
$env:REDIS_DB='0'
$env:REDIS_PASSWORD=''
$env:EASYHE_P0_ISOLATED='1'
node node_modules/jest/bin/jest.js --runInBand --runTestsByPath test/p0-risk-reproduction.integration.spec.ts test/outbox-relay.spec.ts test/storage.gateway.spec.ts test/export.integration.spec.ts --detectOpenHandles
node --test scripts/oss-local-migration.test.cjs
```

源文件哈希、逐测试结果、原始日志与容器清理结果分别见 source-manifest.json、execution-summary.json、同目录日志与 cleanup.log。

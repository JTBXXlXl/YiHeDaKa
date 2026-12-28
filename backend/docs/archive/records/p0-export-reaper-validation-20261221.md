# 导出孤儿对象回收修复与实际验证


日期：2026-12-21，Asia/Shanghai。状态：实现与本机验证通过，待 QA/业务验收；非 Accepted。保留现有未提交改动，未提交、未部署。

历史失败依据：[多进程故障链](p0-multiprocess-validation-20261221.md) 的 MP-EXP-02 / MP-V01。旧失败证据不删除、不改写；本轮证据为 `tmp/p0-export-reaper-baseline-001/` 与 `tmp/mp-2de924c0/`。

## 修复

| 环节 | 实现与保护条件 |
| --- | --- |
| 上传前登记 | 新增 export_objects，先提交执行 ID、精确对象键与租约，再上传；强杀不再丢失旧对象引用 |
| 在途保护 | 90 秒租约，每 10 秒续租；使用 PostgreSQL 时钟。上传尚未返回时，即使任务取消或其他执行获胜，仍保留有效上传租约 |
| 成功发布 | 任务行锁与对象状态条件更新协调；仅 UPLOADING 且租约未失效的执行可发布，任务、对象状态与成功审计同事务提交 |
| 回收保护 | 先锁任务、再锁对象；当前任务引用的对象始终跳过，有效租约对象跳过；过期对象先变为 CLEANUP_PENDING，阻止迟到发布，再在短事务之外删除 |
| 失败恢复 | 删除失败保留记录、错误类型与重试时间；约 60 秒后可重试。单项失败不阻止其他对象推进 |
| 迟到写入 | 删除后保留清理标记，每小时再次删除该废弃键，避免远端超时/强杀后的迟到写入重新变成无记录对象 |
| 租约失效 | 失效执行不能续租或发布；若任务仍 PROCESSING，则抛技术错误进入队列重试，不把未完成任务错误确认为 completed |
| 原有过期规则 | 成功对象仍按任务 24 小时到期清理；既有旧格式文件继续兼容 |

后台协调任务每分钟有界扫描最多 100 个候选；上传租约与删除租约分别管理，存储 I/O 不持有长数据库事务。日志仅含意图/任务 ID、错误类型等诊断信息，不记录正文、手机号或签名 URL。

“在途保护”指仍持有效租约的合法执行。租约失效的执行会被撤销发布资格；即使后来完成写入，也只能进入废弃对象的重复清理路径。不是删除一个仍可合法发布的对象后再接受它的结果。

## 迁移与兼容

- 新增 `prisma/migrations/20261221095800_export_object_intents/migration.sql`，不重写历史迁移。已有被任务引用的文件回填为 PUBLISHED 保护记录。
- 隔离回滚脚本为 `prisma/rollbacks/20261221095800_export_object_intents.down.sql`；存在 UPLOADING 或保留的 CLEANUP_PENDING 意图时拒绝丢弃恢复信息。生产优先前向修复，不为回滚随意删除清理标记。
- 应先应用迁移，再更新所有 Worker。旧 Worker 或历史未登记对象不能由新增意图表自动识别，需要独立盘点。
- ExportJob 的 HTTP 字段、权限、手机号确认、审计和短链接规则不变；新增意图表不通过列表接口暴露。
- 清理标记按任务生命周期保留；未来任务硬删除/归档必须评估未完成恢复记录，不能把普通任务清表视作对象回收。

## 实际检查结果

| 检查 | 实际结果 | 证据 |
| --- | --- | --- |
| 全仓 npm run lint | PASS | lint-full.log |
| 最终 npm run build | PASS，包含 Prisma generate 与生产 TS 编译 | build-final.log |
| 全项目测试类型检查 | PASS | typecheck-final.log |
| 触达文件格式检查 | PASS | format.log |
| 定向测试 | 4 套件、39 PASS | targeted.json |
| P0 主回归 | 30 套件、167 PASS | p0-regression.json |
| 安全回归 | 5 PASS，detectOpenHandles 未报告遗留句柄 | security.json / .log |
| 当前所选 Jest 去重结果 | 31 套件、172 PASS、0 FAIL、0 pending | execution-summary.json |
| 全新库迁移状态 | 86 个迁移，up to date | migration-status.log |
| 有历史成功记录的升级 SQL | PASS，正确保护性回填对象引用 | upgrade-result.json；upgrade-new-migration.log |
| 回滚保护 | 活跃意图阻止回滚且表仍存在；仅在隔离夹具清除后回滚成功 | upgrade-rollback-rejected.log；upgrade-isolated-rollback.log |

新增 7 条真实 PostgreSQL/本地存储测试覆盖：上传前意图持久化、取消后在途续租保护、错误清理元数据下保护当前引用、失效执行禁止续租与发布、删除失败/迟到写入、双回收器与不同成功执行并发、租约丢失后重试。

删除失败和迟到写入测试通过调整测试记录的到期时间触发重试，不宣称实际等待了 60 秒/1 小时；真实多进程检查则使用默认实际租约与定时协调，没有手动改意图时间或删除对象来制造通过。

172 是所选 Jest 测试数，不是全仓测试总数或设计用例覆盖率，定向测试与大回归重叠不重复计数。

## 完整多进程故障链

最终运行 ID：mp-2de924c0。完整 API/Worker 独立进程、实际 PostgreSQL/Redis/BullMQ/本地文件；BullMQ 默认锁与 stalled 扫描仍为 30 秒，Outbox 测试租约为 2 秒。

| 检查ID | 场景 | 真实结果 |
| --- | --- | --- |
| MP-EXP-00 | 上传待发布期间持续续租，并通过真实 BullMQ 执行回收任务 | PASS：租约延长，未发布的在途文件保留，意图仍 UPLOADING |
| MP-EXP-01 | 上传完成、成功事务前强杀 Worker | PASS：真实 stalled 重投成功；成功文件存在，成功审计 1 条 |
| MP-EXP-02 | 等待崩溃执行的租约到期与后台回收 | PASS：旧文件与 metadata 删除，lastDeletedAt 记录存在；持续确认成功文件未被删 |
| MP-EXP-03 | DB 已成功、队列未确认时强杀 | PASS：同对象键保留，无重复成功审计 |
| MP-OB-01 | 领取后、发布前崩溃 | PASS：租约恢复后消费成功 |
| MP-OB-02 | 消费事务中途崩溃 | PASS：去重与投影回滚后重投，结果正确 |
| MP-OB-03 | 消费提交后、队列确认前崩溃 | PASS：duplicate=true，投影不重复累计 |
| MP-REDIS-01/02 | 两轮 Redis 停止与同端口恢复 | 两项 PASS：原 API PID 19864 保持，503/SERVICE_UNAVAILABLE → 200 |
| MP-API-01 | 故障后实际导出并下载 Excel | PASS：创建 201、下载 200，Excel 提交数=3 |

共 10 项，10 PASS、0 FAIL、无未执行项；脚本退出 0。旧版 9 项故障链保留，另增加了原生队列驱动的在途保护检查，没有把孤儿残留改为可接受结果。

真实强杀至孤儿回收断言完成为 108.687 秒，包含 90 秒续租保护窗口与实际后台调度。该数值不是容量或生产清理时限承诺。

最终存储盘点：3 个实际导出对象、3 个任务引用、0 个无引用对象。意图表含 3 个 PUBLISHED 和 1 个已记录删除成功的 CLEANUP_PENDING 清理标记；保留标记用于后续迟到写入回收，不表示旧文件仍存在。

证据：[多进程 summary](../../../tmp/mp-2de924c0/summary.json)、[最终对象盘点](../../../tmp/mp-2de924c0/object-inventory.json)、database-final.json 与各进程原始日志。

## 执行中的问题与分类

| 问题 | 分类与最终处置 |
| --- | --- |
| 首次 TS 检查中 randomUUID 默认参数被推断为 UUID 模板类型 | 编译问题；显式声明 attemptId:string 后修复，最终类型与构建检查通过 |
| 初次 Prisma validate 缺少测试 DATABASE_URL | 检查环境问题；补显式隔离 URL 后通过，不使用真实 .env |
| 与运行中 API/Worker 并行执行 npm build 时，Prisma DLL rename 返回 EPERM | Windows 文件占用；不是 TS/业务失败。保留 build.log；所有测试进程退出后重跑 build-final.log 成功 |

未通过禁用规则、forceExit、延长句柄等待或覆盖失败证据取得通过。

## 工作区保护与清理

开始前记录 125 个已有修改/未跟踪文件内容哈希。只定点修改本次授权文件：Worker、StorageGateway、原复现测试及故障脚本、导出契约与 API 索引；新增意图服务、测试、迁移和回滚说明。其他既有文件与 HEAD 保持不变，详见 preservation-check.json。

schema 原本没有未提交改动；仅保留新关系与新模型的最小差异，没有保留 Prisma format 对全仓 schema 的无关排版变更。API 契约索引仅追加，本轮前的字节前缀保持不变。

没有修改或删除旧失败证据中的孤儿对象。多进程自建容器/子进程已经清理；P0 自建容器的最终清理见 cleanup.log。没有停止或删除原项目容器，未提交、未部署。

## 剩余阻塞/限制

| 项目 | 状态与原因 |
| --- | --- |
| 历史未登记对象 | 需要独立盘点；本修复不盲删历史存储内容或旧测试证据 |
| 真实 COS/OSS 超时后迟到完成、权限、删除故障 | BLOCKED：缺少本轮专用云资源；本轮验证本地存储与受控故障，不替代云端验收 |
| 清理标记长期留存/大规模回收吞吐 | NOT_RUN：须结合任务归档与容量策略评估，不以本次小规模通过作为容量结论 |
| 系统临时工作目录长期回收 | 未纳入本次对象存储缺陷修复；不能据此宣称所有临时文件问题消除 |
| 生产编排器重启、网络分区、Redis 丢数据 | 未扩展；本轮仍为本地控制器拉起替代 Worker、Redis 停止/恢复且保留数据 |
| 发布与迁移上线 | 未执行；上线前必须应用新增迁移并更新全部 Worker |

## 重跑

```powershell
# backend 工作目录；Docker 可用、依赖与本地测试镜像已准备
New-Item -ItemType Directory -Path tmp -Force | Out-Null
node scripts/p0-multiprocess-validation.cjs
# 显式配置隔离 easyhe_qa 数据库、Redis 与 EASYHE_P0_ISOLATED=1 后：
node node_modules/jest/bin/jest.js --runInBand --runTestsByPath test/export-object.integration.spec.ts test/p0-risk-reproduction.integration.spec.ts test/export.integration.spec.ts --detectOpenHandles
```

不要在运行中的 Windows 测试进程占用 Prisma DLL 时并行执行 Prisma generate；测试退出后执行最终构建。全部原始结果与来源指纹保存在上述证据目录。

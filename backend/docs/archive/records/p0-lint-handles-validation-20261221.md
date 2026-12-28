# P0 后续：18 条 lint 错误与 Redis 超时句柄修复


日期：2026-12-21，Asia/Shanghai。状态：本机检查与风险优先回归通过，待 QA/业务验收；非 Accepted。未提交、未部署。

历史记录：[三个 P0 缺陷修复](p0-fixes-validation-20261221.md)。本轮证据独立保存至 `tmp/p0-lint-handles-run-001/`；没有覆盖前轮失败或通过记录。

## 修复内容

| 项目 | 根因 | 本轮处理 |
| --- | --- | --- |
| auth.api.e2e，8 条 lint | Jest 非对称匹配器返回 any，在对象中赋值触发类型安全规则 | 对真实响应字段分别断言类型、正则、状态与错误码，保留原校验要求 |
| checkin-content.policy，5 条 lint | 将 any 类型的 objectContaining 传给 toThrow 的受限参数 | 测试辅助函数以 unknown 捕获实际异常，用具体 message/code 匹配；未抛错仍失败 |
| 生命周期 1 条、群解散 2 条、计划 1 条 lint | 并发结果对象中嵌入 any 类型匹配器 | 保留成功/失败数量断言，直接验证拒绝原因及状态属性 |
| 日历进度 1 条 lint | 将枚举值与裸字符串比较 | 使用 CalendarDayStatus.COMPLETED，业务预期仍为完成日 |
| ioredis 短时 Timeout 句柄 | ioredis 5.8.2 为命令创建定时器后，正常 resolve 会清除；队列提前 reject/flush 不清除，直到 2 秒截止才自然消失 | 增加 TimeoutSafeRedis，在命令 setTimeout 钩子管理本客户端的截止定时器，Promise 成功/拒绝均清除，保留超时拒绝、重试和后台恢复 |
| 安全集 Redis 隔离 | 旧套件固定连接 127.0.0.1:56380、DB14，忽略运行时传入的隔离端口 | 使用显式 REDIS_HOST/PORT/DB，并在连接前验证 loopback 配置；不回退固定共享端口 |

没有降低 ESLint 规则、添加 eslint-disable、修改 node_modules 或升级依赖。适配器保留 commandTimeout=2000ms、connectTimeout=2000ms、maxRetriesPerRequest=1，以及前轮修复的持续后台重连。没有使用 unref、forceExit 或增加退出等待时间掩盖句柄。

TimeoutSafeRedis 仅用于 HTTP 限流连接；通过实际安装版本的命令钩子管理截止时间，不读取 ioredis 的私有定时器字段。依赖升级时需继续运行该适配器的单测与真实 Redis 回归。

## 根因与测试证据

| 检查 | 实际结果 | 证据 |
| --- | --- | --- |
| 原版 ioredis Command 诊断：创建 2 秒定时器，提前 reject | 预期剩余 0，实际剩余 1；诊断退出 1，随后清理该诊断自身定时器 | dependency-timer-before.json / .log |
| 新增 4 条定时器单测 | PASS：提前拒绝、正常成功、2 秒静默超时、同命令重发 | unit-final.json；p0-regression.json |
| 首轮新单测 | 3 FAIL：将 Redis 初始化 nextTick 也计为定时器；1 条定时截止测试及原有内容规则测试通过 | unit.json / .log，保留原始结果 |
| 单测计数修正 | 初始化后先执行 runAllTicks，仅完成状态事件；不推进、丢弃截止定时器。修正后 4/4 PASS | test/timeout-safe-redis.spec.ts |
| 安全集实际网络故障拒绝 | 连续 3 轮均 5/5 PASS；每轮启用 detectOpenHandles，均未报告句柄 | security.json、security-repeat-2.json、security-repeat-3.json 及各自日志 |
| 较大 P0 回归 | 29 套件、160 PASS，含前轮三个缺陷回归及日历对账；detectOpenHandles 未报告句柄 | p0-regression.json / .log |
| 本轮按文件与测试完整名去重，保留最新结果 | 30 套件、165 PASS、0 FAIL、0 pending | execution-summary.json |

165 是所选 Jest 测试数，不是完整项目测试总量、设计用例覆盖率，也不把安全集重复运行或单测重跑重复计数。原版依赖的失败诊断和首轮测试计数错误仍保留在原始文件中。

## 检查结果

| 入口 | 结果 | 证据 |
| --- | --- | --- |
| npm run lint | PASS，原 18 条错误已消除 | lint-final.log |
| npm run build | PASS，包含 Prisma generate 与生产 TypeScript 编译 | build-final.log |
| tsc --noEmit --incremental false | PASS，含测试类型检查 | typecheck.log |
| 触达文件 Prettier check | PASS | format.log |
| 全新隔离库 migrate deploy | PASS；未使用 db push 替代迁移 | migrations.log；security-migrations.log |
| 句柄诊断结果扫描 | P0 主回归与三轮安全集均未出现开放句柄/退出超时诊断 | handle-check.json；原始日志 |

该句柄结论限定于本轮执行集与观测时段，不声称整个项目或生产运行不存在其他资源问题。

## 环境与历史说明纠正

- 本轮使用新建 PostgreSQL 17/Redis 7.4 临时容器：easyhe-qa-lint-handles-pg-20261221、easyhe-qa-lint-handles-redis-20261221；宿主仅绑定 127.0.0.1，端口分别为 62754、62755。
- 主库 easyhe_qa；安全集在独立 easyhe_prelaunch_000000000003 空库部署迁移后执行。
- 通过 DOTENV_CONFIG_PATH 排除真实 .env，显式配置测试端口与测试模式；未将业务库作为测试目标。
- 排查确认：前两轮安全集虽然创建了新 Redis 容器，但该套件自身写死 56380/DB14，实际只使用随机 key 前缀隔离共享 Redis。此前将该套件描述为使用新建隔离 Redis 不准确。本轮已修正并重跑，历史结果不篡改；其他读取显式端口的前轮测试不受此说明纠正影响。
- 内容安全、微信身份等继续使用既有桩；本地文件、数据库、Redis/BullMQ 实际执行，不等于云端 live 验收。

## 未提交改动保护

开始前保存 118 个已有修改/未跟踪文件的内容哈希。只对本轮授权文件作定点修改；此前导出对象归属、Outbox 成功状态保护及 Redis 重连修复继续保留。

核对内容、HEAD 与本轮触达清单见 preservation-check.json；来源与最终源文件哈希见 source-manifest.json。没有使用 reset、checkout 覆盖、git add、commit、push 或部署。其他未提交文件和新出现的 scripts/p0-validation-isolated.cjs 保持原样。

最终核对：118 个基线文件中，7 个按本轮授权修改，unexpected=[]，HEAD 未变化。两个指定临时容器已停止并由 --rm 删除，按名称查询无残留；未清理或停止原有项目容器。见 cleanup.log。

## 剩余阻塞与未验证范围

| 项目 | 状态与原因 |
| --- | --- |
| 微信 live、COS/OSS 实际权限与对象策略 | BLOCKED：本轮没有独立 live 账号、回调及云资源；桩/本地结果不能替代 |
| 生产代理与 NAT 60000 容量 | BLOCKED：缺少正式拓扑与容量验收条件 |
| 完整多进程 stalled 重投、崩溃恢复链 | NOT_RUN：当前保留真实实现+受控屏障测试，未执行完整进程/网络故障链 |
| 长时压力、百万行、磁盘耗尽 | NOT_RUN：本轮为正确性与资源清理回归 |
| 所有 Redis 客户端 | 本修复只接入限流客户端，其他模块的 Redis 连接未全面审计 |
| 历史受损任务/误死信 | 未批量修复，沿用前轮限制；如真实环境存在须独立对账处理 |
| 业务验收与上线 | 未执行；本轮无提交、部署授权 |

当前请求范围内未遗留 lint 失败、构建失败或已复现安全集超时句柄问题。

## 重跑入口

临时容器清理后需重新创建并获取端口，不应照抄旧端口。安全集必须显式提供 REDIS_HOST=127.0.0.1、REDIS_PORT、REDIS_DB，以及 EASYHE_PRELAUNCH_ISOLATED=1，数据库名须符合其隔离保护规则。

```powershell
npm run lint
npm run build
node node_modules/jest/bin/jest.js --runInBand --runTestsByPath test/timeout-safe-redis.spec.ts --detectOpenHandles
# 传入隔离数据库与 Redis 环境后：
node node_modules/jest/bin/jest.js --runInBand --runTestsByPath test/prelaunch-security.integration.spec.ts --detectOpenHandles
```

完整 P0 套件列表见 core-suite-list.json；临时容器清理结果见 cleanup.log。

# P0-07 通知结果与重放修复验证


状态：实现完成／Review（有条件），未提交、未向现有环境部署，非 Accepted。

## 原始描述与核查

本机会话历史 `rollout-2026-12-21T10-19-46-01a29665-d5bd-7d93-8e15-2081242c9eb7.jsonl` 第 1182 行原文：

> P0-07：后端，通知异常结果误判成功、测试发送重放伪成功；V07/V08。仅明确合法errcode=0认定成功；持久保存测试发送首次真实结果并准确重放，不能固定返回SENT。关联 X07、B12-BE08/09、FE08/09。

当前根因：网关将非 number/missing errcode 默认成 0；诊断服务只存 ACCEPT 流水，发现同键就固定返回 SENT；Worker 重试成功残留 error_code，成功日志也未完整受状态变更和事务提交保护。没有独立通知死信重放 API，不能混淆队列作业完成与业务送达。

## 改动

- `notification.gateway.ts` 严格校验数值成功码；异常消息不进入日志，避免携带 token/上游响应。
- `notification.service.ts` 保存真实结果、初次额度快照，锁内重放，配额与结果原子结算；历史及在途未决记录保持 UNKNOWN，不重复发送。
- `notification.worker.ts` 成功清除旧错误；仅在真实状态更新并提交后记录通知成功。
- 新增结果字段迁移、CHECK 和带长键保护的 down 脚本；未改已有迁移或已有 schema.prisma 工作区修改。具体行为见 [通知投递契约](../snapshots/notification-delivery-contract.md)。

## 验证

- `test/notification-result-safety.spec.ts` 新增 44 条；与既有网关/提醒策略测试共 3 套件 51/51 通过。均为内存 fetch/数据库替身，不调用真实微信。
- `node scripts/p0-07-isolated-regression.cjs --baseline`：内存加载任务开始时干净的网关/通知服务/Worker HEAD 文件，工作区不回退。两条核心基线均失败：异常结果被报 SENT、首次失败被同键重放成 SENT。
- `node scripts/p0-07-isolated-regression.cjs`：一次性 PostgreSQL 21/21 通过。使用本机缓存镜像、新建容器、随机本机端口和空库，不挂载业务卷；dotenv 指向空文件，Prisma 自动环境发现仅在测试进程内关闭，连接串由新容器生成。微信 fetch 全部替换，外部发送为零。
- 隔离库验证覆盖四种真实结果及额度快照、同键并发、跨服务实例/用户重放、未决/历史行、模板变化、无额度、最长键、结果原子回滚、Worker UNKNOWN、指数退避及 5 次耗尽、终态不重发、迟到结果与事务回滚不伪报日志。
- 只在空测试库重放迁移并检查 migrate status；验证结果 CHECK、长键阻止破坏性回滚、移除隔离测试长键后的 down/up。脚本结束清理自身容器和匿名卷；没有处理业务数据。
- `npm run lint`、`npm run build`、触达文件 Prettier 与 `git diff --check` 通过。未运行会连接既有 .env 数据库的全量后端集成测试。

## 剩余风险

- 真实微信/真机、HTTP 全链路及多实例生产压力未验证；本机 PostgreSQL + 假微信不等于实际投递验收。
- 新迁移未向现有环境应用，部署前须先迁移并评估表锁与回滚；不能直接运行新代码访问旧表。
- 微信发送与数据库提交无法构成同一事务。进程在外部发送后崩溃，结果仍可能未决；保持 UNKNOWN 和预占，需另行核实，不自动重发或伪造成功。
- 原有业务库历史错误状态、死信及额度未查库或修复；旧流水无证据也不能还原成 SENT。
- 未新增死信重放入口或后台人工处置流程；已有 UNKNOWN/DEAD_LETTER 的运营确认仍需既定流程与单独授权。

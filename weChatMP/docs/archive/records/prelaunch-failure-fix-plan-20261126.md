# 上线前测试失败原因与修复方案


日期：2026-11-26。依据 `prelaunch-test-results-20261126.md` 与本轮逐项复现。按用户要求排除书库、反馈。本文为原始修复设计；实施结果见 `prelaunch-fix-implementation-20261126.md`。

## 结论与优先级

**首先修 Worker 启动阻断，再修测试模块装配，最后处理前端测试、模拟器脚本和测试环境。** 目前不能发布。核心 HTTP 闭环通过只证明 API 主路径；Worker 独立启动失败会影响异步任务。

### P0：Worker 无法启动（已复现的产品运行缺陷）

- 复现：隔离环境执行 `npm run start:worker` 退出码 1。Nest 报 `NotificationWorkerModule` 无法解析 `NudgeService` 构造函数第 4 个依赖 `AvatarUrlPresenter`。`test/outbox.integration.spec.ts` 在 `NestFactory.createApplicationContext(WorkerModule)` 处的 `process.exit(1)` 是同一启动异常被 `logger:false` 掩盖的表现。
- 原因：`src/modules/notification/nudge.service.ts` 新增了 `AvatarUrlPresenter` 注入；`NotificationModule` 已导入导出该服务的 `FileModule`，但 `NotificationWorkerModule` 只导入 `AuditModule`。
- 修复：在 `src/modules/notification/notification-worker.module.ts` 补齐提供 `AvatarUrlPresenter` 的模块依赖。优先核对 `FileModule` 引入 Worker 是否形成循环或加载不必要控制器；若会形成循环，提取只包含 `AvatarUrlPresenter` 及其实际依赖的共享模块，再让 API 与 Worker 同时导入。不要以空 mock 修生产启动。
- 验收：独立 Worker 启动并持续就绪；`test/outbox.integration.spec.ts` 在隔离库/Redis 通过；Outbox 投递、失败重试与幂等消费均有证据，关闭进程时连接可释放。

### P1：六个 API/e2e 测试模块装配失败（测试失配）

历史验收原文：- `group.api.e2e`、`idor-matrix.api.e2e`、`makeup.api.e2e`、`signin.api.e2e` 缺 `ContentSafetyDraftService`；`invite.api.e2e`、`plan.api.e2e` 缺 `ContentSafetyService`。这是 Nest 测试模块依赖解析阶段失败，业务断言未运行，不能判定 API 功能失败或通过。

现行对应行为：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。

- 修复：逐个测试模块按当前生产构造函数补 provider/import。若只验证 HTTP 协议，可使用能表达“允许、拒绝、审核不可用”的明确 stub；涉及内容安全行为的用例必须使用真实服务或完整契约 stub，不得恒真绕过。检查 `afterAll` 只在 app 成功创建时调用 `close`，避免二次报错掩盖首因。
- 验收：六套测试单独通过，再在隔离库串行合跑；每套至少保留成功、拒绝和错误信封断言。

### P1：圈子推荐前端单测 2 项失败（主要为测试桩过期，仍需验证页面行为）

- `tests/circles-media.spec.cjs` 的 `groupService.search` 桩只返回 `items`，而 `pages/circles/index.ts` 的 `loadRecommend` 依赖 `result.total` 结束分页；`all.length >= undefined` 不成立，导致重复请求，未完成列表设置。第二项同因未返回推荐封面请求。测试还假设只展示 5 个推荐、只下载 5 张推荐封面，但当前页面实现按分页结果设置全部 `recommendItems` 并逐项解析封面，预期与实现不一致。
- 修复前先核对产品规则：推荐区应展示多少条、允许下载多少张封面。然后把桩改为真实分页信封（`items,total,page,pageSize`），验证跨页、空页、已加入过滤、异步返回后离页不更新。若产品要求 5 条/限制下载，修页面并为分页设上界；若产品要求全量展示，则更新测试断言，但必须添加明确的请求上限/停止条件，避免 API `total` 缺失时循环无限请求。
- 验收：两项定向测试通过；模拟器检查推荐列表、空态及请求次数，弱网下不发生重复无界请求。

### P1：模拟器冒烟判定不可信（测试工具缺陷；页面异常待复现）

- `device-uat-automator.cjs` 对 14 个硬编码路径直接 `reLaunch/switchTab`，只要导航调用没有抛错就算通过。证据中“圈子 Tab”“提醒/通知”实际停在 `pages/login/index`，因此原 9 PASS 含误判。打卡提交需要 `activityId`，圈子管理/完成榜需要 `groupId`，导出需要活动或圈子 ID；脚本未准备登录态和业务数据。历史页虽无需 ID，仍报 `Uncaught [object Object]`，需独立排查。
- 修复：先用隔离 API 创建并记录测试用户、圈子、活动，确保开发者工具指向同一隔离 API；经真实入口登录。为每个参数页构造完整 URL，核对 `currentPage.path` 等于目标路由、页面数据和关键元素已出现，并读取控制台异常、网络请求与 requestId。登录页重定向应标为 `REDIRECTED`，不能计 PASS；缺前置数据标 `BLOCKED`。单独从入口复现历史页并抓真实异常栈。
- 验收：14 页全部有 `PASS/FAIL/BLOCKED/REDIRECTED` 准确状态；后续扩至方案范围全部可进入页面，失败有页面、参数、堆栈和截图。

### P2：环境与门禁问题

- **邀请集成超时**：全量 Jest 中 `beforeAll` 连接超过 5 秒；关闭 API 并单独以 `--testTimeout=30000` 复现时 5/5 通过。更可能是并发进程/数据库连接压力，不足以断言业务缺陷。固定隔离库，串行运行数据库套件，监控连接数；只对确实需要的 hook 设置合理超时，不把超时调大当修复。
- **HTTP 联调限流**：登录接口明确为 10 次/分钟，批量脚本在前三项后收到 429；这是预期保护。给联调编排加入速率预算与窗口等待，单独保留 429 负例；失败即停，避免后续 Node `uv\\async.c` 崩溃污染结果。
- **ESLint 14 错**：`phone-crypto.ts` 两处重复 `undefined` 类型，测试文件中 `async` 无 `await`、多余类型断言。逐文件最小修正，保证签名与断言行为不变，再跑 ESLint。
- **Prisma generate EPERM**：`npm run lint/build` 在 Windows 重命名 query engine DLL 时被运行中 Node 进程占用；先记录并停止本轮测试 API/Worker 进程，串行执行生成、lint、build。直接 `tsc` 通过不能替代正式 `npm run build`。

## 实施顺序与回归门槛

1. 固定当前工作区快照和隔离库；先修 Worker 模块并验证真实启动与 Outbox。
2. 修六个 API/e2e 模块装配，单套→串行组合→后端范围内全量回归。
3. 对齐圈子推荐产品规则，修测试/页面并复测；重新构建前端测试产物。
4. 修模拟器脚本的登录、参数、路由与异常判定；从真实入口重跑失败页，扩展页面覆盖。
5. 处理 lint 和 Prisma 文件占用，分批完成剩余 HTTP 联调；最后执行前后端门禁、真机与云环境测试。任何失败、跳过、未跑均继续阻断上线判定。

每个修复切片记录：原始失败命令与首因、变更文件、定向测试、隔离库联调、最终全量结果。保留用户已有未提交改动；不执行部署或发布。

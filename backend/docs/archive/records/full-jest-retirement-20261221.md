# SCOPE-RETIRE-FULL-JEST-20261221 全量回归


历史验收原文：目标：全量 Jest 验证关闭补卡/书籍/签到/圈内独立任务/圈子必做规则后的保留流程；更新旧测试范围，修复实际回归。非目标：部署、提交、改业务库、修改已提交迁移或降低测试/安全门禁。状态：实现完成 / Review（本机技术验证通过，待业务/QA），非 Accepted。

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。 补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。 圈内新活动必须关联计划；任务全部可选，requiredInPlan 固定 false，解绑与圈完成规则写入返回 404；历史查询/合法迁入保留。


## 隔离与首次基线

`node scripts/full-jest-isolated.cjs` 无文件参数时执行所有 Jest 套件（保持 --runInBand，不使用 skip/forceExit/过滤排除）。随机名且带自有标签的本机 PostgreSQL/Redis 容器，仅绑定 127.0.0.1 动态端口；数据库名 easyhe_prelaunch_<随机12位>，从空库执行 migrate deploy/status，不做 db push 兜底。空 dotenv 与仅屏蔽根 .env 读取的进程内 preload 防止读取业务配置；不修改依赖文件。收集 jest.log/json 和迁移日志，结束后校验标签并销毁自有容器/卷。

首次完整基线：171 套，155 通过、16 失败；836 项通过、100 失败、0 跳过。证据：[原始 Jest JSON](../../../tmp/easyhe-full-d756a4f6-1699-4d03-975c-f3d353abae91/jest.json)。失败包括专用测试库名门禁、仍在创建关闭功能的夹具/成功预期，以及真实模板圈内任务无法携带 planId 的缺口。

## 修改与证据

- 新增 `isFullJestDatabase`：只接受显式 full opt-in、runner 精确随机库名、127.0.0.1 和精确动态端口。P0/P1 专项套件继续接受原本的专用库；仅增加此更精确的全量隔离目标。新增单测拒绝错误主机、库名、端口与缺失 opt-in，未修改生产权限或 Jest 配置。
- 活动、IDOR、Feed、开放参与等保留流程使用真实计划夹具，继续执行原权限/并发/事务/排序/附件断言。关闭的 SIGNIN/独立任务仅以数据库历史行构造，不通过产品创建接口。
- 补卡历史完成记录使用测试导入夹具，遵守原数据库触发器；继续验证原始日期/实际提交时间、额度及投影兼容，同时新的补卡提交明确拒绝 404。音频保留内容/播放权限/编辑删除恢复/事件幂等，旧绑书不再强制选书；提供 owned/foreign bookId 均拒绝，新增记录书籍快照为空。
- 书籍、补卡、签到和签到进度 HTTP 套件改为真实 AppModule 图上的关闭接口 404，并用同前缀 health/live 200 作正向对照；分别检查匿名和旧 token 请求。旧内部服务/WS/历史书架安全兼容仍测，描述明确为未挂载历史兼容；没有通过 skip 或删除有效打卡安全断言使测试通过。
- 计划解绑 HTTP 统一 404 且不改变 planId；历史绑定/快照兼容以导入独立任务测试。目标进度测试去掉固定 2026-11 日期，使用当前活动窗口的两个业务日。
- 模板回归先以 CHECKIN + 同圈 planId 复现原失败：[失败报告](../../../tmp/easyhe-full-7ba4f395-9d6d-460d-b476-7b5c729ffb0e/jest.json)。DTO 增加 planId 并传入既有活动事务校验；指纹仅在提供 planId 时纳入该字段，保留旧个人请求哈希。增加同参重放与同键换计划 409 断言，契约同步。

首轮定向修复后：20 套，18 通过、2 失败，162 项通过、3 失败。剩余为历史导入夹具的触发器写入顺序与测试固定日期；未放宽数据库约束。原始报告：[定向 Jest JSON](../../../tmp/easyhe-full-cb4bfc20-0939-4e58-850d-88b41de9d24b/jest.json)。

最终结果：

- **PASS：全量 Jest 172 套、963 项，0 失败、0 跳过**；命令 `node scripts/full-jest-isolated.cjs` 退出码 0，执行 256.095 秒，未传文件过滤参数、未修改 Jest 配置或门禁。证据：[最终 Jest JSON](../../../tmp/easyhe-full-adfc8315-128e-40b0-8925-bac337f8d0b8/jest.json)、[完整日志](../../../tmp/easyhe-full-adfc8315-128e-40b0-8925-bac337f8d0b8/jest.log)、[摘要](../../../tmp/easyhe-full-adfc8315-128e-40b0-8925-bac337f8d0b8/summary.json)。
- **PASS：标准 npm run build**，含 Prisma 生成及 tsc，最终全量完成后再执行一次，退出码 0；未再遇到 DLL 占用。
- **PASS：npm run lint、npx tsc --noEmit -p tsconfig.json、触达 TypeScript/脚本 Prettier 检查及 diff 空白检查**。
- **PASS：隔离库从零应用 87 个迁移及 migrate status**，无 pending/failed。见 [状态日志](../../../tmp/easyhe-full-adfc8315-128e-40b0-8925-bac337f8d0b8/migrate-status.log)。运行结束自有 PostgreSQL/Redis 容器及卷已清理，label 查询无残留。
历史实现说明：- **NOT_RUN：微信真机、前端联调、生产验收**；本轮不修改前端。圈内模板调用方需按契约传同圈 planId，未传时继续拒绝独立任务创建。

现行对应行为：圈内新活动必须关联计划；任务全部可选，requiredInPlan 固定 false，解绑与圈完成规则写入返回 404；历史查询/合法迁入保留。


补验中的历史导入夹具最初因先建 record 后置 COMPLETED 不满足既有触发器，已改为事务内正确顺序；随后保留的 VALID 历史行与下一额度用例日期冲突，已改用两个未占用业务日，不删除历史提交或放宽约束。中间报告：[三套复跑](../../../tmp/easyhe-full-61da8c97-8219-45cf-a8f6-ffb3ac37c051/jest.json)，最终全量已覆盖这些修正。

人工自查：新增 planId 为 DTO UUID，进入既有计划/圈成员权限、事务行锁与时间窗检查；同键更换计划拒绝，未提供 planId 的旧个人请求指纹兼容。隔离目标验证同时检查主机、精确库名、端口与 opt-in，并有拒绝测试；不放宽生产控制。SAST 仍未配置，不声称扫描通过；SCA N/A（未新增生产依赖）。
无新依赖、无 schema 变更，无数据库回滚；代码回滚只撤销本卡新增字段/透传，需同时撤销对应契约。未执行生产或业务数据操作。

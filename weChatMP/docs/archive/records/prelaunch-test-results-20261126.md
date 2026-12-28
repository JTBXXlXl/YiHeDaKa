# 上线前测试执行记录（2026-11-26）


依据：[prelaunch-full-test-plan-20261126.md](prelaunch-full-test-plan-20261126.md)。按用户要求，本次不测试书库与反馈。结论：**未达到上线门槛**。

## 环境与范围

- 前端 HEAD `c68ac9c`、后端 HEAD `551233c`，两仓均有未提交改动；本次结果仅对应当前工作区快照。
- 新建隔离 PostgreSQL 库 `easyhe_prelaunch_20261126`，应用 85 个迁移；独立 API 使用 `127.0.0.1:3001`、`NODE_ENV=test`、内容安全 `sandbox`、Redis DB 15 与独立队列前缀。未改动原 `easyhe` 业务库。模拟器既有 14 页测试连接开发者工具 9420 端口，使用前端开发配置；其请求环境与隔离 API 不同，不能合并解释为同一端到端证据。
- 测试创建的数据保留在隔离库，供复核。前端脚本更新了既有 `docs/device-uat-20261119/core-flow.json`；模拟器证据位于 `docs/device-uat-20261118/automator-sim.json`。

## 已执行结果

| 项目 | 结果 | 证据/说明 |
| --- | --- | --- |
| 前端类型检查、测试编译 | PASS | `npm run typecheck`、`npm run test:compile` 退出码 0 |
| 前端范围内单测 | FAIL | 排除书库、反馈及直接相关文件后，219 项：217 PASS、2 FAIL；`tests/circles-media.spec.cjs` 推荐圈封面/推荐列表断言失败；原始日志 `%TEMP%/easyhe-fe-tests-scope-20261126.log` |
| 后端 TypeScript 编译 | PASS | `npx tsc -p tsconfig.build.json` 退出码 0 |
| 后端 ESLint | FAIL | `npx eslint "{apps,src,test}/**/*.ts"` 14 errors，涉及 phone-crypto 与若干测试文件 |
| 后端 npm lint/build | BLOCKED | 两命令的 `prisma generate` 遇 Windows `EPERM`，无法重命名正在占用的 query engine DLL；直接 ESLint/tsc 结果如上 |
| 迁移与健康 | PASS | 隔离库 85 个迁移部署完成；原库迁移状态最新；独立 API ready 显示 PostgreSQL、Redis up |
| 后端范围内 Jest | FAIL | 排除书库/反馈和异常退出的 Outbox 套件后：130 suites PASS、7 FAIL、2 skipped；620 tests PASS、16 FAIL、7 skipped；原始日志 `%TEMP%/easyhe-be-tests2-20261126.log` |
| 核心 HTTP 闭环 | PASS | 隔离 API：双用户登录→建圈/入圈→建计划/任务→发布→双任务打卡→评论可见，13/13；`docs/device-uat-20261119/core-flow.json` |
| 参与模式 HTTP 联调 | PASS | `integrate:m16-fe-01` 10/10，覆盖默认开放、仅受邀、邀请后打卡、已发布切换 |
| 圈子/活动 HTTP 联调 | 部分 PASS | `m2-fe-01` 16/16、`m2-fe-02` 16/16、`m2-fe-03` 17/17；后续连续运行触发登录 429 限流，批处理停止，不能把未执行脚本计为通过 |
| 模拟器页面冒烟 | FAIL | 本地 `miniprogram-automator` 14 页中 9 PASS、5 FAIL：打卡提交、动态历史、圈子管理、完成榜、导出页。错误为 `Uncaught [object Object]`，尚未区分缺少必需页面参数、登录态与真实页面异常 |

## 失败分析与优先修复

1. **P1：后端 6 个 API/e2e 测试模块装配失败。** 圈子、邀请、IDOR、补卡、计划、签到测试模块缺少新增的 `ContentSafetyDraftService` 或 `ContentSafetyService` 等依赖；需更新测试模块并重跑。当前不能认为对应 API 契约回归通过。
2. **P1：前端圈子推荐显示测试 2 项失败。** 期望 5 条推荐与封面请求，实际为 0；需核对当前页面逻辑、异步时序和测试桩是否与接口契约一致，再复测。
3. **P1：邀请集成测试的 `beforeAll` 数据库连接超过 5 秒。** 单独隔离复现并查连接池/测试清理；此前 Outbox 套件会主动 `process.exit(1)`，需单独定位，其余套件不能替代。
4. **P1：模拟器 5 页失败。** 按入口携带真实参数和登录态复现，抓开发者工具控制台、网络 requestId 与页面异常栈，修复或调整冒烟方式。
5. **P2：ESLint 14 项与 Windows Prisma DLL 占用。** 先确认运行中的 API 对生成步骤的锁占用，停服务后串行重跑 `npm run lint/build`；修复 ESLint 后再记录正式门禁结果。
6. **测试编排问题：** 登录接口每分钟限流 10 次，批量联调应分批、等待窗口重置并按脚本记录结果；不能通过关闭限流规避该验收。429 之后多个 Node 进程在 Windows `uv\async.c` 断言崩溃，不作为业务失败结论。

## 未完成的上线测试

历史实现说明：- 未覆盖方案全部 HTTP 模块与全部 74 个页面；未完成数据库业务行/Outbox/审计的逐链路核验。

现行对应行为：当前 app.json 只有“圈子”“我的”两个 Tab，16 主包页 + 23 分包页，共 39 页。

- 未执行 iOS/Android 真机、真实微信 code/授权、订阅发送、云对象存储、媒体审核回调、弱网/断网、备份恢复、灰度/回滚及生产同配置演练。
- 以上为 `NOT_RUN`，不能写为 PASS；本轮未发布、未签收。

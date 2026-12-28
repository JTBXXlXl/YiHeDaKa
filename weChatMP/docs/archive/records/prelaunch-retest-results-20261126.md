# 上线前全面复测记录（2026-11-26）


范围沿用 `prelaunch-full-test-plan-20261126.md`，排除书库、反馈。前端 HEAD `c68ac9c`、后端 HEAD `551233c`；两仓仍有未提交改动。本次使用原有隔离库 `easyhe_prelaunch_20261126`，测试 API 为 3001 端口，测试结束后已关闭。结论：**不满足上线门槛**。

## 本轮终态

| 检查 | 结果 | 与上轮比较 |
| --- | --- | --- |
| 隔离库迁移、健康 | PASS | 85 个迁移最新，API ready 中 PostgreSQL/Redis up；无变化 |
| 前端 `typecheck`、`test:compile` | PASS | 无变化 |
| 前端范围内单测 | FAIL：217/219 PASS | 同样 2 项圈子推荐测试失败 |
| 后端 `npm run build` | PASS | 上轮 Prisma DLL 占用，此轮成功 |
| 后端 `npm run lint` / 直接 ESLint | FAIL | lint 的 Prisma generate 仍偶发 `EPERM`；直接 ESLint 仍为 14 errors |
| 后端范围内 Jest（排除书库、反馈、Outbox） | FAIL：131 套件通过、6 失败、2 跳过；625 项通过、11 失败、7 跳过 | 邀请集成套件本轮通过；6 个 API/e2e 测试模块装配失败仍在 |
| Outbox / Worker | FAIL | 全量 Jest 再次在 Outbox 启动时退出；独立 `npm run start:worker` 再现 `NotificationWorkerModule` 缺 `AvatarUrlPresenter`，为实际运行阻断 |
| 隔离库核心 HTTP 闭环 | PASS：13/13 | 无变化 |
| M16 参与模式 HTTP | PASS：10/10 | 无变化 |
| M4 打卡 HTTP | FAIL：9/10 | 图片上传脚本要求 `grant.mode=local`，API 当前返回 OSS 授权；前 9 项包含成功与拒绝路径，媒体上传未完成 |
| M6 提醒 HTTP / M12 圈任务 HTTP | PASS：9/9、10/10 | 本轮新增通过 |
| M14 完成态 HTTP | BLOCKED：健康通过，登录 429 | 登录 10 次/分钟限流；后续业务断言未跑，Node 出现 Windows `uv\\async.c` 断言退出 |
| 隔离安全回归 | FAIL：22/23 PASS | `prelaunch-security.integration`、上传 API、IDOR 集成通过；IDOR HTTP 模块缺 `ContentSafetyDraftService`，断言未跑 |
| 模拟器 14 页冒烟 | 工具报告 6 PASS / 8 FAIL，可信通过更少 | 3 条报告 PASS 实际路由不符：登录页→计划列表，动态历史/提醒→登录页。脚本判定存在误报，剩余通过页也需业务态验证 |

## 新发现与现存阻断

1. **P0 Worker 无法启动**：异步任务链路不可验收，需按 `prelaunch-failure-fix-plan-20261126.md` 修复模块依赖后重跑 Outbox。
历史验收原文：2. **P1 测试模块装配失败**：圈子、邀请、IDOR、补卡、计划、签到 6 套 API/e2e 测试没有进入业务断言。安全回归也被 IDOR HTTP 测试阻断。

现行对应行为：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。

3. **P1 上传联调脚本存在敏感日志风险**：M4 失败时把包含临时 OSS 凭据的完整授权对象写入测试输出。应立即改为只输出 `mode`、状态码和脱敏 requestId，再按本地/OSS 模式分别验证；本报告不保存凭据。
4. **P1 前端圈子推荐测试 2 项失败**：分页测试桩缺 `total`，与当前实现不一致；需先确认推荐条数及封面加载规则，再修桩或页面。
5. **P1 模拟器脚本误报**：导航成功不等于目标页面加载，需核对实际路由、登录态、必要参数与控制台错误。
6. **P2 门禁/编排**：ESLint 14 errors、Prisma DLL 占用、登录限流使批量脚本无法连续运行。应串行生成客户端，按限流窗口分批执行，不关闭生产限流。

## 未完成

历史验收原文：计划中的全部 HTTP 模块、全部 74 个页面、iOS/Android 真机、真实微信授权与回调、云媒体、弱网/断网、Worker 恢复、备份恢复、灰度/回滚和生产同配置演练仍未取得本版通过证据。本轮没有部署或发布，也不能标记 QA/PM Accepted。

现行对应行为：当前 app.json 只有“圈子”“我的”两个 Tab，16 主包页 + 23 分包页，共 39 页。


证据：本文件同目录的 `device-uat-20261119/core-flow.json`、`device-uat-20261118/automator-sim.json`；完整命令日志位于本机 `%TEMP%/easyhe-*-retest-20261126.log`。现有联调脚本会覆盖同名历史证据文件。

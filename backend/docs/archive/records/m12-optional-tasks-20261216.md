# M12-OPTIONAL-TASKS（2026-12-16）


历史实现说明：用户授权：删除创建活动“计划内必做”，所有任务可做可不做；用户进一步明确一并取消圈子必做配置。范围包括小程序创建页、计划任务列表、圈子规则，以及对应后端写入、读取和完成事实；保留两仓已有改动。

现行对应行为：圈内新活动必须关联计划；任务全部可选，requiredInPlan 固定 false，解绑与圈完成规则写入返回 404；历史查询/合法迁入保留。


验收：不再出现必做开关、必做/选做标签或切换、圈子配置规则入口；新建/旧请求/已有 true 标记均不能施加当前义务；今日及以后计划 NOT_REQUIRED、圈子 NOT_CONFIGURED；历史打卡/次数保留、历史日仍按旧快照重算；权限和幂等契约保留。

实现：兼容字段/路由保留以支持旧客户端，但只能写 false/关闭。旧数据库字段和快照不删除，2026-12-16 为业务日切换点。新计划快照写 false；计划和圈子事实重算应用切换点，单任务的打卡窗口和完成进度保持原口径。无 schema 迁移；无需改写历史迁移。回滚恢复本次代码，受影响日投影可用既有 statistics:completion:rebuild 重算，历史快照保留。新建任务本次已写入的 false 不自动恢复为 true。

验证与证据：

- PASS `npm run lint`、`npm run build`。
- PASS `npx jest test/plan.integration.spec.ts test/activity.integration.spec.ts test/optional-task-policy.spec.ts --runInBand`：3 套 15 项；PASS `npx jest test/completion-fact.integration.spec.ts --runInBand`：7 项，含真实 PostgreSQL 的旧客户端 true 参数、旧数据读取、权限、打卡删改/恢复次数、历史日按旧快照重算。前一轮完成统计测试仍预期计划完成成员日为 1，按新规则更新为 0 并保留提交次数为 2 的断言，重跑通过。
- PASS 小程序 `npm run typecheck`、`npm run test:compile`；`node --test tests/plans.spec.cjs tests/completion.spec.cjs`：9 项。首轮移除字段后残留 TaskRow 类型及未用参数报错，已修正并重跑通过。
- PASS 小程序两个相关 HTTP 联调脚本更新为自愿参与口径后 `node --check`；未运行这些脚本的整套 HTTP 联调（其模拟微信登录与当前真实微信配置不匹配），不声称通过。
- PASS 两仓 `git diff --check`。人工检查移除的 WXML 控件及 handler 无残留引用，无新增依赖、公开接口或权限放宽。数据库迁移 N/A，SAST/SCA 未配置，不宣称扫描通过。
- PASS 本机当天旧投影校准：1 个圈子、2 个成员日，处理前有 2 条圈子必做事实，处理后计划/圈子 `required/completed` 遗留为 0；使用既有 CompletionLeaderboardCalibrationService 重算，保留有效打卡次数。
- PASS API/Worker 重启，API PID 43740、Worker PID 20140；就绪检查 HTTP 200，PostgreSQL/Redis up。日志位于系统临时目录 `easyhe-run-20261216-094347`。

交付状态：实现完成、待业务/QA 验收，非 Accepted。没有生产发布或真机签收；小程序需要重新编译/刷新加载界面更新。保留历史数据字段是兼容策略，不是可重新启用的配置。

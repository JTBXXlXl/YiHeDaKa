# 上线前失败项修复记录（2026-11-26）


范围：修复 `prelaunch-failure-fix-plan-20261126.md` 已确认的本机失败项。按用户要求，不测试书库、反馈。未部署、未发布；既有工作区改动保留。

## 已修复

1. **Worker 启动**：`backend/src/modules/notification/notification-worker.module.ts` 为 `NudgeService` 提供 `StorageGateway` 与 `AvatarUrlPresenter`。隔离库启动 Worker 成功，Outbox 集成 5/5 通过。
2. **六个 API/e2e 测试模块**：补齐内容安全服务/草稿服务测试依赖，定向 6 套、11 项通过。旧路径所需的草稿 provider 为空对象，若误调用新草稿路由会失败，不把它作为草稿业务验证；草稿另由专门套件覆盖。
3. **圈子推荐**：首页最多展示 5 个未加入圈子，第一批候选不足时继续翻页；分页终止条件处理缺少 `total` 的异常信封。测试桩改用完整分页结构，新增跨页用例。前端范围内回归 220/220 通过。
4. **模拟器冒烟脚本**：修正分包路径，校验实际路由，区分 `PASS/FAIL/BLOCKED/REDIRECTED`；缺少圈子/活动 ID 时明确 `BLOCKED`。本机重跑报告 6 PASS、1 FAIL、4 BLOCKED、3 REDIRECTED；这些状态现在不再被误计为通过。
5. **联调敏感输出**：M4 图片上传脚本及另两处同类脚本只打印授权模式，不再打印包含临时上传凭据的完整 grant。M4 在隔离库、本地存储目录下 10/10 通过；真实 OSS 上传仍待云环境验证。
6. **ESLint 门禁**：修正 14 个明确规则错误，移除 lint 前多余的 Prisma 重新生成（安装和 build 仍生成客户端）。`npm run lint` 通过。

## 验证

- 后端隔离库范围内 Jest：139 套通过、2 套跳过；645 项通过、7 项跳过，0 失败（排除书库与反馈）。独立安全门禁：23/23 通过。Worker 启动与 Outbox：PASS。
- 前端 `typecheck`、`test:compile`：PASS；范围内单测 220/220 PASS；圈子推荐定向 3/3 PASS。
- 本轮正式 `npm run build` 曾通过；最后复跑时 Prisma generate 在 Windows 上遇运行中 API 占用 DLL 的 `EPERM`。最终文件的 `npx tsc -p tsconfig.build.json` 与 `npm run lint` 通过。正式 build 需在无占用进程的干净环境再跑，不把最后一次受阻结果写成 PASS。
- `device-uat-automator.cjs` 结果已写入 `docs/device-uat-20261118/automator-sim.json`；M4 结果见本机会话日志。测试 API 已关闭，隔离库与 `backend/tmp/prelaunch-20261126` 中测试数据保留供复核。

## 仍需完成

- 为模拟器提供登录态和有效 `EASYHE_UAT_GROUP_ID`、`EASYHE_UAT_ACTIVITY_ID`，从真实入口复现 1 个失败页，并把 4 个 BLOCKED、3 个 REDIRECTED 完整验收；现有页面冒烟不能替代真机。
- 真实微信登录、iOS/Android 真机、OSS 上传、媒体审核回调、弱网、发布/回滚演练仍待执行；不作上线签收结论。

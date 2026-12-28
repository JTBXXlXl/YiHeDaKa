# 主流程回归记录（2026-12-21）


本次针对当前工作区执行回归，未修改产品代码、业务数据，未提交或部署。保留已有未提交修改。前端使用全新临时编译目录和内存 wx 替身；后端使用随机命名、独立端口的临时 PostgreSQL，空 dotenv 配置，不连接现有业务数据库。所有本次创建的数据库容器及匿名卷均已清理。

结论：当前保留主流程的隔离回归未发现阻断性报错；全量测试仍未全绿，不能据此宣称真机或部署环境验收通过。

## 已执行结果

- `npm run typecheck`：通过。
- `node scripts/p1-05-regression.cjs --all`：527 项，519 通过、8 失败，无跳过。新编译目录为 `C:/Users/93478/AppData/Local/Temp/easyhe-p105-GjuMXf/build`，避免已删除功能的旧构建残留参与测试。
- 注册页面检查：65 个页面的 TS/JSON/WXML/WXSS 文件齐全；可识别的静态导航目标均已注册，WXML 字面量事件处理函数均可在对应 TS 找到。该检查不等于微信模板编译器验证，动态导航与模板表达式不在其证明范围内。
- 页面模块导入冒烟：65 个 Page 定义全部成功导入，无模块初始化异常；wx.request 明确禁止真实网络。未调用全部页面生命周期，不代表全部页面已实际渲染。
- 后端 `node scripts/p1-03-isolated-regression.cjs`：4 套、28 项全部通过，覆盖圈子申请撤回、权限、HTTP 协议及封面展示。
- 后端 `node scripts/p1-01-isolated-regression.cjs`：8 套、95 项中 88 通过、7 失败。
- 临时扩展隔离批次：11 套、59 项中 56 通过、3 失败。覆盖登录/刷新/退出、计划、打卡提交、HTTP 校验、编辑删除恢复、历史、互动及头像引用。
- 当前保留功能专用入口 `node scripts/retained-checkin-isolated-regression.cjs`：8 套、86 项全部通过，迁移 deploy/status 通过。包括真实 PostgreSQL 与领域服务的个人/计划任务提交、幂等、附件绑定、事务回滚、日额度并发、编辑历史、删除恢复、开放任务自动加入、到期/重开及关闭功能拒绝。

后端批次有重复用例，上述数量不得直接相加当成去重覆盖数量。真实微信身份交换、内容审核等外部依赖使用替身；部分 HTTP 套件也替换身份入口或领域服务，不能解释为完整线上端到端联调。

保留功能批次原始证据：

- [Jest 结果](../../../../backend/tmp/easyhe-retained-7c8769f3-a9d4-43a3-9ca2-96dd11c205c3/jest.json)
- [迁移状态](../../../../backend/tmp/easyhe-retained-7c8769f3-a9d4-43a3-9ca2-96dd11c205c3/migrate-status.log)
- [运行摘要](../../../../backend/tmp/easyhe-retained-7c8769f3-a9d4-43a3-9ca2-96dd11c205c3/summary.json)

上传测试中输出的“存储暂不可用”503 是故障注入的预期错误，所属套件通过，不是此次发现的正常上传失败。

## 前端 8 项失败的定位

历史验收原文：1. `tests/checkins.spec.cjs:210`：期望“完成日仍计 1 天”，实际“今日该活动已完成”。失败发生在文案断言，不能据此认定录音上传或选书校验失败。

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。

2. `tests/circles-media.spec.cjs:36`：期望 9 次封面解析，实际 25 次。`pages/circles/index.ts:151` 当前将 20 个我的圈子全部放入横向列表并解析封面，加 5 个推荐。`pages/circles/index.wxml` 已有横向滚动容器，因此“四个预览”的旧测试前提不再成立；仍存在首屏加载较多封面的弱网性能风险，需真机验证后决定是否懒加载，不能直接把 25 改成 9 当作修复。
3. `tests/completion-leaderboard.spec.cjs:106`：期望错误文案包含“规则”，实际“本周期暂无圈子累计/连续数据”。`services/completion-leaderboard.ts:214` 在圈子累计/连续指标下将 VALIDATION_FAILED 映射成空数据提示。除旧断言不匹配外，还应确认是否会掩盖其他参数校验错误；该项保留为待确认风险。
4. `tests/customer-service-m7.spec.cjs:15`：分类顺序不一致；实际将 CHECKIN_UPLOAD 提到第一位，分类集合未丢失。
5. `tests/feedback-m7.spec.cjs:21`：同上，属于相同顺序变化在另一模块的断言失败。
6. `tests/help-m7.spec.cjs:18`：旧断言要求“意见反馈”，当前提示“联系小程序客服”。
7. `tests/reminders-m6.spec.cjs:24`：旧断言要求“不等于无限推送”，当前文案改为申请提醒次数的说明；该失败本身没有证明投递次数逻辑失效。
8. `tests/reminders.spec.cjs:76`：旧测试期望 ACCEPT 且 availableCount=0 仍为长期有效。`services/reminders.ts:232` 当前按一次性订阅要求剩余次数大于 0；与后端 `docs/m15-pm-01-reminder-decisions-20261118.md` 的次数规则一致。该测试前提应按当前契约复核，不应为通过旧测试恢复无限授权。

这些测试在首个断言失败后，所在用例剩余断言没有完成，不能视作已经验证。

## 后端 10 项失败的定位

- `test/activity.integration.spec.ts` 7 项：创建 SIGNIN 或未关联计划的圈内任务被当前规则拒绝；有一项权限断言因此先收到 VALIDATION_FAILED，而旧测试期望 FORBIDDEN。
- `test/plan.integration.spec.ts:323` 1 项：目标天数版本测试仍通过 ActivityService 创建未关联计划的圈内任务，被拒绝。
- `test/checkin-feed.integration.spec.ts:132` 1 项：夹具直接插入 groupId 非空、planId 为空的旧独立任务，新提交按当前规则返回 RESOURCE_NOT_FOUND。
- `test/plan.api.e2e.spec.ts:353` 1 项：旧测试期望解绑 200，但 `src/modules/plan/plan.controller.ts:249` 已由 RetiredFeatureGuard 关闭，返回 404。

以上与后端 `docs/retired-features-contract.md` 的关闭契约一致，应迁移仍有价值的夹具、保留关闭拒绝断言，不能通过重新开放功能消除失败。使用当前个人/计划任务模型的保留功能专用批次已 86/86 通过。

## 其他缺口与后续顺序

历史实现说明：- 回归工具 `scripts/p0-fe-automator-smoke.cjs` 仍包含已删除的 `/pages/signin-join/index`；本次未执行该脚本。应先清理过时冒烟入口，避免工具性误报。

现行对应行为：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。

- 优先核实排行榜校验错误被映射为空数据的提示语义；再验证圈子横向列表在弱网下的封面并发及首屏表现；随后按当前契约更新过时测试。
- 未执行微信开发者工具/真机 UI 操作、真实 wx.login 与订阅投递、live 上传审核回调、iOS/Android 兼容性及真实弱网切换；这些仍需真实环境验证。
- 本次未运行后端全仓所有历史测试，也未对现有部署版本执行写接口，不声称部署环境无报错。

# P1-03 撤回申请前调用 apply 产生加入副作用


状态：Review（有条件），非 Accepted；未提交、部署、重启业务服务或操作业务数据。

## 历史描述与代码核对

原始去重清单位于本地会话 `rollout-2026-12-21T10-19-46-01a29665-d5bd-7d93-8e15-2081242c9eb7.jsonl` 第 1182 行：P1-03「撤回申请前调用 apply 可能产生加入副作用」，建议使用已知申请 ID 或只读查询获取申请，撤回不得调用创建/加入接口；关联 B02 撤回、过期申请、DIRECT 加入交叉用例。

当前入口已经从历史指向的圈详情页迁至 `wechat-miniprogram/pages/group-search/index.ts`；服务封装仍是 `services/groups.ts.withdrawPending` 先 apply 获取 ID。apply 的后端实际语义：APPROVAL 下复用未过期 PENDING；过期可重新创建；DIRECT 下激活成员，且可能返回没有申请 ID 的 ACTIVE。调用方又不验证撤回业务结果就提示成功，故不能把 apply 当成读操作。

后端详情/搜索/我的圈子只下发 applicationStatus，未给申请 ID；管理员申请列表不是申请人可用的查询。撤回服务已有本人+圈子匹配和 PENDING 条件更新；不需要修改加入、审核或撤回业务规则。

## 修复

- 后端 `group.service.ts`/`group.dto.ts` 为当前用户未过期待审状态补充 applicationId，详情、搜索、mine 保持本人 userId 过滤；匿名搜索强制 null。没有新增写路径、schema、迁移或依赖。
- 前端 `services/groups.ts` 增加 Group.applicationId。withdrawPending 优先使用已知 ID；缺失时只 GET 详情。无待审、已是成员返回状态冲突；仍无 ID 安全失败，绝不调用 apply 或管理员列表，也不创建新申请、加入或退出。
- 读取前捕获会话版本，在读取后、POST 前及响应后检查，阻止换号后旧续执行以新账号写入。
- 撤回成功必须匹配指定申请 ID 且 status=WITHDRAWN；异常 2xx 业务状态不当成功。
- 搜索页传递展示记录的申请 ID，保持忙碌锁；冲突/404 后重新查询，不提示撤销成功、不自动 apply。成功刷新后再显示成功提示，避免被 fetch 清掉。

本轮查询使用既有 GET 详情；该接口原有的过期禁用恢复维护逻辑保留，没有把整个详情接口重新定义为纯 SQL SELECT。正常待审用户无成员关系时不会触发成员恢复。既有明确加入入口仍调用 apply，此修复仅切断撤回→apply。

## 验证

前端新增 `tests/group-withdrawal.spec.cjs` **21 条**。源码修改前同一套测试 **3 通过、18 失败**；修复后 **21/21 通过**。覆盖已知 ID 单 POST、缺 ID 仅 GET、DIRECT 切换、过期/批准/拒绝/已撤回/空状态、旧后端无字段、已是成员、查询失败、审批竞争、异常成功信封、错误申请 ID、换号后续执行、匿名、实际搜索页面参数及提示/刷新、并发点击。

- PASS 前端 `npm run typecheck`、`npm run test:compile`。
- PASS 相关圈子五个测试文件 **44/44**。
- 前端全量 **476 项：469 通过、7 失败**，与上一轮 455/448/7 的失败项一致：音频/书籍提交旧断言、圈子封面加载旧断言、客服分类、反馈文案、帮助引导文案、提醒文案、长期订阅断言。没有宣称全量通过。

后端 `node scripts/p1-03-isolated-regression.cjs`：**4 套、28 项通过**，其中新增真实 PostgreSQL 回归 **13 项**。覆盖本人字段隔离、游客/他人/过期过滤、读取不新增申请和成员、DIRECT 后撤回不加入、已知旧 PENDING 语义、审批先完成、越权/跨圈、重复撤回、Outbox 回滚、审批/撤回并发单一胜者；同时回归既有 group integration、group API E2E、封面展示。

隔离运行器复用 P1-01 的安全机制，仅在本机创建随机名称、标签和 loopback 端口的 postgres:16-alpine 临时容器；覆盖 DATABASE_URL 并隔离 .env/生成客户端环境发现。只在该临时空库迁移和创建测试夹具，结束后检查归属并删除容器与匿名卷。没有连接业务库、执行 seed、操作真实微信或存储对象。

- PASS 后端 `npm run lint`、`npx tsc -p tsconfig.build.json --noEmit`。
- PASS 触达 TypeScript 的 Prettier 与 `git diff --check`。
- BLOCKED 后端 `npm run build`：Prisma generate 重命名 Windows query_engine DLL 失败（EPERM），与上一轮同类阻塞；未停止现有服务或绕过生成步骤。不能声明完整 build 通过。
- 人工检查：新增 ID 只由当前用户过滤后的关系产生；写入仍由原本人/圈子/PENDING 条件鉴权；不新增动态 SQL、日志或第三方依赖。SAST 未配置，未宣称扫描通过。

## 剩余风险与交付

- 前端安全使用新增字段需配套后端支持；旧服务响应没有 ID 时无法完成撤回，但不会以申请/加入兜底。正式上线需要核对版本并真机联调，本轮未部署。
- 已知 ID 后发生审批、拒绝、过期等竞争，保持服务器原有 404/409 或 PENDING 撤回语义，不承诺撤回必胜。未知网络结果先查状态，不能重新申请；重复撤回仍按后端既有规则返回 409。
- 既有 GET 详情的过期禁用恢复机制、完整页面生命周期乱序以及其他申请/加入行为不在本轮重设计范围。
- 未做真机和真实部署环境联调；前端既有七项测试失败、后端完整 build 阻塞均仍存在。

无数据迁移；回滚代码不会撤销已经实际完成的申请撤回，未来上线后的状态恢复需走正式业务流程，不能批量反向修改成员或申请。

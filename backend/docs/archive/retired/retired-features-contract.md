# SCOPE-RETIRE-20261221 产品功能关闭契约


用户本轮明确确认：关闭补卡、书籍阅读与上传、圈内独立任务（groupId 非空且 planId=null）、圈子必做/完成规则和签到。保留个人普通打卡、计划内任务、圈管理与普通附件上传。

## 当前行为

- API 根模块不再挂载 MakeupModule、BookModule；CheckinModule 不再注册签到场次、签到、进度控制器及 WebSocket gateway。相关旧 URL 不再作为产品接口提供，签到 WS 不再接入。
- 新建活动和新模板只接受 CHECKIN；内部/模板事务也拒绝 SIGNIN 和未指定 planId 的圈内活动。活动列表隐藏旧签到、独立任务及个人书籍阅读容器；这些活动详情不可用。旧独立任务可经现有计划 bind 迁入计划后使用。
- 圈子完成规则 PUT 和计划任务解绑 POST 使用关闭守卫返回 404，避免重新启用圈规则或通过解绑产生独立任务。旧 required 接口继续只保存 false；历史完成查询保留。
- 补卡相关 capability 固定关闭；普通打卡拒绝 makeupRequestId 和 bookId，独立任务及旧个人书籍阅读容器不再接受新提交。普通打卡不再因历史活动绑书强制选书；历史版本的书籍快照保留。
- 新建上传未指定 activityId 时只接受 IMAGE（头像/封面）；不再接受书籍文档上传。历史无活动非图片 PENDING 会话 complete 拒绝，UPLOADED 幂等回放保留。活动附件上传继续支持既有类别，但旧独立任务和书籍阅读容器不可申请新上传。
- 文件读取移除圈书架成员专用授权，保留文件所有者、正常头像/封面、历史打卡附件等既有对象级授权。

## 数据、兼容和恢复

不删除数据库历史业务行、storage 对象、Prisma 模型或已提交迁移；历史统计重算、注销清理、解散清理和积压 Outbox 消费兼容保留。旧服务及其历史测试可作为迁移兼容材料，不表示这些能力仍对外开放。普通阅读统计统计的是打卡数据，与书籍阅读入口不同，继续保留。

本卡无 schema 变更，迁移状态检查 N/A。恢复代码入口须重新取得产品范围确认并重新验证消费者与权限；无数据删除，无数据库回滚脚本。本轮未提交、未部署、未修改小程序。

## 验证与状态

状态：实现完成 / Review（本机技术验证通过，待业务/QA 验收），非 Accepted。回归文件：test/retired-product-features.spec.ts；包括产品模块/WS 注册、实际 HTTP 404 无写调用、DTO 边界、内部创建拒绝和上传用途边界。

标准 npm run build 首次失败于 Prisma Windows query_engine DLL 重命名 EPERM；未停止现有进程或绕过记录。最终命令结果在会话交付及此处补充。


最终验证：

- PASS：npm run lint。
- PASS：npx tsc -p tsconfig.build.json --noEmit。
- PASS：npx jest test/retired-product-features.spec.ts test/book-feature-disabled.spec.ts test/feedback-api-retired.spec.ts test/upload-wechat-safety-policy.spec.ts test/file-wechat-review-access.spec.ts test/file-retained-media-policy.spec.ts test/target-checkin-window.spec.ts --runInBand；7 套、42 项通过。
- PASS：本轮触达 TypeScript 文件 Prettier 检查。
- 历史 BLOCKED（已解除）：此前 npm run build 在 prisma generate 阶段 DLL 重命名 EPERM。2026-12-21 本轮定位并轮换旧 DLL 后，标准 npm run build（Prisma generate + tsc）两次退出码 0。
- 全量 Jest 已补验，172 套/963 项通过，见 [全量验证记录](../records/full-jest-retirement-20261221.md)。NOT_RUN：微信真机、部署验收。真实数据库授权/并发补测见下文。保留历史功能测试，不把其直接服务测试视为当前产品入口验收。
- N/A：新迁移、SCA（无 schema/生产依赖变更）。人工安全自查覆盖关闭路由、模板事务绕过、补卡草稿重试、新上传/历史 complete、圈书架文件授权；本轮真实数据库读取授权及并发回归见下文。

A1 补卡/书籍/签到不再注册：模块及 gateway 注册回归通过；A2 旧规则/解绑 HTTP 不产生写操作：真实 HTTP 404 回归通过；A3 新建签到/独立任务及内部事务拒绝、个人 CHECKIN 允许：边界回归通过；A4 书籍文档上传关闭、头像图片用途保留：上传预检回归通过。历史数据未执行清理。


## 2026-12-21 标准构建与隔离数据库补验

DLL 阻塞原因：本机 API 进程 PID 3192 加载了仓库 node_modules/.prisma/client/query_engine-windows.dll.node。成功将旧 DLL 改名为 query_engine-windows.dll.node.retired-validation-20261221140614 后，标准构建能重新生成新 DLL；原 API 进程保持运行，未停止、重启或部署服务。旧 DLL 备份保留供原进程使用，待该进程自然退出后可清理；没有修改 Prisma 引擎或跳过 generate。

新增可重复入口：`node scripts/retained-checkin-isolated-regression.cjs`。仅本地 Docker context、随机命名/标签的 postgres:16-alpine 容器、127.0.0.1 动态端口和空 dotenv 文件；从零执行 migrate deploy 与 status，不使用 db push 替代迁移。测试结束销毁该容器及匿名卷，业务库和业务 storage 对象不参与。该批套件不依赖 Redis，无需启动或修改既有 Redis。

新增 `test/retained-checkin.integration.spec.ts`：真实 PostgreSQL + 真实领域/文件服务 + Nest HTTP 控制器；仅外部微信文本审核和测试身份入口使用替身，不用 mock 证明 DB 授权/额度/事务。覆盖个人及计划任务提交、同键重放/异参冲突、审计/Outbox 单次落库、编辑快照、历史可见性、删除恢复日计数、并发日额度、无活动成员时开放参与自动入成员、历史绑书不再阻断普通提交；还覆盖旧独立任务隐藏/拒绝新提交、绑定计划后恢复使用、正常圈封面授权与书架专用授权关闭。

发现并修正测试问题：

- 首轮 7 套 79 项中 78 通过、1 失败：上传旧夹具仍为圈内独立任务，404 是关闭后的预期行为。改为真实计划内任务并设置 requiredInPlan=false，保留原开放/仅邀请/非成员断言；未放宽产品规则。
- 新增夹具补齐可发现圈可直接申请、计划绑定数据库约束和规则频率字段；原始失败 JSON 保留在 tmp/easyhe-retained-* 对应批次。
- 修正上轮 `retired-product-features.spec.ts` HTTP 测试漏设全局 api 前缀的问题。原 404 不能证明守卫生效；现与产品一致设前缀，并增加正常计划路由 200 对照，关闭路由必须返回 RESOURCE_NOT_FOUND 且无服务写调用。修正后的 20 项针对性测试通过；旧 HTTP 证据以本轮结果替代。

最终完整批次：`node scripts/retained-checkin-isolated-regression.cjs` 退出码 0，8 套、86 项通过、0 失败、0 跳过；迁移 deploy 和 status 均通过，容器及匿名卷已销毁。标准 build、lint、触达文件格式检查均通过；完整测试 TypeScript 检查通过。证据：[Jest JSON](../../../tmp/easyhe-retained-9ad7edfd-062b-4ff1-a475-81399545cb1c/jest.json)、[迁移状态](../../../tmp/easyhe-retained-9ad7edfd-062b-4ff1-a475-81399545cb1c/migrate-status.log)、[运行摘要](../../../tmp/easyhe-retained-9ad7edfd-062b-4ff1-a475-81399545cb1c/summary.json)。测试输出中的模拟存储 503 是故障重试用例的预期结果，非运行失败。未新改产品实现、schema 或生产依赖；仅补测试、隔离运行脚本和验证记录。


2026-12-21 后续全量回归：旧 API 测试已改为真实 AppModule 的关闭边界；历史存储/统计/清理兼容保留。补齐模板创建计划任务的 planId 和幂等校验，最终全量 172 套/963 项通过、0 失败/跳过，标准构建通过。详见 [全量验证记录](../records/full-jest-retirement-20261221.md)。

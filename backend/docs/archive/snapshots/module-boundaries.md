# 当前模块边界

## API 装配

Auth/User/PhoneBinding 管理微信身份、会话、资料/主题、手机号和注销。Group 管理圈子发现、成员/角色、申请、分类/能力和成员记录；Activity 管理普通 CHECKIN 与规则/到期/重开，Plan 管理圈计划和任务绑定。

Checkin 管理普通打卡事务、版本、状态、历史、动态、互动和举报，当前不注册签到。HistoryModule 是空模块，历史查询由 CheckinModule 提供，不能另记一个已实现的日/月/年历史模块。

File 管理上传、对象、受控绑定/访问、审核/回调与清理；Statistics 管理事实、聚合/完成/排行/汇总与校准；Invite 管理邀请/载体/分析；Template 与 Export 保留后端能力，即使小程序对应独立页面未注册。

Notification 管理提醒、微信发送、站内信和互动通知；Help 后端仍有文章/管理/引导状态，前端帮助阅读使用本地内容。Platform 管理微信平台角色；没有密码管理后台。

Book/Makeup/Feedback 模块未在当前 API 根模块挂载。保留的模型/服务/测试与历史消费者不代表开放接口；签到 HTTP/WS、圈子必做写入和计划解绑也不可按旧描述使用。

## Worker 与公共层

Worker 装配 Outbox、文件清理、统计校准、导出、通知、活动到期处理。Audit 记录适用业务变更和敏感读取，避免正文、精确位置、token 和完整手机号。PostgreSQL 是事实来源，Redis/BullMQ 仅承载可恢复异步。

跨领域通过公开服务、同事务协作与版本化事件衔接；对象授权、唯一约束/锁、幂等和消费去重需按实际写路径复核。代码入口见 [AppModule](../../../src/app.module.ts)、[WorkerModule](../../../src/worker.module.ts)、[API 当前索引](api-contract.md)。

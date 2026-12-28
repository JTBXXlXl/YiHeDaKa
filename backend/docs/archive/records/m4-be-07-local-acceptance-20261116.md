# M4-BE-07 本地验收（2026-11-16）


当时状态（2026-11-16）：待联调。M4-BE-06 已在本地实现；前端真机 WebSocket/WSS、生产反向代理和多实例部署仍未签收。本卡未改动数据库 schema。

交付：发起人鉴权场次进度与成员分页 API；按当前有效成员与签到原始记录计算应签、已签、未签和完成率；WebSocket 认证/订阅/推送/重连快照；Outbox 消费提交后 Redis 跨实例信号。推送前复核会话及场次权限，Redis 中断时 HTTP 5–10 秒轮询恢复。

验证：Node 原生 WebSocket 连接与消息协议、本地 PostgreSQL/Redis/BullMQ 已覆盖；包括登录、发起人鉴权、撤权后停止推送、断线重连快照、跨实例 Redis 信号、Outbox 消费后广播及 Redis 广播失败的轮询恢复边界。`npm run format:check`、`npm run lint`、`npm run build`、`npx prisma migrate status`、`npm test` 均通过；完整测试 43 个套件、148 个用例。本卡无 schema 变更，数据库 24 个历史迁移状态为最新。真机 WSS、反向代理与生产量级多实例压测未执行。

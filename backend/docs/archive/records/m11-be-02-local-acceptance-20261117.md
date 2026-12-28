# M11-BE-02 本机验收


当时状态（2026-11-17）：后端实现，待 M11-FE-01 真机联调及 M11-QA-01 正式签收。产品口径由用户批准，见 [m11-pm-02-owner-audio-decisions-20261117.md](m11-pm-02-owner-audio-decisions-20261117.md)。

交付：当前有效版本的 AUDIO 摘要与短期 PREVIEW access；圈主/管理员对象权限；签发前私有对象 HEAD 复核；每次签发写可查询的群管理日志，不含 URL。契约见 [m11-be-02-audio-access-contract.md](../snapshots/m11-be-02-audio-access-contract.md)。

本机测试覆盖普通成员、个人活动、非绑定文件、无效记录、对象大小不符、存储超时、已退圈成员在圈期间记录、`allowViewOthers=false`、审计不含签名 URL。既有 StorageGateway 契约测试覆盖本地预览令牌过期失效和 COS HTTPS 短签。`npm run verify:m11-be-02:migrations` 通过隔离空库全量部署、带审计拒绝回滚、清空回滚与重建。

当次验证（2026-11-17）：定向测试 4 套、18 项通过；`npm test -- --silent` 为 73 套、244 项通过；`npm run build`、lint、Prisma 校验、45 条迁移状态和本卡文件 Prettier 检查通过。全仓 `format:check` 仍有 8 个本卡外文件告警。真实 COS 和微信真机尚未联调，M11-QA-01 未签收。

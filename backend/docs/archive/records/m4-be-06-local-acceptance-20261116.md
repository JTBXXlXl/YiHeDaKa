# M4-BE-06 本地验收（2026-11-16）


历史验收原文：状态：待联调。M4-BE-05 一键签到已在本地实现；产品口径见 [m4-pm-02-signin-makeup-decisions.md](m4-pm-02-signin-makeup-decisions.md)（动态码+风险提示已冻结，静态长效码首期不开放）。真机扫码页面及多实例生产压测尚未签收。

现行对应行为：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。


历史实现说明：交付：45 秒 HMAC 动态码、场次/活动/签发/过期/轮次/jti 绑定；同轮稳定码和到期轮换；扫码成员与状态校验；同成员消费与每场唯一约束；Redis 用户/IP/设备限流；发起人提前关闭；签名密钥生产配置检查。扫码记录、审计和 `Signin.Completed.v1` 原子提交；关闭状态、审计和 `Signin.SessionClosed.v1` 原子提交。`source=QR` 是现有完成事件枚举扩展，不改变 v1 字段结构。

现行对应行为：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。


验证：真实 Redis、PostgreSQL、API 与令牌单测覆盖 45 秒轮换、签名篡改/过期、非成员/关闭场次、多人共享动态码、重复扫码、来源与 jti 持久化、并发限流和 Redis 故障拒绝。隔离空库 24 个迁移部署、本卡 down/redeploy 和迁移状态检查均通过，隔离库已清理。`npm run format:check`、`npm run lint`、`npm run build`、`npm test` 均通过；完整测试为 40 个套件、139 个用例。真实微信真机、静态长效码和生产量级多实例压测未执行。

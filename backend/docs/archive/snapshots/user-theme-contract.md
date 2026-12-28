# 用户主题偏好


2026-12-24：按用户本轮指令，将小程序主题分为「简约」和「卡通」，新增 `grow-together`（一起长大）。分类和插画由前端维护，服务端继续保存单个主题 ID。

2026-12-25：卡通分类新增 `peach-soda`（蜜桃汽水）。仍由前端维护分类与画风；服务端只扩白名单与数据库 CHECK。

`GET /api/v1/me/theme` 与 `PUT /api/v1/me/theme` 均需登录；PUT 请求为 `{ "themeId": "peach-soda" }`，成功返回同一个 themeId。沿用统一响应信封、账号有效性检查、事务内行锁与审计，不接受客户端指定其他用户。

允许值：lavender、mint、sky、apricot、rose、teal、iris、sage、coral、lemon、oat、lilac、grow-together、peach-soda。已有值全部保留，数据库默认和已有账号偏好不变。新设备游客的默认展示由前端决定；登录后恢复账号偏好。

上线顺序：先应用 `20261225110000_peach_soda_theme` 迁移，再发布包含新白名单的 API，最后发布小程序。仅改 API 白名单不足以通过数据库 CHECK 约束。

回滚脚本：`prisma/rollbacks/20261225110000_peach_soda_theme.down.sql`，会把新主题偏好转回 lavender，再恢复旧约束；执行前必须确认环境并备份。无需新增表或重写旧迁移。

验证：既有 `test/user-theme.integration.spec.ts` 遍历完整白名单，覆盖保存、拒绝非法输入、账号隔离、审计失败回滚和数据库约束。隔离数据库可使用 `easyhe_theme_<12位hex>`，要求显式 `EASYHE_P0_ISOLATED=1` 且地址为 127.0.0.1。

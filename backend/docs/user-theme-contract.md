# 用户主题偏好

GET /api/v1/me/theme 和 PUT /api/v1/me/theme 均需登录；PUT 接受 themeId，成功返回保存的值。用户只能修改本人偏好，沿用账号有效性校验、事务锁与审计。

允许值：lavender、mint、sky、apricot、rose、teal、iris、sage、coral、lemon、oat、lilac、grow-together、peach-soda。数据库默认 lavender；前端新设备游客初始展示 grow-together，登录后恢复账号偏好。简约/卡通分类和素材由前端维护，后端保存单个 ID。

新增或调整主题时同步前端常量、后端 DTO 和数据库 CHECK 迁移，按数据库→API→小程序顺序发布。测试见 test/user-theme.integration.spec.ts；在隔离环境验证白名单、账号隔离、审计事务及约束。迁移操作见 [数据库说明](database-migrations.md)。

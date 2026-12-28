# 切换蜜桃汽水报 VALIDATION_FAILED


## 现象

登录态下应用「蜜桃汽水」时，`PUT /api/v1/me/theme` 返回：

```json
{
  "code": "VALIDATION_FAILED",
  "message": "请求参数校验失败",
  "details": { "errors": [{ "field": "themeId", "constraints": ["isIn"] }] }
}
```

## 原因

服务端 `USER_THEME_IDS`（`@IsIn`）与数据库 `users_theme_id_check` 尚未包含 `peach-soda`。小程序前端已有该主题，但账号偏好写入被拒绝。与 2026-12-24「一起长大」上线前同类问题。

## 修复（backend）

1. `src/modules/user/user-theme.dto.ts` 白名单加入 `peach-soda`
2. 迁移 `prisma/migrations/20261225110000_peach_soda_theme`
3. 回滚脚本 `prisma/rollbacks/20261225110000_peach_soda_theme.down.sql`
4. 契约：`docs/user-theme-contract.md`

上线顺序：**先迁移数据库 → 再发布 API → 小程序已可选用**。

本机：

```bash
cd backend
npm run db:migrate:deploy
# 重启 API 进程后重试切换主题
```

线上需对生产库执行同一迁移并发布含新白名单的 API；仅发小程序不够。

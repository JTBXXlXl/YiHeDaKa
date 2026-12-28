# Admin 密码后台正式停用（2026-11-19）


用户指令：正式停用并删除相关代码。

## 已删除

- `src/modules/admin/*`（login / guard / module）
- `apps/admin/create-admin.ts`、`npm run admin:create`
- `AdminBooksController`、`FileComplianceController`（`/api/admin/v1`）
- OpenAPI `/docs/admin` 拆分
- `test/admin-auth.integration.spec.ts`、`public-books.admin-api.e2e.spec.ts`

## 替代

| 原路径 | 现路径 |
| --- | --- |
| `POST /api/admin/v1/auth/login` | （无）微信登录 + 平台角色 |
| 历史条件：`POST /api/admin/v1/books/catalog` | `POST /api/v1/staff/books/catalog`（SUPER）；现行：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。 |
| 历史条件：`POST /api/admin/v1/books/:id/review` | `POST /api/v1/staff/books/:id/review`；现行：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。 |
| `POST /api/admin/v1/files/:id/compliance-delete` | `POST /api/v1/staff/files/:id/compliance-delete` |

## 保留

- Prisma `admin_accounts` / `admin_sessions` 及书本 `reviewedByAdminId` 等历史外键字段（只读兼容，无登录入口）。

## 验证

- Jest：api-contract / staff catalog / staff compliance / book.api / help / feedback / staff-platform **17/17**
- `integrate:m7-fe-04` **9/9**（公开书列表自动化项改为 skipped）

# M9-BE-05 公开书与系统目录契约

路径均以 `/api` 开头。小程序接口使用 `/v1` Bearer，后台接口使用 `/admin/v1` 后台 Bearer；统一 envelope 和 requestId。无新增 Outbox 事件、队列或环境变量。创建、审核、撤回与审计均在单个 PostgreSQL 事务内完成。

## 状态与权限

- 新建用户书：`source=USER_CREATED, visibility=PRIVATE, reviewStatus=NONE, status=ACTIVE`。申请公开：`PENDING`，仍私有；管理员批准：`PUBLIC+APPROVED`；拒绝：`PRIVATE+REJECTED`；作者撤回：`PRIVATE+WITHDRAWN`。撤回或拒绝后可再次申请。归档书不能申请；归档后不在目录、不允许新引用。
- 后台系统书：`source=CATALOG, PUBLIC+APPROVED`，无小程序创建者。普通用户不能设置 `source`、`visibility` 或审核结果。
- 本人书列表仍仅限本人非圈属书。公开目录仅有 `id,title,author,isbn,source,createdAt`，绝不含正文、文件 ID 或签名 URL。
- 作者可管理本人书；后台 `SUPER_ADMIN` 可审核和创建系统书。未授权访问他人书返回 `RESOURCE_NOT_FOUND`。公开书仅扩展引用权，不授予修改/归档权。

## API

- `GET /api/v1/books/discover/public?title=&page=&pageSize=`：登录可用；仅 `ACTIVE+PUBLIC+APPROVED`，标题不区分大小写包含搜索，按创建时间与 ID 倒序。分页默认 1/20，最大 50。
- `POST /api/v1/books/:id/publication-request`：作者申请，重复 `PENDING`/`APPROVED` 幂等返回现态。
- `POST /api/v1/books/:id/withdraw-publication`：作者撤回；重复撤回幂等。
- `POST /api/v1/staff/books/:id/review`：微信会话 + 审核角色，请求 `{decision:"APPROVE"|"REJECT"}`；仅 `PENDING+ACTIVE` 可审核，其他为 `CONFLICT`。写 `reviewedByUserId` 与审计 actorId。
- `POST /api/v1/staff/books/catalog`：微信会话 + `PLATFORM_SUPER`，请求 `{title,author?,isbn?}`，必需 `Idempotency-Key`（8–80 位安全字符）。同键同规范化内容返回原书，异内容 `CONFLICT`。数据库部分唯一索引和事务咨询锁防并发双建。密码 admin 路径已停用。

原 `POST /books` 与圈子创建接口请求/响应向后兼容，仅响应增加 `visibility`、`reviewStatus`。旧私有书迁移为 `PRIVATE+NONE`。`BOOK_NOT_IN_ACTIVITY` 沿用原码；参数错误 `VALIDATION_FAILED`，状态冲突 `CONFLICT`，对象不可见 `RESOURCE_NOT_FOUND`。公开发现不暴露未审核或撤回条目。

## 数据库与恢复

迁移 `20261117180000_m9_be_05_public_books` 增加状态、审核者与约束；`20261117181000_m9_be_05_catalog_idempotency` 增加系统书创建键唯一索引。两条均为本卡新迁移，不覆盖历史。第一条 rollback 在存在公开/审核/系统书时拒绝执行；先备份并前向修复。部署后无需历史回填，既有书默认私有。`npm run verify:m9-be-05:migrations` 在隔离空库执行全量迁移及本卡逆序回滚/重建。

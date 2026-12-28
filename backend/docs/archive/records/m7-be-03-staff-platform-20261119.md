# M7-BE-03 平台角色与运营 API（2026-11-19）


依据：`docx/EasyHe-任务卡.md` M7-BE-03；`m7-pm-02-feedback-platform-roles-decisions-20261119.md` R6–R11。

当时状态（2026-11-19）：**Integrated（本机有条件）**。联调证据见 `m7-be-03-integration-20261119.md`。不替代 `M6-QA-01` / `M7-QA-01`；禁止宣称 Vue/Web 后台交付。

P0-06 增量（本机有条件）：平台 grant/revoke 事务按 UUID 排序锁定操作者和目标用户，锁内重查 ACTIVE 操作者及其 SUPER 权限；grant 还要求 ACTIVE 目标，缺失/注销/禁用统一 404。revoke 保留清理历史目标角色的能力。此锁与账号注销共享；见 [注销契约](../snapshots/account-deletion-contract.md) 和 [P0-06 验证](p0-06-account-deletion-race.md)。

## 实现

- `PlatformRoleService` + `GET /api/v1/me/platform-roles`；SUPER `grant/revoke` under `/api/v1/staff/platform-roles/*`。
- `staffApiPath` → `/api/v1/staff/*`。
- Staff 反馈队列与状态机（claim/assign/priority/reply/notes/wait-user/resolve/close/reopen）。
- 内容举报：平台 MODERATOR/SUPER 可审；`GET /staff/content-reports`。
历史实现说明：- 公开书：`POST /staff/books/:id/review` 写 `reviewedByUserId`；admin 路径过渡保留。

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。

- 合规删：`POST /staff/files/:id/compliance-delete`（`requestedByUserId`）。
- 导出：`GET /staff/export-jobs` 仅 SUPER。
- 帮助写权限改为共用 `PlatformRoleService`（仍仅 SUPER）。
- 迁移 `20261119100000_m7_be_03_staff_reviewers`。

## 验证

| 检查 | 结论 | 摘要 |
| --- | --- | --- |
| `npm run db:migrate:status` | PASS | 75 migrations，schema up to date |
| `npx tsc -p tsconfig.build.json --noEmit` | PASS | |
| `npx prisma generate` | BLOCKED/软 | Windows DLL `EPERM`（类型已含新字段） |
| `npx jest test/staff-platform.integration.spec.ts` 等 | PASS | staff 3 + help 3 + feedback 3 = 9/9 |
| eslint（本卡新增 staff/platform 文件） | PASS | `content-report.service` 存量 enum 比较告警未纳入本卡失败 |

### 2026-11-19 再领复核

用户指定领取本卡；核对已 **Self Test（有条件）**，实现齐备无需新编码。

| 检查 | 结论 |
| --- | --- |
| `npm run db:migrate:status` | PASS（75 / up to date） |
| `npx tsc -p tsconfig.build.json --noEmit` | PASS |
| `npx jest` staff + help + feedback | **9/9 PASS** |

仍阻塞：`M6-QA-01` / `M7-QA-01` 未签收；admin 密码后台迁出正式停用交 QA/M8；不宣称 Accepted。

## 迁出说明（R11）

历史实现说明：运营主路径已可微信会话调用。**2026-11-19：** `/api/admin/v1` 密码后台运行时代码已删除；目录书 `POST /staff/books/catalog`、合规删走 staff。

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。


## 下游

历史实现说明：- FE：`M7-FE-04` 平台运营壳按 `GET /me/platform-roles` 显隐；工单处理页对接 staff 工单 API。

现行对应行为：反馈工单 API 未挂载、工单页未注册；当前求助为本地帮助与小程序客服，平台举报/帮助管理保留。

- QA：`M7-QA-01` 角色矩阵与真机。

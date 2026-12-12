# M8-BE-03 账号注销契约

依据：[m8-pm-01-account-deletion-decisions-20261119.md](m8-pm-01-account-deletion-decisions-20261119.md)（有条件冻结）。  
状态：**有条件 Self Test 可验收**；不替代 M7/M8 QA Accepted。

## 接口

| 方法 | 路径 | 请求 | 成功 data |
| --- | --- | --- | --- |
| GET | `/api/v1/me/account-deletion/preflight` | 无 | `{ canDelete, blockers[], groupOwnerIds?, groupAdminIds? }` |
| POST | `/api/v1/me/account-deletion` | `{ confirm: true }` | `{ id, status: "DELETED", deletedAt }` |

均需有效 access token。`confirm` 必须为字面 `true`，否则 `400 VALIDATION_FAILED`。

## 阻断（`blockers`）

| 理由码 | 条件 |
| --- | --- |
| `GROUP_OWNER` | 仍为任一 ACTIVE 圈 ACTIVE OWNER |
| `GROUP_ADMIN` | 仍为任一 ACTIVE 圈 ACTIVE ADMIN |
| `PLATFORM_ROLE` | 仍持有 `platform_user_roles` |
| `OPEN_FEEDBACK_ASSIGNEE` | 作为 assignee 的 OPEN / IN_PROGRESS / WAITING_USER 工单 |

有阻断时 POST 返回 `409 ACCOUNT_DELETION_BLOCKED`，`details.blockers` 同预检。个人/群活动 OWNER **不**单独阻断。

## 同步效果（同事务）

1. `users.status=DELETED`，`deletedAt` 写入；`nickname=已注销用户`，`avatarUrl/bio/unionid=null`，`openid=deleted:{userId}`（释放原微信）。
2. 全部未撤销会话 `revokedAt`；后续 access/refresh → `SESSION_INVALID` 或登录 `ACCOUNT_DISABLED`。
3. 手机绑定行：`UNBOUND` + 密文/hash/mask 清除为占位；工单联系电话密文抹掉。
4. 删除本人 `platform_user_roles`、`inbox_messages`、`reminder_rules`、`wechat_subscription_grants`；偏好 `incomplete_opt_out=true`。
5. 取消本人 PENDING/PROCESSING 导出为 `CANCELLED`。
6. 擦除本人打卡位置的 lat/lon/address/accuracy（行保留）。
7. 本人 UPLOADED/BOUND/DELETING 文件入队 `FileDeletionReason.ACCOUNT_DELETION`（对象异步物理删，元数据保留）。
8. 审计 `AUTH_ACCOUNT_DELETED`（metadata 仅布尔，禁手机号/坐标）；Outbox `Auth.AccountDeleted` v1 `{ userId }`。

已 `DELETED` 再 POST：幂等返回注销摘要（200）。预检对已注销返回 `409 ACCOUNT_ALREADY_DELETED`。

## 同微信再注册

允许。原 openid 已挪走；新登录创建**新** `userId`，旧圈子/打卡挂 tombstone，不合并。

## 错误码

| HTTP | code | 场景 |
| --- | --- | --- |
| 400 | `VALIDATION_FAILED` | `confirm !== true` |
| 401 | `SESSION_INVALID` | 未登录/会话失效 |
| 409 | `ACCOUNT_DELETION_BLOCKED` | blockers 非空 |
| 409 | `ACCOUNT_ALREADY_DELETED` | 预检时已注销 |

## 迁移

`20261120090000_m8_be_03_account_deletion`：`FileDeletionReason.ACCOUNT_DELETION`、`users.deleted_at`、`submission_locations` lat/lon 可空。  
回滚：`prisma/rollbacks/20261120090000_m8_be_03_account_deletion.down.sql`（枚举值不移除）。

# M8-BE-03 账号注销契约


依据：[m8-pm-01-account-deletion-decisions-20261119.md](../records/m8-pm-01-account-deletion-decisions-20261119.md)（有条件冻结）。  
状态：**有条件 Self Test 可验收**；不替代 M7/M8 QA Accepted。

## P0-06 注销与管理身份写入协调

预检仅供展示，不能作为确认注销的授权结果。确认注销在同一 `READ COMMITTED` 事务中先锁定本人 `users` 行，再复核账号及全部阻断条件；并发确认等待后读到 DELETED 时返回同一注销摘要，不重复审计/事件。不能仅依靠事务外预检或 SERIALIZABLE 的旧快照。

平台角色授予/回收、圈管理员授予/回收、圈主转让及创建圈子的 OWNER 写入共用用户行锁协议：涉及多名用户时按规范化 UUID 排序，一次锁齐；新增身份只允许 ACTIVE 账号。管理身份先提交则后续注销返回 `409 ACCOUNT_DELETION_BLOCKED`；注销先提交则后续身份授予返回 `404 RESOURCE_NOT_FOUND`（用户不存在或不可用）。平台 SUPER 权限在锁内重新复核，避免只依赖早先的角色检查。圈内到期恢复跳过非 ACTIVE 账号。

圈内变更保留先锁 group、再锁参与用户的顺序；注销只锁用户，不加 group 行锁，阻断查询为 MVCC 读取，避免引入 user→group 的反向等待。角色撤销可处理历史已注销目标，新增身份不可；原权限校验仍先于目标状态错误的返回。

没有新增阻断类型或数据库迁移。已关闭的反馈模块不重新开放，遗留未结工单阻断仍在注销事务内查询；将来若恢复受理人写入口，必须接入同一用户锁协议。直接 SQL/外部脚本绕过协议不受服务层保护。隔离 PostgreSQL 回归与限制见 [P0-06 验证记录](../records/p0-06-account-deletion-race.md)。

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

# 圈子契约

## 发现与公开摘要

`GET /api/v1/groups/discover`、`GET /api/v1/groups/discover/:id` 提供 ACTIVE 且 DISCOVERABLE 圈子的推荐及公开摘要；私有或不存在返回 404。`GET /api/v1/groups/search` 使用可选认证，仅搜索可发现圈子；无效 Bearer 返回 401。

游客 myRole、applicationStatus 为 null。登录用户待审申请旁返回本人的 applicationId，用于撤回，不返回他人的申请 ID。公开封面仅签发符合审核要求的短期 PREVIEW URL；live 模式非作者只获得当前对象审核通过的封面标识。

公开圈排行 `GET /api/v1/groups/discover/:id/completion-leaderboard` 仅接受 GROUP 范围，返回名次、成绩、昵称和头像，userId 为空。公开 today/feed 仅返回脱敏动态摘要，不提供正文、媒体或成员 ID；完整记录和互动写入要求成员及对象授权。

## 创建、加入与成员

路径前缀 /api/v1；除 discover 和可选认证 search 外需要微信会话。POST /groups 要求 8–80 位 Idempotency-Key，同用户同键同参复用，异参 409。名称 2–60 字、描述最多 500 字；可设置 visibility、joinPolicy、showMemberList、coverFileId、tags。tags 最多 5 个、每个最多 12 字；更新 coverFileId=null 清除封面。

- GET /groups/mine：有效成员圈及待审申请圈，稳定倒序分页。
- GET /groups/:id：有效成员完整详情；可发现圈的登录非成员只得公开摘要；ACTIVE 私有圈且调用者从未以有效成员加入时返回 403 `GROUP_INVITE_REQUIRED`（与伪造/不存在 ID 的 404 可区分）；退圈、禁用后再访详情仍 404。
- PATCH /groups/:id：OWNER/ADMIN 修改资料和设置。
- GET /groups/:id/members：按成员目录与当前管理能力授权，分页返回有限资料。
- POST /groups/:id/applications：仅可发现圈；DIRECT 直接加入；APPROVAL 建立或复用本人有效待审申请。私有圈裸申请返回 403 `GROUP_INVITE_REQUIRED`，须走 [邀请流程](invite-contract.md)。
- GET /groups/:id/applications：管理者查看申请。
- POST /groups/:id/applications/:applicationId/approve 或 reject：管理者处理。
- POST /groups/:id/applications/:applicationId/withdraw：本人撤回待审申请。

私有圈加入使用 [邀请流程](invite-contract.md)。重复加入和并发审核由事务、唯一约束与状态条件更新保护。已处理申请再次处理返回 409；其余不可读对象仍统一 404，有读无写返回 403；私有圈「存在但未受邀」单独使用 `GROUP_INVITE_REQUIRED`。请求体拒绝未声明字段，分页默认 1/20、最大 100。

圈子创建、更新和成员申请状态变更在适用事务内写业务、审计和 Outbox。名称、描述和标签在写入前执行内容安全校验；失败修改稿见 [审核草稿](content-safety-draft-contract.md)。管理、分类、能力、转让与解散见 [管理契约](group-management-contract.md)。

# M2-BE-04 邀请契约 v1（待联调）

P1-01 增量：活动有效状态为 PUBLISHED 且未到 `endAt` 才可新建邀请或生成载体；到期即使 Worker 尚未落库，创建仍按不可用目标返回 404，载体验证返回 409，code/scene 解析返回 `UNAVAILABLE`。邀请自己的过期/撤销/额度规则与圈邀请规则不变；实际新加入仍在活动行锁内复核截止时间。既有 claim 的重复查询不新增成员/消耗次数。显式重开后的可用性按当前新窗口及邀请自身有效性重新计算，未隐式撤销旧邀请。

设计依据：任务卡 M2-BE-04、首期设计方案邀请模型与加入流程、群组/活动既有权限。M2-BE-04 与骨架中的 `GET /invites/:token`、`POST /invites/:token/join` 路径有一项明确偏差：邀请码是权限凭证，现有请求日志会保留 URL 路径，因此改为请求体传输；该路径此前未实现，无现有 API 消费者。M2-FE-04 须使用下述路径。

全部路径在 `/api/v1/invites` 下，要求有效 access token；使用公共响应信封和 requestId。请求体 DTO 严格拒绝多余字段。创建限流每分钟 10 次，解析 30 次，加入 20 次；全局限流仍适用。

| 方法 | 路径 | 规则 |
| --- | --- | --- |
| POST | `/invites` | 创建群组或活动邀请；返回明文 code 一次 |
| POST | `/invites/resolve` | 请求体 `{code}`；返回目标摘要与 ACTIVE/EXPIRED/REVOKED/EXHAUSTED/UNAVAILABLE |
| POST | `/invites/join` | 请求体 `{code}`；返回 ACTIVE/PENDING/REJECTED 等加入结果 |
| POST | `/invites/:id/revoke` | 仅创建者撤销，重复返回 REVOKED |
| POST | `/invites/:id/claims/:claimId/approve` | 活动创建者批准活动加入申请 |
| POST | `/invites/:id/claims/:claimId/reject` | 活动创建者拒绝活动加入申请 |

创建请求：`targetType` 为 GROUP 或 ACTIVITY，`targetId` 为 UUID；可选 `targetUserId`、`expiresAt`、`maxUses`。默认 7 天，允许 5 分钟到 30 天；`maxUses` 1–10000。GROUP 邀请由 ACTIVE OWNER/ADMIN 创建；ACTIVITY 邀请由已发布活动的创建者创建。目标用户限制仅允许指定用户解析和加入，其他用户得 404。32 字节随机 code 使用 base64url（43 字符），数据库仅存 SHA-256 哈希；明文 code 仅在创建响应返回，服务端无法按 invite ID 找回。M2-BE-05 生成载体时须由创建端提交 code 并验证哈希，或新建邀请；不得尝试从哈希还原。未登录时前端只在本地短暂保留 code，登录后再请求解析，不能持久化到普通日志。

M2-BE-05 已新增扫码场景别名及四种载体接口，见 [邀请载体契约](invite-carrier-contract.md)。原 `resolve`/`join` 请求体 code 接口保持不变；扫码入口使用 `resolve-scene`/`join-scene`。

群组 DIRECT 邀请可加入私有群；APPROVAL 邀请生成既有 `group_applications` 申请，审核仍使用群组审核接口。活动 DIRECT 邀请创建活动成员；APPROVAL 生成 `invite_claims` 待审记录，活动创建者通过本契约审核。群活动邀请要求加入者先是该群 ACTIVE 成员；未满足时返回 403。重复加入按同一邀请与用户的唯一 claim 返回稳定结果，不重复计数/事件；群审核后重复请求读取当前群成员与申请结果。已退出/移除（`LEFT`/`REMOVED`）的用户可用**仍有效**的原群邀请码再次 `join`：服务端复用既有 claim、调用 `joinViaInvite` 恢复 ACTIVE，不额外消耗 `maxUses`。邀请已撤销/过期/耗尽时仍 409。DISABLED 成员不可再入。每个新 ACTIVE/PENDING claim 消耗一次 `maxUses`，拒绝也不释放次数。邀请过期、撤销或耗尽后，新的加入返回 409；受限目标不匹配或无权资源返回 404。

邀请创建、加入、撤销、活动审核与相关群组/活动更新、审计、Outbox 在同一 PostgreSQL 事务。事件 `Invite.Created/Revoked/Joined/JoinRequested/JoinApproved/JoinRejected.v1` 只带 inviteId、actorId 及必要的 targetType/targetId/userId/claimId，不含 code、codeHash、标题、正文。群组与活动原有成员事件继续发送，后续 M2-BE-05 的载体统一解析本邀请码，M2-BE-06 的渠道统计须复用事件 ID。无新增队列或环境变量。

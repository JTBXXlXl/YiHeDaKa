# M2-BE-01 群组契约 v1（待联调）


> 2026-12-21：圈内独立任务和圈子必做/完成规则关闭；PUT /groups/:id/completion-rule 返回 404。个人活动、计划内任务和圈管理规则保留。见 [关闭契约](../retired/retired-features-contract.md)。

P1-03（2026-12-21）：登录用户的圈详情公开摘要、搜索结果和我的圈子，在 `applicationStatus=PENDING` 旁新增可选 `applicationId`，只来自当前请求用户本人且尚未过期的待审申请。搜索游客该字段为 null；不会暴露其他申请人的 ID。无本人有效待审时为 null（完整成员详情可省略）。既有详情权限、申请有效期、审批和撤回规则保留，无新表或迁移。

撤回使用已知申请 ID 调用 `POST /groups/:id/applications/:applicationId/withdraw`；客户端缺 ID 时仅 GET 详情核查，不能调用 `POST /applications` 来获取 ID。后者在 DIRECT 会加入、在申请过期后可能重新创建申请。旧后端仍未提供 ID 时，客户端安全报错并要求刷新，不回退申请。明确 WITHDRAWN 才提示撤销成功；审批已完成、重复撤回等既有 409 须重读状态，不能转成重新申请或退出圈子。已知过期但数据库仍为 PENDING 的 ID 继续按原撤回语义处理，本轮没有修改其有效期规则。见 [P1-03 回归记录](../records/p1-03-withdrawal-safety.md)。

2026-11-25 访客增量：ACTIVE 且 DISCOVERABLE 圈子的推荐列表与公开详情增加 `coverUrl`，只返回审核通过的封面图片的短期 PREVIEW URL，无可用封面时为 null。微信审核 `live` 模式下，非封面作者的公开详情、搜索列表、成员详情与“我的圈子”列表也只在当前封面对象审核通过后返回 `coverFileId`；作者仍可看到本人待审封面 ID。`GET /api/v1/groups/discover/:id/completion-leaderboard` 仅接受 `scopeType=GROUP`，返回名次、成绩、昵称及头像，`userId` 为空；`GET /api/v1/groups/discover/:id/checkins/today|feed` 返回只读动态摘要（标题、作者昵称和头像、时间、互动计数；不含正文摘要、媒体类型和成员 ID），已隐藏内容不返回。非公开或非 ACTIVE 圈子返回 404。成员列表、打卡详情、互动写入及原成员排行榜的鉴权不变。

2026-11-25 增量：`GET /api/v1/groups/search` 允许未登录访问，仅搜索 ACTIVE 且 DISCOVERABLE 的圈子。游客的 `myRole`、`applicationStatus` 为 `null`；携带有效 Bearer token 时保留当前用户的成员和申请状态，无效 token 返回 401。`GET /groups/mine`、原圈详情与加入接口仍要求登录。原有游客入口 `GET /groups/discover` 保持可用。新增 `GET /groups/discover/:id`，游客仅可查看 ACTIVE 且 DISCOVERABLE 圈子的公开摘要；私有或不存在的圈子返回 404。文件访问授权接口仍需登录，公开圈封面的短期 URL 由圈子公开摘要提供。本增量覆盖下文“所有接口需要 access token”的旧描述。

本地验收见 [M2-BE-01 本地验收记录](../records/m2-be-01-local-acceptance-20261114.md)。本契约供 FE/联调使用，不代表里程碑已验收。

M12-BE-02 增量：创建/更新可提交 `coverFileId`（图片 UUID）与 `tags`（最多 5 个、每个最多 12 字）；更新时 `coverFileId: null` 清除封面。详情返回 `coverFileId`、`tags`、圈主昵称头像；旧圈默认无封面、空标签。`memberCount` 仍仅统计有效成员。私有圈非成员无法查看详情或访问封面；可发现圈的登录用户可见公开摘要及封面。`GET /groups/search?q=关键词&page=1&pageSize=20` 搜索可发现圈名；`GET /groups/mine` 返回有效成员圈及待审申请圈，均稳定倒序分页。

补充：`POST /groups` 必须携带 8–80 位的 `Idempotency-Key`。同一用户同键同参返回首次创建的群组；同键异参返回 409。此规则由同卡第二迁移 `20261114053000_m2_be_01_group_creation_idempotency` 的唯一约束保证。回滚须先执行第二迁移的 down，再执行第一迁移的 down。

产品规则见 [产品决策](../records/product-decisions-m1-m2-groups.md)。成员/管理/加入等接口需要 access token；discover 公开接口无需登录，search 使用可选认证且无效 token 返回 401。成功与错误使用公共响应信封、`requestId` 和 `/api/v1` 路径。无权读取与不存在均返回 `RESOURCE_NOT_FOUND`；可读取但角色不足返回 `FORBIDDEN`；已处理申请返回 `CONFLICT`。请求体严格拒绝未声明字段。分页 `page=1`、`pageSize=20`，最大 100。

| 方法 | 路径 | 权限 | 结果 |
| --- | --- | --- | --- |
| POST | `/groups` | 登录 | 创建群和唯一 OWNER；`name` 2–60 字、`description` 至多 500 字，`visibility`、`joinPolicy`、`showMemberList` 可选 |
| GET | `/groups/:id` | ACTIVE 成员，或可发现群的登录用户 | 成员得完整详情，非成员仅得公开摘要 |
| PATCH | `/groups/:id` | OWNER/ADMIN | 修改基础设置，写审计与 `Group.Updated.v1` |
| GET | `/groups/:id/members` | OWNER/ADMIN，或开启目录时的 ACTIVE MEMBER | 稳定分页，仅返用户 ID、昵称、头像、角色、状态、加入时间 |
| POST | `/groups/:id/applications` | 可发现群登录用户 | DIRECT 立即成为成员（若仍有未过期 PENDING，先过期再直加）；APPROVAL 生成待审申请；APPROVAL 下重复请求返既有 PENDING |
| GET | `/groups/:id/applications` | OWNER/ADMIN | 待审申请分页 |
| POST | `/groups/:id/applications/:applicationId/approve` | OWNER/ADMIN | 原子批准并激活成员 |
| POST | `/groups/:id/applications/:applicationId/reject` | OWNER/ADMIN | 驳回申请 |
| POST | `/groups/:id/applications/:applicationId/withdraw` | 申请人 | 撤销待审申请 |

私有群的邀请入口属于 M2-BE-04；本卡不接受裸群组 ID 加入私有群。重复 `POST /applications` 由 `(group_id,user_id)` 事务锁及待审唯一索引保证幂等；审核用状态条件更新，已处理申请再次提交返回 409。群组创建与更新、申请、批准/拒绝/撤销按适用事务写业务、审计和 Outbox；可展示名称/说明等在写入前按当前内容安全策略审核，不能笼统写成不调用外部服务。事件使用原 Outbox v1 信封，新增 `Group.Created`、`Group.Updated`、`Group.MemberJoined`、`Group.JoinRequested`、`Group.JoinApproved`、`Group.JoinRejected`、`Group.JoinWithdrawn`，版本均为 1，payload 仅有 actorId、必要的 userId/applicationId，不含用户正文和隐私信息。Worker 对 Group.JoinApproved/JoinRejected 已使用邀请统计投影，其他 Group 事件按 EventHandlerRegistry 当前注册处理，不能概括为全为空操作。

本卡新增迁移 `20261114045148_m2_be_01_groups`，回滚脚本仅供隔离库和无后续迁移时使用。M2-BE-02 将复用角色、成员和群状态；M2-BE-04 将通过群组领域服务接入私有邀请，不应绕过加入规则直接写表。前端 M2-FE-01 应区分公开摘要、待审、已加入、被拒绝、过期和权限不足。

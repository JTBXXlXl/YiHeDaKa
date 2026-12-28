# M2-BE-02 群组管理契约 v1（待联调）


P0-06：设置/取消管理员与圈主转让在 group 行锁后按 UUID 排序锁定操作者及目标用户；新增管理身份还须确认用户为 ACTIVE。创建圈子的 OWNER 写入亦与注销协调；自动到期恢复不激活已注销/禁用账号。目标不可用统一 404，原角色权限、管理员上限、成员状态、转让确认、幂等及审计/Outbox 事务边界不变；无权限调用不返回目标用户状态。详见 [注销契约](account-deletion-contract.md) 和 [回归记录](../records/p0-06-account-deletion-race.md)。

M8-SAFE-01 群管理原因失败恢复（代码已有实现；外部运行验收见具体记录）：移除、禁用、恢复普通成员前先核对当前管理权与目标状态；非空原因微信审核失败时，成员状态不变，只保存本人加密 `GROUP_MANAGEMENT` 私有稿与 `CONTENT_ACTION_NEEDS_EDIT` 固定站内信。本人可用 `POST /groups/:id/members/:userId/:action/drafts/:draftId/update|retry` 编辑并显式重试，其中 `:action` 为 `remove`、`disable` 或 `enable`；群组、目标成员与动作固定，禁用稿还可编辑期限。重试复核权限、状态及微信结果，通过后在原管理事务内按草稿更新时间消费，再写成员状态、管理日志、审计和 Outbox。草稿编辑不延长首次创建起 7 天期限。迁移 `20261126124500_m8_group_management_drafts` 扩展草稿类型 CHECK；原开发记录当时目标库未部署、相关联调未完成；不能由该旧记录推断今天的部署状态。

M14-BE-02 增量：`GET /groups/:id/members` 支持可选 `q`（昵称包含匹配）、`role`、`categoryId` 筛选，只返回当前圈有效成员。`GET|POST /groups/:id/member-categories` 查询/创建分组；`POST|DELETE /groups/:id/member-categories/:categoryId/members/:userId` 加入/移出分组；`DELETE /groups/:id/member-categories/:categoryId` 软删分组。OWNER/ADMIN 可写，具备 `MANAGE_CATEGORIES` 能力的有效 MEMBER 亦可写。`GET /groups/:id/members/:userId/capabilities` 供 OWNER 查看成员或成员查看本人能力；OWNER 通过 `PUT|DELETE /groups/:id/members/:userId/capabilities/:capability` 对有效 MEMBER 授予/撤销 `MANAGE_MEMBERS` 或 `MANAGE_CATEGORIES`。能力即时校验，退圈、移除、禁用、角色变更、解散时回收。详见 [M14-BE-02 设计](../records/m14-be-02-design-20261118.md)。

M8-SAFE-01 增量（代码已有实现；外部运行验收见具体记录）：成员分组创建时名称微信审核失败会保存本人 `CATEGORY_EDIT` 加密稿，原分组不创建；`POST /api/v1/groups/:id/member-categories/drafts/:draftId/update|retry` 供本人编辑名称、显式重试。目标圈固定，操作人须仍具备当前分类管理权限；重试重新审核名称，并在创建事务内按草稿更新时间消费，保持既有审计与 Outbox。过期、他人或错目标统一不可见。草稿迁移后的真实数据库并发与 HTTP 鉴权联调待完成。

规则依据：[产品规则决策记录](../records/product-decisions-m1-m2-groups.md)及当前 GroupManagementService。路径均为 `/api/v1/groups/:id/*`，要求有效 access token，使用公共响应信封和 requestId。参数 UUID、原因长度（1–500 字）、禁用到期时间、分页严格校验；未声明字段拒绝。资源不存在或调用方不在 ACTIVE 成员中返回 404；当前成员但角色不足返回 403；状态冲突返回 409。所有管理写入先锁群组行，再校验当前角色与目标状态，业务变更、`group_management_logs`、普通审计及 Outbox 同事务提交。重复请求按最终状态返回当前结果且不产生第二次事件或审计；同一资源上的并发操作由群组行锁串行化。

M8-SAFE-01 增量：移除成员、禁用成员及恢复成员时填写的原因会展示在有权限的管理日志中，因此在写入前调用微信文本审核；`risky`、`review`、超时或接口不可用时不改变成员状态，也不写管理日志、审计或 Outbox。空的可选原因免审核；同理由的重复禁用直接返回原状态，不重复送审。生产环境必须启用内容安全 `live` 模式。

| 方法 | 路径 | 权限 | 规则 |
| --- | --- | --- | --- |
| DELETE | `/members/:userId` | OWNER/ADMIN | 仅移除 ACTIVE 普通成员，保留历史；重复移除返回当前 REMOVED |
| PUT | `/admins/:userId` | OWNER | 目标为 ACTIVE MEMBER；重复设置返回当前 ADMIN |
| DELETE | `/admins/:userId` | OWNER | 目标为 ACTIVE ADMIN；重复取消返回当前 MEMBER |
| POST | `/members/:userId/disable` | OWNER/ADMIN | 仅 ACTIVE 普通成员；`reason` 必填，可选 `until`（服务端时间之后、最多一年）；重复同理由同状态返回当前结果 |
| POST | `/members/:userId/enable` | OWNER/ADMIN | 仅 DISABLED 普通成员；重复恢复返回当前 ACTIVE |
| POST | `/leave` | ACTIVE ADMIN/MEMBER | 标记 LEFT；OWNER 必须先转让；重复退出返回 LEFT |
| POST | `/transfer-owner` | OWNER | 目标为 ACTIVE 成员；`confirm: true` 必填，角色交换及 owner_id 原子变更 |
| POST | `/dissolve` | OWNER | `confirm: true` 必填，标记 DISSOLVED；不删除成员、申请或历史；同事务结束已发布活动/计划、PENDING 申请 EXPIRED、OPEN 签到场 CLOSED、PENDING/APPROVED 补卡 EXPIRED；重复解散返回 DISSOLVED |
| GET | `/management-logs` | OWNER/ADMIN | 按 `createdAt DESC, id DESC` 分页，仅返回动作、操作者/目标 ID、原因、状态前后快照、requestId 和时间 |

组管理员仅可操作普通成员，不可操作 OWNER/ADMIN。OWNER 可设置/取消 ADMIN，但不能移除、禁用自己；转让后原群主变为 ACTIVE MEMBER。禁用期限到达后，群组服务在下一次权限检查/管理查询时原子恢复为 ACTIVE，留下 `AUTO_ENABLE` 审计与事件；无访问流量时恢复可能延迟，后续调度器可主动调用相同领域操作。禁用期间不能加入新活动或提交；活动模块接入时必须复用群组有效成员策略。退出/移除者仅可查看本人历史；群组成员身份不赋予他人打卡正文权限。

事件均为 Outbox v1：`Group.MemberRemoved`、`Group.AdminGranted`、`Group.AdminRevoked`、`Group.MemberDisabled`、`Group.MemberEnabled`、`Group.MemberLeft`、`Group.OwnerTransferred`、`Group.Dissolved`，另有自动恢复 `Group.MemberAutoEnabled`。payload 仅包含 actorId、targetUserId（若适用）、before/after 的角色或状态枚举；不含原因、手机号、正文。M2-BE-03 已接入活动：解散群组时同事务结束已发布活动、拒绝新建及发布草稿，并为被结束活动写 `Activity.Ended`。M2-FE-02 需在转让、解散前二次确认；所有成功操作后刷新当前身份与按钮权限。

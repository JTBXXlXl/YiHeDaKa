# 站内信回到修改稿：前后端联调设计（2026-11-26）


## 现状与根因

- 后端 `GET /api/v1/inbox` 对有效的内容安全消息返回 `targetId`（修改稿 ID）、`draftKind`、`draftDecision`、`draftExpiresAt`；`canOpen` 只表示打卡详情是否可打开，不表示修改稿是否可打开。
- 小程序 `pages/inbox/index.ts` 目前只对 `CONTENT_EDIT_NEEDS_EDIT + PROFILE_EDIT` 导航。其他内容安全消息均走 `submissionId` 判断并提示“暂无详情入口”；`pages/inbox/index.wxml` 也用 `!canOpen` 显示“无详情入口”。
- 小程序只有资料页接入了 `GET /content-safety/drafts/:id` 和专用 update/retry。其他编辑页不会读取修改稿；直接传 `draftId` 跳页会误走普通创建或更新接口，可能重复创建。
- 后端草稿有 15 种 `kind`，同一种 `kind` 可能有创建、更新或多个动作。仅凭站内信 `kind` 或 `draftKind` 无法确定最终页面和专用接口，必须读取本人草稿详情中的 `targetId` 与 `snapshot`。

## 入口契约

1. 站内信消息的 `kind` 以 `CONTENT_` 开头且以 `_NEEDS_EDIT` 结尾、`targetId` 和 `draftKind` 均存在时，显示“去修改”并允许点击。普通互动仍按 `canOpen + submissionId` 打开打卡。
2. 点击后先调用 `GET /content-safety/drafts/:draftId`。服务端继续负责本人鉴权、7 天期限及解密；前端校验详情 `id === targetId` 且 `kind === draftKind`，再分发到相应编辑页。不要把解密后的 `snapshot` 拼进 URL、日志或持久缓存；URL 仅放 `draftId`。
3. 草稿失效、无权、已删除时显示“修改稿已失效”，刷新站内信。未知类型显示明确的“此类型暂不支持修改”，不能跳转普通编辑页。
4. 编辑页在 `onLoad` 读取草稿，使用 `snapshot` 填充表单，并保留草稿 ID。保存按钮先调该业务专用 `update`，再由用户明确点击“重新提交”调 `retry`；`retry` 成功后清除草稿态并进入原成功页。审核再次失败时保留草稿和用户输入。
5. 不以 `draftDecision` 推断能否重试；`RISKY`、`REVIEW`、`UNAVAILABLE` 都要允许用户修改后重试。以后端详情、业务权限和重试结果为准。前端不自行延长 `expiresAt`。

## 分发与页面落点

| 草稿类型 | 判别依据 | 小程序落点 | 后端专用接口族 |
| --- | --- | --- | --- |
| `PROFILE_EDIT` | 固定 | `profile-edit`，已有闭环 | `/me/profile/drafts/:draftId` |
| `GROUP_EDIT` | 详情 `targetId` 空/非空 | `group-create` / `group-edit` | `/groups/drafts/:draftId/*` / `/groups/:id/drafts/:draftId/*` |
| `ACTIVITY_EDIT` | 详情 `targetId` 空/非空 | `activity-create` / 活动编辑入口 | `/activities/drafts/:draftId/*` / `/activities/:id/drafts/:draftId/*` |
| `PLAN_EDIT` | 详情 `targetId` 空/非空 | `plan-create` / 计划编辑入口 | `/groups/:groupId/plans/drafts/:draftId/*` / `/plans/:id/drafts/:draftId/*` |
| `TEMPLATE_EDIT` | 详情 `targetId` 空/非空 | `template-edit` 创建/编辑态 | `/activity-templates/drafts/:draftId/*` / `/activity-templates/:id/drafts/:draftId/*` |
| `CHECKIN_SUBMISSION` | `snapshot` 中活动 ID | `checkin-submit` | `/checkins/activity/:activityId/drafts/:draftId/*` |
| `INTERACTION` | `snapshot` 中打卡 ID、互动类型 | `checkin-detail` 的评论/点评编辑态 | `/checkins/:id/interactions/drafts/:draftId/*` |
| 历史条件：`MAKEUP_ACTION` | `snapshot` 是申请还是审批 | `makeup-apply` / `makeup-requests` | `/activities/:id/makeup-requests/drafts/:draftId/*` / `/makeup-requests/:id/drafts/:draftId/*`；现行：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。 |
| `REPORT_ACTION` | `snapshot` 是创建还是处理 | 举报创建/处理入口 | `/content-reports/:id/drafts/:draftId/*` / `/content-reports/:id/review/drafts/:draftId/*` |
| `CHECKIN_ACTION` | `snapshot` 的动作 | 打卡详情的状态/版本操作 | `/checkins/:id/status-drafts/:draftId/*` / `/checkins/:id/version-drafts/:draftId/*` |
| `GROUP_MANAGEMENT` | `snapshot` 的动作和成员 ID | `group-manage` | `/groups/:id/members/:userId/:action/drafts/:draftId/*` |
| `CATEGORY_EDIT` | 圈子 ID | 圈成员分类管理入口 | `/groups/:id/member-categories/drafts/:draftId/*` |
| 历史条件：`SIGNIN_EDIT` | 活动 ID | `signin-host` | `/activities/:id/checkin-sessions/drafts/:draftId/*`；现行：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |
| `HELP_EDIT` | 文章 ID | 帮助文章管理入口 | `/help/manage/articles/:id/drafts/:draftId/*` |
| `UPLOAD_INTENT` | `snapshot` 上传参数 | 原上传入口，须重新选择本地文件 | `/uploads/drafts/:draftId/*` |

表中 `*` 表示 `update` 和 `retry`，具体 HTTP 方法以对应后端 controller 为准；资料页是 `PUT` 更新，其余主要是 `POST`。页面尚未实现的入口不能只做路由映射，必须先有可编辑表单和成功回跳。

## 实施顺序与验收

1. **公共层**：扩充 `ContentSafetyDraft` 类型（`targetId`、`snapshot`）、实现 `resolveDraftDestination` 纯函数；站内信独立计算 `canOpenDraft`，点击先拉详情，避免把 `canOpen` 当作草稿权限。
2. **已有完整表单的创建/编辑**：圈子、活动、计划、模板。逐页复用当前校验和表单，仅在草稿态调用专用 update/retry，确保创建稿沿用后端保存的幂等键。
历史实现说明：3. **提交与互动**：打卡、补卡、评论/回复/点评；处理附件仍可用性、回复目标和补卡日期的重新校验。上传意图必须重新选择文件，不能从草稿恢复本地字节。

现行对应行为：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。

历史实现说明：4. **管理动作**：举报处理、打卡状态/版本、圈成员、分类、签到场次、帮助文章。不同动作需由草稿快照分流，重试后刷新原对象状态。

现行对应行为：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。

5. 每个入口至少验证：本人消息跳转、草稿预填、编辑更新、重试成功、审核再次失败、过期/删除、权限或业务状态变化、重复点击与并发冲突。后端文档仍标注真实数据库/HTTP 鉴权联调未完成的接口，不能仅凭前端编译通过宣称端到端验收。

## 接口改进建议

当前 `snapshot` 结构随业务各自定义，客户端需要猜测创建/编辑和动作。建议后端草稿详情增加稳定的 `flow`（如 `GROUP_CREATE`、`GROUP_UPDATE`、`REPORT_REVIEW`）及 `context`（所需对象 ID），并给 `snapshot` 定义逐类型 DTO。前端分发应以 `flow` 为准；在该字段上线前，仅按现有 `targetId` 与明确的快照字段分流，并对未知形状保守报错。

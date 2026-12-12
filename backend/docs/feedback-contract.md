# M7-BE-02 反馈工单契约

> 2026-11-24 产品决策：全面停用应用内反馈工单，反馈统一通过小程序“微信客服”入口提交。以下接口与状态机仅供历史数据解释，当前 API 不再挂载 `/api/v1/feedback/tickets` 和 `/api/v1/staff/feedback/tickets`。历史工单及附件保留在数据库，不再接单、回复或改变状态；微信客服会话由微信客服侧承接，不写入本系统工单表。上线前须同步移除小程序的“意见反馈/我的工单”和工单处理入口；已有未结工单需由运营人工通知用户转微信客服，避免静默遗失。

依据：`m7-pm-02-feedback-platform-roles-decisions-20261119.md` R2–R5。本卡仅用户侧 API；客服接单/回复/内部备注/改优先级属 **M7-BE-03**。

状态：**Integrated（本机有条件）**；`M6-QA-01` / `M7-QA-01` 未签收。见 `m7-be-02-integration-20261119.md`。

## API

前缀 `/api/v1/feedback/tickets`，须微信 Bearer。非本人工单统一 **404**。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/` | 创建；`Idempotency-Key` 必填（8–80 位字母数字、点、下划线、连字符）。同键同参返回首次结果；异参 409。 |
| GET | `/` | 本人列表；可选 `status`；`page`/`pageSize` 默认 1/20。 |
| GET | `/:id` | 详情：工单字段 + 公开消息（不含 `STAFF_INTERNAL`）+ 附件元数据。 |
| POST | `/:id/messages` | 补充消息；`OPEN`/`IN_PROGRESS`/`WAITING_USER` 可用；`WAITING_USER` 补充后 → `IN_PROGRESS`。 |
| POST | `/:id/cancel` | 仅 `OPEN` → `CLOSED`（`resolution=USER_CANCELLED`）；重复取消幂等。 |
| POST | `/:id/reopen` | `RESOLVED`/`CLOSED` → `OPEN`；须 `reason` 1–200 字；用户取消的工单不可重开；保留 `firstResolvedAt`。 |

### 创建体

```json
{
  "category": "BUG|ACCOUNT|CHECKIN_UPLOAD|REMINDER_NOTIFY|PRIVACY_SAFETY|OTHER",
  "subject": "1–40 字",
  "description": "1–2000 字",
  "contactPhone": "可选，加密存储，详情仅返脱敏",
  "clientContext": {
    "pagePath": "...",
    "activityId": "...",
    "groupId": "...",
    "requestId": "...",
    "env": "...",
    "libVersion": "..."
  },
  "attachmentFileIds": ["uuid"]
}
```

- 默认优先级：`OTHER`→`P3`，其余→`P2`；用户不可自选 `P0`/`P1`。
- `clientContext` 仅保留白名单键；正文、token、精确位置、完整手机号等会被丢弃。
- 附件 0–3 张图：须本人、`activityId=null`、`IMAGE`、`UPLOADED`；绑定后 `File.status=BOUND`，`purpose=FEEDBACK_ATTACHMENT`。
- 上传复用 `POST /api/v1/uploads/sessions`（不传 `activityId`，`category=IMAGE`）。**禁止**用打卡 `assertBindable` / 活动附件 ACL 冒充反馈附件。

### 用户可见字段

列表/详情返回：`id,category,status,priority,subject,description,contactPhoneMasked,clientContext,resolution,reopenReason,firstResolvedAt,resolvedAt,closedAt,createdAt,updatedAt`。不返回密文手机号、内部备注。

## 状态机（用户侧）

```text
OPEN ──用户取消──► CLOSED(USER_CANCELLED)
OPEN / IN_PROGRESS / WAITING_USER ──补充消息──►（WAITING_USER 时变为 IN_PROGRESS）
RESOLVED / CLOSED ──重开(非 USER_CANCELLED)──► OPEN
```

## Staff API（M7-BE-03）

前缀 `/api/v1/staff/feedback/tickets`；须微信 Bearer + `PLATFORM_SUPPORT` 或 `PLATFORM_SUPER`（列表无角色 **403**；对象无权限亦按守卫 403）。`PLATFORM_MODERATOR` **不可**写工单。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/` | 全量队列；可选 `status`/`priority`/`assigneeId` |
| GET | `/:id` | 含内部备注；解密 `contactPhone` 并写 `FEEDBACK_CONTACT_PHONE_VIEWED` |
| POST | `/:id/claim` | `OPEN`→`IN_PROGRESS`，`assigneeId=自己` |
| POST | `/:id/assign` | 改派给有客服能力角色；`OPEN` 时自动接单 |
| POST | `/:id/priority` | 设 `P0`–`P3` |
| POST | `/:id/reply` | 公开 `STAFF` 回复 |
| POST | `/:id/notes` | `STAFF_INTERNAL`（用户详情不可见） |
| POST | `/:id/wait-user` | →`WAITING_USER` |
| POST | `/:id/resolve` | →`RESOLVED`；保留 `firstResolvedAt` |
| POST | `/:id/close` | →`CLOSED` |
| POST | `/:id/reopen` | 客服重开，须原因 |

## 安全

- 联系电话：AES-GCM（`PHONE_ENCRYPTION_KEY`）；用户端仅脱敏后四位；客服详情解密须审计。
- 反馈附件对象鉴权独立于打卡 `submission_files`；文件 access 对工单主人及 SUPPORT/SUPER 开放 `FEEDBACK_ATTACHMENT` 绑定。
- 审计：`FEEDBACK_TICKET_CREATED` / `FEEDBACK_MESSAGE_CREATED` / `FEEDBACK_TICKET_CANCELLED` / `FEEDBACK_TICKET_REOPENED` / 客服动作事件。

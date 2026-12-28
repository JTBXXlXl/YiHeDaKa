# M6-BE-06 举报审核（2026-11-19）


依据：`docx/EasyHe-任务卡.md` M6-BE-06、`m6-pm-02-nudge-interaction-decisions-20261119.md` R7。状态：**Integrated（本机有条件）**。证据见 [m6-be-06-integration-20261119.md](m6-be-06-integration-20261119.md)。

## 已实现

- 新增 `content_reports` 与迁移 `20261119060000_m6_be_06_content_reports`，记录目标、举报人、原因、说明、状态、处理动作、审核者、处理说明及时间；数据库部分唯一索引限制同一举报人对同一目标同时有一个 `OPEN/IN_REVIEW` 举报。
- `POST /api/v1/content-reports`：可举报有效打卡、评论、点评；验证当前查看权，禁止自报；`OTHER` 必填说明。`GET /api/v1/content-reports/mine` 查询本人最近 100 条。
- `GET /api/v1/content-reports/activity/:id`：群组 ACTIVE OWNER/ADMIN 或个人活动创建者查看该活动最近 100 条。`POST /api/v1/content-reports/:id/review`：`OPEN → IN_REVIEW → RESOLVED/REJECTED`，也可从 `OPEN` 直接完结；条件更新阻止重复处理。`REJECTED` 只能 `NO_ACTION`。创建和审核均写审计。
- `HIDE` 在互动详情、评论分页中返回「已屏蔽」占位；打卡动态对普通成员过滤该记录，作者动态显示占位；历史列表和详情过滤屏蔽打卡。`DELETE_SOFT` 对评论和点评使用现有软删字段。打卡位置接口同时屏蔽。
- **打卡 `DELETE_SOFT`（本轮补齐）：** 审核动作调用 `CheckinLifecycleService.softDeleteForModeration`，同事务将 `VALID → DELETED`、重算 `user_activity_daily_stats`、同步日事实、写 `checkin_status_audits` / `CHECKIN_DELETE` 审计、投递 `Checkin.Deleted`（payload `source=CONTENT_REPORT`）。不得直接改 status 绕过聚合。
- 本地 PostgreSQL 已应用迁移；互动集成含举报 HIDE / 打卡 DELETE_SOFT / 动态过滤；TypeScript 检查随本卡改动验证。
- 本机联调（2026-11-19）：`checkin-interaction.integration` **9/9** + `integrate:m6-fe-03` **7/7**（含自报拒绝 / HIDE 占位）。

## 未做 / 下游

- 平台角色审核入口归 M7-BE-03（已有条件交付）；举报处理站内通知归 M6-BE-07；真机和全量回归归 M6-QA-01。
- 不宣称 M6 里程碑 Accepted。

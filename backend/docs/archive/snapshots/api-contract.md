# 当前 API 公共契约与路由索引

核对日期：2026-12-26。以下按 AppModule 相对导入链、controllers 注册数组与 Controller 方法声明交叉核对，包含当前挂载路径与显式关闭守卫。

## 通用协议

前缀 /api/v1，平台运营 /api/v1/staff/* 使用微信会话与平台角色，密码 /api/admin/v1 已停用。成功响应为 requestId、code=OK、message=success、data；错误按稳定 code 与 requestId 处理。微信媒体回调等原始响应有专门例外。列表通常 page=1/pageSize=20，各 DTO 分别限制上限。

关键写操作按 Controller 要求传 Idempotency-Key，同键同参复用、异参冲突；并非所有 POST 都要求相同的幂等头。无读取权通常统一 404，有读无写 403，业务状态/版本/幂等冲突 409。认证、限流、DTO 和对象授权按具体接口检查。

## 当前业务限制

- 新活动只允许 CHECKIN，以 targetCheckinDays（1–366）推导起止并固定 DAILY；圈内活动必须关联同圈计划，个人普通活动保留。计划日期仍使用 startDate/endDate。
- 计划任务全部可选，requiredInPlan 按 false 处理。圈子完成规则写入与计划解绑被关闭守卫拦截，不执行原写入。
- 书籍/补卡/签到/反馈 Controller 不在当前注册链，签到进度 WS 未装配。普通打卡拒绝非空 bookId 和补卡路径。
- 导出/模板/汇总后端保留，小程序对应页面未注册。帮助阅读使用前端本地内容，后端帮助接口/管理仍挂载。
- 小程序定位输入关闭，后端位置 DTO/快照/授权保留。无 activityId 的新上传仅允许 IMAGE，BOUND 文件短链授权已实现。
- live 的 IMAGE/AUDIO 受 10 MiB 与当前对象微信审核限制；DOCUMENT/ARCHIVE/VIDEO 跳过微信媒体审核，仍受文件审核与对象权限约束。

## 领域契约

- [account-deletion-contract](account-deletion-contract.md)
- [activity-contract](activity-contract.md)
- [aggregate-statistics-contract](aggregate-statistics-contract.md)
- [audio-upload-contract](audio-upload-contract.md)
- [auth-contract](auth-contract.md)
- [book-contract](../retired/book-contract.md)
- [checkin-audio-book-contract](checkin-audio-book-contract.md)
- [checkin-contract](checkin-contract.md)
- [checkin-daily-quota-contract](checkin-daily-quota-contract.md)
- [checkin-history-contract](checkin-history-contract.md)
- [checkin-lifecycle-contract](checkin-lifecycle-contract.md)
- [content-safety-draft-contract](content-safety-draft-contract.md)
- [daily-fact-contract](daily-fact-contract.md)
- [export-contract](export-contract.md)
- [feedback-contract](../retired/feedback-contract.md)
- [file-cleanup-contract](file-cleanup-contract.md)
- [file-contract](file-contract.md)
- [group-contract](group-contract.md)
- [group-leaderboard-contract](group-leaderboard-contract.md)
- [group-management-contract](group-management-contract.md)
- [group-member-checkin-contract](group-member-checkin-contract.md)
- [group-statistics-projection-contract](group-statistics-projection-contract.md)
- [invite-analytics-contract](invite-analytics-contract.md)
- [invite-carrier-contract](invite-carrier-contract.md)
- [invite-contract](invite-contract.md)
- [location-contract](location-contract.md)
- [m11-be-02-audio-access-contract](m11-be-02-audio-access-contract.md)
- [m9-be-05-public-book-contract](../retired/m9-be-05-public-book-contract.md)
- [m9-read-fe-03-preview-contract](../retired/m9-read-fe-03-preview-contract.md)
- [makeup-contract](../retired/makeup-contract.md)
- [notification-delivery-contract](notification-delivery-contract.md)
- [oss-storage-contract](oss-storage-contract.md)
- [outbox-contract](outbox-contract.md)
- [personal-reading-contract](personal-reading-contract.md)
- [phone-binding-contract](phone-binding-contract.md)
- [plan-contract](plan-contract.md)
- [reset-easyhe-business-data-contract](../retired/reset-easyhe-business-data-contract.md)
- [retired-features-contract](../retired/retired-features-contract.md)
- [signin-contract](../retired/signin-contract.md)
- [signin-progress-contract](../retired/signin-progress-contract.md)
- [statistics-calibration-contract](statistics-calibration-contract.md)
- [statistics-query-contract](statistics-query-contract.md)
- [summary-contract](summary-contract.md)
- [template-contract](template-contract.md)
- [upload-contract](upload-contract.md)
- [user-theme-contract](user-theme-contract.md)
- [video-contract](video-contract.md)
- [wechat-media-review-contract](wechat-media-review-contract.md)

## 当前注册 HTTP 路由

“挂载”不代表绕过认证/业务规则；“关闭”表示 RetiredFeatureGuard 拒绝。书籍、补卡、签到与反馈旧路由不列为可用接口。


### HealthController

源码：[health.controller.ts](../../../src/health/health.controller.ts)。

- GET /api/v1/health/live — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/health/ready — 已挂载，按 Controller/Service 授权与校验。

### ActivityController

源码：[activity.controller.ts](../../../src/modules/activity/activity.controller.ts)。

- POST /api/v1/activities — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/activities/drafts/:draftId/update — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/activities/drafts/:draftId/retry — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/activities — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/activities/:id — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/activities/:id/update — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/activities/:id/drafts/:draftId/update — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/activities/:id/drafts/:draftId/retry — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/activities/:id/publish — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/activities/:id/end — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/activities/:id/archive — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/activities/:id/reopen — 已挂载，按 Controller/Service 授权与校验。

### AccountDeletionController

源码：[account-deletion.controller.ts](../../../src/modules/auth/account-deletion.controller.ts)。

- GET /api/v1/me/account-deletion/preflight — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/me/account-deletion — 已挂载，按 Controller/Service 授权与校验。

### AuthController

源码：[auth.controller.ts](../../../src/modules/auth/auth.controller.ts)。

- POST /api/v1/auth/wechat-login — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/auth/refresh — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/auth/logout — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/auth/me — 已挂载，按 Controller/Service 授权与校验。

### CheckinFeedController

源码：[checkin-feed.controller.ts](../../../src/modules/checkin/checkin-feed.controller.ts)。

- GET /api/v1/activities/:activityId/checkins/today — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/activities/:activityId/checkins/feed — 已挂载，按 Controller/Service 授权与校验。

### CheckinHistoryController

源码：[checkin-history.controller.ts](../../../src/modules/checkin/checkin-history.controller.ts)。

- GET /api/v1/checkins/history/days — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/checkins/history/days/:date — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/checkins/:id/versions/:versionNo — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/checkins/:id/versions — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/checkins/:id — 已挂载，按 Controller/Service 授权与校验。

### CheckinInteractionController

源码：[checkin-interaction.controller.ts](../../../src/modules/checkin/checkin-interaction.controller.ts)。

- GET /api/v1/checkins/:id/interactions/failed — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/checkins/:id/interactions/drafts/:draftId/update — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/checkins/:id/interactions/drafts/:draftId/retry — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/checkins/:id/interactions — 已挂载，按 Controller/Service 授权与校验。
- PUT /api/v1/checkins/:id/like — 已挂载，按 Controller/Service 授权与校验。
- DELETE /api/v1/checkins/:id/like — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/checkins/:id/comments — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/checkins/:id/comments — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/checkins/:id/comments/:itemId/replies — 已挂载，按 Controller/Service 授权与校验。
- DELETE /api/v1/checkins/:id/comments/:itemId — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/checkins/:id/reviews — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/checkins/:id/reviews — 已挂载，按 Controller/Service 授权与校验。
- DELETE /api/v1/checkins/:id/reviews/:itemId — 已挂载，按 Controller/Service 授权与校验。

### CheckinController

源码：[checkin.controller.ts](../../../src/modules/checkin/checkin.controller.ts)。

- POST /api/v1/checkins — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/checkins/activity/:activityId/drafts/:draftId/update — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/checkins/activity/:activityId/drafts/:draftId/retry — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/checkins/:id/location — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/checkins/:id/versions — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/checkins/:id/version-drafts/:draftId/update — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/checkins/:id/version-drafts/:draftId/retry — 已挂载，按 Controller/Service 授权与校验。
- DELETE /api/v1/checkins/:id — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/checkins/:id/restore — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/checkins/:id/void — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/checkins/:id/status-drafts/:draftId/update — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/checkins/:id/status-drafts/:draftId/retry — 已挂载，按 Controller/Service 授权与校验。

### ContentReportController

源码：[content-report.controller.ts](../../../src/modules/checkin/content-report.controller.ts)。

- POST /api/v1/content-reports/:id/review/drafts/:draftId/update — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/content-reports/:id/review/drafts/:draftId/retry — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/content-reports/:id/drafts/:draftId/update — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/content-reports/:id/drafts/:draftId/retry — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/content-reports — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/content-reports/mine — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/content-reports/activity/:id — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/content-reports/:id/review — 已挂载，按 Controller/Service 授权与校验。

### StaffContentReportController

源码：[staff-content-report.controller.ts](../../../src/modules/checkin/staff-content-report.controller.ts)。

- GET /api/v1/staff/content-reports — 已挂载，按 Controller/Service 授权与校验。

### ContentSafetyDraftController

源码：[content-safety-draft.controller.ts](../../../src/modules/content-safety/content-safety-draft.controller.ts)。

- GET /api/v1/content-safety/drafts — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/content-safety/drafts/:id — 已挂载，按 Controller/Service 授权与校验。
- DELETE /api/v1/content-safety/drafts/:id — 已挂载，按 Controller/Service 授权与校验。

### StaffContentSafetyProbeController

源码：[staff-content-safety-probe.controller.ts](../../../src/modules/content-safety/staff-content-safety-probe.controller.ts)。

- GET /api/v1/staff/content-safety/probe/status — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/staff/content-safety/probe/run — 已挂载，按 Controller/Service 授权与校验。

### ExportController

源码：[export.controller.ts](../../../src/modules/export/export.controller.ts)。

- POST /api/v1/export-jobs — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/export-jobs — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/export-jobs/:id — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/export-jobs/:id/cancel — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/export-jobs/:id/download-url — 已挂载，按 Controller/Service 授权与校验。

### LocalExportController

源码：[export.controller.ts](../../../src/modules/export/export.controller.ts)。

- GET /api/v1/export-jobs/local/:id — 已挂载，按 Controller/Service 授权与校验。

### StaffExportController

源码：[staff-export.controller.ts](../../../src/modules/export/staff-export.controller.ts)。

- GET /api/v1/staff/export-jobs — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/staff/export-jobs/:id — 已挂载，按 Controller/Service 授权与校验。

### FileController

源码：[file.controller.ts](../../../src/modules/file/file.controller.ts)。

- GET /api/v1/files/:id — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/files/:id/access — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/files/:id/cover/access — 已挂载，按 Controller/Service 授权与校验。

### LocalFileController

源码：[file.controller.ts](../../../src/modules/file/file.controller.ts)。

- GET /api/v1/files/local/:id — 已挂载，按 Controller/Service 授权与校验。

### StaffFileComplianceController

源码：[staff-file-compliance.controller.ts](../../../src/modules/file/staff-file-compliance.controller.ts)。

- GET /api/v1/staff/files/pending — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/staff/files/:id/review-access — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/staff/files/:id/review — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/staff/files/:id/compliance-delete — 已挂载，按 Controller/Service 授权与校验。

### UploadController

源码：[upload.controller.ts](../../../src/modules/file/upload.controller.ts)。

- POST /api/v1/uploads/sessions — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/uploads/drafts/:draftId/update — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/uploads/drafts/:draftId/retry — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/uploads/sessions/:id/complete — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/uploads/sessions/:id/cancel — 已挂载，按 Controller/Service 授权与校验。
- PUT /api/v1/uploads/local/:id — 已挂载，按 Controller/Service 授权与校验。
- PUT /api/v1/uploads/local/:id/parts/:partNumber — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/uploads/local/:id/assemble — 已挂载，按 Controller/Service 授权与校验。

### CompletionLeaderboardController

源码：[completion-leaderboard.controller.ts](../../../src/modules/group/completion-leaderboard.controller.ts)。

- GET /api/v1/groups/:id/completion-leaderboard — 已挂载，按 Controller/Service 授权与校验。

### GroupDiscoverController

源码：[group-discover.controller.ts](../../../src/modules/group/group-discover.controller.ts)。

- GET /api/v1/groups/discover/:id/completion-leaderboard — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/groups/discover/:id/checkins/today — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/groups/discover/:id/checkins/feed — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/groups/discover — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/groups/discover/:id — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/groups/search — 已挂载，按 Controller/Service 授权与校验。

### GroupManagementController

源码：[group-management.controller.ts](../../../src/modules/group/group-management.controller.ts)。

- POST /api/v1/groups/:id/members/:userId/remove/drafts/:draftId/update — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/groups/:id/members/:userId/remove/drafts/:draftId/retry — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/groups/:id/members/:userId/enable/drafts/:draftId/update — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/groups/:id/members/:userId/enable/drafts/:draftId/retry — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/groups/:id/members/:userId/disable/drafts/:draftId/update — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/groups/:id/members/:userId/disable/drafts/:draftId/retry — 已挂载，按 Controller/Service 授权与校验。
- DELETE /api/v1/groups/:id/members/:userId — 已挂载，按 Controller/Service 授权与校验。
- PUT /api/v1/groups/:id/admins/:userId — 已挂载，按 Controller/Service 授权与校验。
- DELETE /api/v1/groups/:id/admins/:userId — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/groups/:id/members/:userId/disable — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/groups/:id/members/:userId/enable — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/groups/:id/leave — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/groups/:id/transfer-owner — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/groups/:id/dissolve — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/groups/:id/management-logs — 已挂载，按 Controller/Service 授权与校验。

### GroupMemberAudioAccessController

源码：[group-member-audio-access.controller.ts](../../../src/modules/group/group-member-audio-access.controller.ts)。

- POST /api/v1/groups/:groupId/checkins/:submissionId/audio/:fileId/access — 已挂载，按 Controller/Service 授权与校验。

### GroupMemberCapabilityController

源码：[group-member-capability.controller.ts](../../../src/modules/group/group-member-capability.controller.ts)。

- GET /api/v1/groups/:id/members/:userId/capabilities — 已挂载，按 Controller/Service 授权与校验。
- PUT /api/v1/groups/:id/members/:userId/capabilities/:capability — 已挂载，按 Controller/Service 授权与校验。
- DELETE /api/v1/groups/:id/members/:userId/capabilities/:capability — 已挂载，按 Controller/Service 授权与校验。

### GroupMemberCategoryController

源码：[group-member-category.controller.ts](../../../src/modules/group/group-member-category.controller.ts)。

- GET /api/v1/groups/:id/member-categories — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/groups/:id/member-categories — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/groups/:id/member-categories/drafts/:draftId/update — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/groups/:id/member-categories/drafts/:draftId/retry — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/groups/:id/member-categories/:categoryId/members/:userId — 已挂载，按 Controller/Service 授权与校验。
- DELETE /api/v1/groups/:id/member-categories/:categoryId/members/:userId — 已挂载，按 Controller/Service 授权与校验。
- DELETE /api/v1/groups/:id/member-categories/:categoryId — 已挂载，按 Controller/Service 授权与校验。

### GroupMemberCheckinController

源码：[group-member-checkin.controller.ts](../../../src/modules/group/group-member-checkin.controller.ts)。

- GET /api/v1/groups/:groupId/members/:userId/checkins — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/groups/:groupId/checkins/today — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/groups/:groupId/checkins/feed — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/groups/:groupId/checkins/:submissionId — 已挂载，按 Controller/Service 授权与校验。

### GroupController

源码：[group.controller.ts](../../../src/modules/group/group.controller.ts)。

- POST /api/v1/groups — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/groups/drafts/:draftId/update — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/groups/drafts/:draftId/retry — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/groups/mine — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/groups/:id — 已挂载，按 Controller/Service 授权与校验。
- PATCH /api/v1/groups/:id — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/groups/:id/drafts/:draftId/update — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/groups/:id/drafts/:draftId/retry — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/groups/:id/leaderboards — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/groups/:id/members — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/groups/:id/applications — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/groups/:id/applications — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/groups/:id/applications/:applicationId/approve — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/groups/:id/applications/:applicationId/reject — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/groups/:id/applications/:applicationId/withdraw — 已挂载，按 Controller/Service 授权与校验。

### HelpController

源码：[help.controller.ts](../../../src/modules/help/help.controller.ts)。

- GET /api/v1/help/categories — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/help/articles — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/help/articles/:id — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/help/manage/categories — 已挂载，按 Controller/Service 授权与校验。
- PATCH /api/v1/help/manage/categories/:id — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/help/manage/articles — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/help/manage/articles/:id — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/help/manage/articles — 已挂载，按 Controller/Service 授权与校验。
- PATCH /api/v1/help/manage/articles/:id — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/help/manage/articles/:id/drafts/:draftId/update — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/help/manage/articles/:id/drafts/:draftId/retry — 已挂载，按 Controller/Service 授权与校验。

### OnboardingGuideController

源码：[help.controller.ts](../../../src/modules/help/help.controller.ts)。

- GET /api/v1/me/onboarding-guide — 已挂载，按 Controller/Service 授权与校验。
- PUT /api/v1/me/onboarding-guide — 已挂载，按 Controller/Service 授权与校验。

### InviteAnalyticsController

源码：[invite-analytics.controller.ts](../../../src/modules/invite/invite-analytics.controller.ts)。

- POST /api/v1/invites/:id/events/open — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/invites/:id/events/login — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/invites/:id/statistics — 已挂载，按 Controller/Service 授权与校验。

### InviteCarrierController

源码：[invite-carrier.controller.ts](../../../src/modules/invite/invite-carrier.controller.ts)。

- POST /api/v1/invites/:id/carriers/card — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/invites/:id/carriers/url-link — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/invites/:id/carriers/mini-code — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/invites/:id/carriers/poster — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/invites/assets/:assetId — 已挂载，按 Controller/Service 授权与校验。

### InviteController

源码：[invite.controller.ts](../../../src/modules/invite/invite.controller.ts)。

- POST /api/v1/invites — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/invites/resolve — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/invites/join — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/invites/resolve-scene — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/invites/join-scene — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/invites/:id/revoke — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/invites/:id/claims/:claimId/approve — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/invites/:id/claims/:claimId/reject — 已挂载，按 Controller/Service 授权与校验。

### InboxController

源码：[inbox.controller.ts](../../../src/modules/notification/inbox.controller.ts)。

- GET /api/v1/inbox — 已挂载，按 Controller/Service 授权与校验。
- PUT /api/v1/inbox/read-all — 已挂载，按 Controller/Service 授权与校验。
- PUT /api/v1/inbox/:id/read — 已挂载，按 Controller/Service 授权与校验。
- DELETE /api/v1/inbox/:id — 已挂载，按 Controller/Service 授权与校验。

### ActivityReminderController

源码：[notification.controller.ts](../../../src/modules/notification/notification.controller.ts)。

- GET /api/v1/activities/:id/reminder-rule — 已挂载，按 Controller/Service 授权与校验。
- PUT /api/v1/activities/:id/reminder-rule — 已挂载，按 Controller/Service 授权与校验。
- DELETE /api/v1/activities/:id/reminder-rule — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/activities/:id/reminder-settings — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/activities/:id/reminder-settings — 已挂载，按 Controller/Service 授权与校验。

### NotificationController

源码：[notification.controller.ts](../../../src/modules/notification/notification.controller.ts)。

- POST /api/v1/notifications/wechat-subscriptions — 已挂载，按 Controller/Service 授权与校验。

### MyReminderController

源码：[notification.controller.ts](../../../src/modules/notification/notification.controller.ts)。

- GET /api/v1/me/reminders — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/me/reminder-preferences — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/me/reminders/test-send — 已挂载，按 Controller/Service 授权与校验。

### NudgeController

源码：[nudge.controller.ts](../../../src/modules/notification/nudge.controller.ts)。

- GET /api/v1/activities/:id/nudge-candidates — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/activities/:id/nudges — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/activities/:id/nudges — 已挂载，按 Controller/Service 授权与校验。

### PhoneBindingController

源码：[phone-binding.controller.ts](../../../src/modules/phone-binding/phone-binding.controller.ts)。

- GET /api/v1/me/phone-binding — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/me/phone-bindings/wechat — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/me/phone-bindings/replace — 已挂载，按 Controller/Service 授权与校验。
- DELETE /api/v1/me/phone-binding — 已挂载，按 Controller/Service 授权与校验。

### GroupPlanController

源码：[plan.controller.ts](../../../src/modules/plan/plan.controller.ts)。

- POST /api/v1/groups/:groupId/plans/drafts/:draftId/update — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/groups/:groupId/plans/drafts/:draftId/retry — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/groups/:groupId/plans — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/groups/:groupId/plans — 已挂载，按 Controller/Service 授权与校验。

### PlanController

源码：[plan.controller.ts](../../../src/modules/plan/plan.controller.ts)。

- GET /api/v1/plans/:id/tasks — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/plans/:id — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/plans/:id/update — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/plans/:id/drafts/:draftId/update — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/plans/:id/drafts/:draftId/retry — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/plans/:id/publish — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/plans/:id/end — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/plans/:id/archive — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/plans/:id/tasks/:activityId/bind — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/plans/:id/tasks/:activityId/required — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/plans/:id/tasks/:activityId/unbind — 关闭：404，不执行原业务写入。

### MePlatformRolesController

源码：[platform.controller.ts](../../../src/modules/platform/platform.controller.ts)。

- GET /api/v1/me/platform-roles — 已挂载，按 Controller/Service 授权与校验。

### StaffPlatformRolesController

源码：[platform.controller.ts](../../../src/modules/platform/platform.controller.ts)。

- POST /api/v1/staff/platform-roles/grant — 已挂载，按 Controller/Service 授权与校验。
- DELETE /api/v1/staff/platform-roles/revoke — 已挂载，按 Controller/Service 授权与校验。

### TaskCompletionController

源码：[completion.controller.ts](../../../src/modules/statistics/completion.controller.ts)。

- GET /api/v1/activities/:id/completion — 已挂载，按 Controller/Service 授权与校验。

### PlanCompletionController

源码：[completion.controller.ts](../../../src/modules/statistics/completion.controller.ts)。

- GET /api/v1/plans/:id/completion — 已挂载，按 Controller/Service 授权与校验。

### GroupCompletionController

源码：[completion.controller.ts](../../../src/modules/statistics/completion.controller.ts)。

- GET /api/v1/groups/:id/completion — 已挂载，按 Controller/Service 授权与校验。
- PUT /api/v1/groups/:id/completion-rule — 关闭：404，不执行原业务写入。

### GlobalLeaderboardController

源码：[global-leaderboard.controller.ts](../../../src/modules/statistics/global-leaderboard.controller.ts)。

- GET /api/v1/leaderboards/global/participation — 已挂载，按 Controller/Service 授权与校验。
- PUT /api/v1/leaderboards/global/participation — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/leaderboards/global — 已挂载，按 Controller/Service 授权与校验。

### GroupCompletionStatisticsController

源码：[group-completion-statistics.controller.ts](../../../src/modules/statistics/group-completion-statistics.controller.ts)。

- GET /api/v1/groups/:id/completion-statistics — 已挂载，按 Controller/Service 授权与校验。

### PersonalReadingController

源码：[personal-reading.controller.ts](../../../src/modules/statistics/personal-reading.controller.ts)。

- GET /api/v1/statistics/reading — 已挂载，按 Controller/Service 授权与校验。

### StatisticsQueryController

源码：[statistics-query.controller.ts](../../../src/modules/statistics/statistics-query.controller.ts)。

- GET /api/v1/statistics/calendar/month — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/statistics/years — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/statistics/year — 已挂载，按 Controller/Service 授权与校验。

### ActivityProgressController

源码：[statistics-query.controller.ts](../../../src/modules/statistics/statistics-query.controller.ts)。

- GET /api/v1/activities/:id/progress/days/:date — 已挂载，按 Controller/Service 授权与校验。

### ActivitySummaryController

源码：[summary.controller.ts](../../../src/modules/statistics/summary.controller.ts)。

- GET /api/v1/activities/:id/summaries/overview — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/activities/:id/summaries/by-member — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/activities/:id/summaries/by-date — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/activities/:id/summaries/text — 已挂载，按 Controller/Service 授权与校验。

### GroupSummaryController

源码：[summary.controller.ts](../../../src/modules/statistics/summary.controller.ts)。

- GET /api/v1/groups/:id/summaries/by-activity — 已挂载，按 Controller/Service 授权与校验。

### SummaryPresetController

源码：[summary.controller.ts](../../../src/modules/statistics/summary.controller.ts)。

- POST /api/v1/summary-presets — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/summary-presets — 已挂载，按 Controller/Service 授权与校验。

### TemplateController

源码：[template.controller.ts](../../../src/modules/template/template.controller.ts)。

- GET /api/v1/template-categories — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/activity-templates — 已挂载，按 Controller/Service 授权与校验。
- GET /api/v1/activity-templates/:id — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/activity-templates — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/activity-templates/drafts/:draftId/update — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/activity-templates/drafts/:draftId/retry — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/activity-templates/:id/update — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/activity-templates/:id/drafts/:draftId/update — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/activity-templates/:id/drafts/:draftId/retry — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/activity-templates/:id/archive — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/activity-templates/:id/create-activity — 已挂载，按 Controller/Service 授权与校验。

### UserThemeController

源码：[user-theme.controller.ts](../../../src/modules/user/user-theme.controller.ts)。

- GET /api/v1/me/theme — 已挂载，按 Controller/Service 授权与校验。
- PUT /api/v1/me/theme — 已挂载，按 Controller/Service 授权与校验。

### UserController

源码：[user.controller.ts](../../../src/modules/user/user.controller.ts)。

- GET /api/v1/me/profile — 已挂载，按 Controller/Service 授权与校验。
- PUT /api/v1/me/profile — 已挂载，按 Controller/Service 授权与校验。
- PUT /api/v1/me/profile/drafts/:id — 已挂载，按 Controller/Service 授权与校验。
- POST /api/v1/me/profile/drafts/:id/retry — 已挂载，按 Controller/Service 授权与校验。

## 前端、事件与验证

小程序入口以 app.json 为准，当前三种微信环境均指向服务器 HTTPS API。后端挂载不代表前端页面已开放；页面隐藏也不代表后端已删除。

Checkin 与部分活动事件当前已有统计投影；历史补卡/书籍消费与数据清理兼容不授权恢复 HTTP。此表为静态核对，不声称生产部署或真实 HTTP/真机验收通过。历史测试数与故障证据由带日期记录承载。

# M5-BE-05 汇总 API 契约


所有路径以 `/api/v1` 为前缀，使用小程序 Bearer 会话和统一响应信封。`from`、`to` 为必填真实 `YYYY-MM-DD`，闭区间最长 366 天；业务日按活动时区判定，未来日不计应完成。`page` 1–10000、`pageSize` 1–50，默认 1/20。请求只读端点无需幂等键；预设保存以 `(ownerId,scopeType,scopeId,name)` 为稳定唯一键，同内容重试返回同一预设，内容不同返回 409。

| 接口 | 权限 | 结果 |
| --- | --- | --- |
| `GET /activities/:id/summaries/overview` | 已发布打卡活动发起人 | 参与人数、应完成成员日、已完成成员日、完成率、提交次数、当前版本附件数、最长连续天数 |
| `GET /activities/:id/summaries/by-member` | 同上 | 分页成员汇总：昵称、完成天数、提交次数、完成率、连续天数、首次/最后提交时间、附件数 |
| `GET /activities/:id/summaries/by-date` | 同上 | 分页每日应完成人数、已完成人数、未完成人数、提交与附件数、完成率 |
| `GET /groups/:id/summaries/by-activity` | 活跃群组 OWNER/ADMIN | 分页群内已发布打卡活动横向汇总 |
| `POST /activities/:id/summaries/text` | 活动发起人 | 输入 `date` 和 `maxNames`（1–30，默认 10），返回 `text`、`omittedCount`、`incompleteCount` |
| `POST /summary-presets` | 范围资源管理者 | 保存 `scopeType`、`scopeId`、`name`、`dimension`、`fields`、可选 `filters`/`sort` |
| `GET /summary-presets` | 本人 | 可选 `scopeType`、`scopeId`，按 `page/pageSize` 返回仍有权限的预设及总数 |

筛选：`memberId` 可用于活动维度查询，`incompleteOnly=true` 用于成员/日期列表；成员和活动默认按完成天数降序，支持 `COMPLETED_ASC`、`SUBMISSIONS_DESC`，成员另支持 `NAME_ASC`；日期默认降序，支持 `DATE_ASC`。同值按 UUID 或日期稳定排序。群组活动接口仅输出汇总，不返回成员私密字段。所有人数以该范围内曾在活动的非待审批成员计算；同日多次有效提交只算一个完成成员日，提交次数累加。删除、恢复、作废与补卡统一读取 M5-BE-01 日事实，附件仅统计有效记录当前版本。汇总概览、日期、成员和文本使用同一计算服务。

`PHONE_MASKED` 是独立敏感字段：成员列表默认不含该字段；仅活动发起人且个人活动发起人或关联群组群主使用 `includeMaskedPhone=true` 时可读取，并记录不含号码的审计日志。预设含此字段也执行相同资源权限校验；不支持完整手机号、精确位置或签名 URL。文本名单按 `userId` 升序，仅显示前 `maxNames` 人并明确总人数和省略人数；换行、制表符从昵称和活动名中移除。前端剪贴板复制由前端完成，服务端不留文本副本。

错误：参数无效 `VALIDATION_FAILED` 400，未登录 `SESSION_INVALID` 401，资源不存在或无对象权限 `RESOURCE_NOT_FOUND` 404，敏感字段权限不足 `FORBIDDEN` 403，同名预设内容冲突 `CONFLICT` 409。所有读取不产生 Outbox 事件或队列任务；预设单表写入有唯一约束，不触发外部副作用。新增独立迁移 `20261116270000_m5_be_05_summary_presets`；回滚仅在预设表为空时允许，生产有数据时采用前向修复或备份恢复。无新环境变量或告警；统计差异沿用 M5-BE-03 校准告警。兼容现有查询和 Outbox v1，受影响任务为 M5-FE-03、M5-BE-06。

## 当前客户端与接口范围

当前客户端：小程序未注册独立 summary 页面；以下汇总/预设接口仍在后端挂载，可按接口授权使用，不能描述为当前小程序汇总流程。

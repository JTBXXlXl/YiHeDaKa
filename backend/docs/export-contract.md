# M5-BE-06 异步汇总导出契约

M14-BE-04 增量：`GROUP_COMPLETION` 以 `groupId` 为导出范围，接受 `scopeType=GROUP|TASK|PLAN`、相应 `scopeId`、`periodType=DAY|WEEK|MONTH|CUSTOM`、`from/to`、可选 `memberId/categoryId`。字段限日期、成员数、应/已完成成员日、完成率、有效/入榜提交次数；生成与下载时复核圈主管理权限。Worker 与统计 API 共用 [查询服务](m14-be-04-readiness-20261118.md)，复用既有私有文件、任务状态与审计。

版本：v1。新增接口不改变既有汇总 API；本卡不新增 Outbox 事件。导出写入数据库任务后才投递 `exports` BullMQ；Redis 暂不可用时数据库 `PENDING` 任务由 Worker 每分钟重新入队。API 不在请求内生成 XLSX。

## API

路径均以 `/api/v1` 为前缀，使用小程序 Bearer token。

| 方法 | 路径 | 结果 |
| --- | --- | --- |
| POST | `/export-jobs` | 创建任务，必须携带 8–80 位 `Idempotency-Key` |
| GET | `/export-jobs?page=1&pageSize=20` | 本人任务，倒序分页 |
| GET | `/export-jobs/:id` | 本人任务进度 |
| POST | `/export-jobs/:id/cancel` | 取消待处理或处理中任务；重复取消幂等 |
| GET | `/export-jobs/:id/download-url` | 仅成功且未过期任务；返回最多 60 秒的私有下载地址 |

创建请求：`{activityId?, groupId?, exportType, from, to, fields, sort?, memberId?, incompleteOnly?, sensitiveConfirmed?}`。`MEMBER`、`DATE`、`RECORD` 必须且仅能传 `activityId`；`ACTIVITY` 必须且仅能传 `groupId`。日期范围最多 366 天，字段顺序即 Excel 列顺序；相同幂等键与内容返回原任务，不同内容返回 409。

- `MEMBER`：成员昵称、脱敏手机号、完成日、提交次数、完成率、连续天数、首次/末次提交时间、附件数。默认按 `userId` 升序分批；显式排序沿用汇总 API 口径。
- `DATE`：日期、应完成人数、已完成人数、未完成人数、提交次数、附件数、完成率。
- `ACTIVITY`：群组活动名称、参与人数、应完成日、完成日、完成率、提交次数、附件数。
- `RECORD`：有效打卡的成员昵称、脱敏手机号、业务日期、完成状态、实际提交时间、当前版本文字前 200 字、当前版本附件数。按记录 ID 升序分批；不导出历史旧版本、原附件或下载 URL。此类型不接受 `sort` 和 `incompleteOnly`。

与方案第 29 节的差异：`export_jobs` 不存 `error_message`，只存稳定 `error_code`，避免外部错误正文落库泄露敏感内容；增加幂等键、请求摘要和更新时间以支持安全重试。正文只提供 200 字摘要，不提供完整正文导出；如前端需要完整正文，需另行确认权限与隐私口径。

活动发起人才能创建与下载该活动导出；群组 `ACTIVITY` 导出要求群主或活跃管理员。查询/取消仅本人任务。导出含 `PHONE_MASKED` 时必须传 `sensitiveConfirmed: true`，且服务端另行验证群主或个人活动发起人权限，创建、生成和下载时均复核。完整手机号、位置坐标、附件 URL 不在可选字段内。Excel 表头使用中文列名（与小程序字段选项文案对齐，如「昵称」「完成天数」）；脱敏手机号导出时去掉 `+86` 等国家码前缀，只保留号码本体；字符串去除制表符和换行，公式前缀加单引号，防止表格公式执行。创建、状态变更、取消、下载写审计，不记录正文、完整号码、签名 URL 或 token。

任务状态：`PENDING → PROCESSING → SUCCEEDED / FAILED / CANCELLED`，成功后 24 小时 `→ EXPIRED`。处理中取消会阻止结果发布，并在上传竞态中删除已上传对象。成功文件保存为私有 `exports/{jobId}.xlsx`，到期由 Worker 删除。COS 模式使用分片上传、私有对象与签名 URL；本地替身使用不可公开访问的目录和短期令牌。下载 URL 期限不会超过任务到期时间。

Worker 并发 2，失败最多尝试 5 次，指数退避初值 30 秒；耗尽后任务标为 `FAILED`，BullMQ 保留失败 Job 供检查。不可重试的权限/参数失败直接标记 `FAILED`。人工重放需用新的幂等键重新提交同一导出；不要修改旧任务状态。超过 XLSX 单表上限时失败，避免生成截断结果。监控 `export_retry`、`export_dead_lettered`、`export_completed`、`exports` 队列等待数量及 `PENDING/PROCESSING` 停留时间。日志只含任务 ID、行数和错误类型。

## 数据库与恢复

`20261116280000_m5_be_06_exports` 创建 `export_jobs`，`20261116280001_m5_be_06_export_constraints` 增加范围、类型、JSON 和脱敏策略约束，`20261116280002_m5_be_06_export_scope` 开放群组/逐记录导出并限制范围与类型组合。创建任务与审计同一 PostgreSQL 事务；文件写入与数据库成功状态不跨库事务，Worker 失败重试、取消竞态删除对象、过期清理承担恢复。空表时按 02、01、00 顺序回滚；有任务记录时不得执行任务表 down，应备份并前向修复。

## 联调边界

前端应保存幂等键直到收到创建结果；任务列表按 5–10 秒轮询并在终态停止；敏感字段前展示二次确认；只用下载 URL，不缓存签名 URL。真实腾讯云 COS 大文件上传、过期 URL 和私有桶权限仍需真实云凭证联调。当前 `MEMBER` 显式统计排序、`DATE` 和 `ACTIVITY` 导出复用汇总服务的整范围聚合，生产规模压测前不得宣称大群组导出性能已验证。

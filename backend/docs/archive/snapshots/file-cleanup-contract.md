# M3-BE-03 文件清理契约


Worker 每 60 秒扫描数据库并创建持久删除任务；每轮最多领取 50 个待清理会话、执行 10 个删除任务。清理事实以 PostgreSQL 为准，不依赖进程内定时器状态。多个 Worker 通过 `FOR UPDATE SKIP LOCKED` 避免重复领取；中断后 RUNNING 租约 120 秒到期可重领。对象删除是幂等操作，重试时对象已不存在视为成功。

## 自动规则

- PENDING 上传会话到期：标记 EXPIRED，清理可能已直传但未确认的对象。
- CANCELED 会话到期：清理未绑定对象；等待临时上传凭证自然过期再删除。
- UPLOADED 满 24 小时且文件仍为 UPLOADED：先置 DELETING，再删除对象，最后置 DELETED 并记录 `deletedAt`。BOUND 文件不进入自动清理。
- 旧版本附件一旦处于 BOUND，自动清理始终保留；活动结束后的至少一年保留规则由后续打卡版本绑定和历史模块兑现。本卡不自行推断版本归属或删除 BOUND。

申请任务时，状态变更、`file_deletion_jobs`、审计和 `File.DeletionRequested.v1` 在同一事务；事务提交后才执行本地/COS 删除。删除成功后，文件元数据保留，文件状态、任务、审计和 `File.Deleted.v1` 同事务。若对象已删而数据库提交失败，重试幂等删除并补齐数据库状态。删除失败按 1/2/4/8 分钟指数退避，最多 5 次，之后 DEAD_LETTER；记录错误类型，不记录 objectKey、正文、签名 URL 或云凭证。`last_error_code` 仅用于诊断。

修复根因后执行 `npm run file:cleanup:replay -- <job-uuid>`；只接受 DEAD_LETTER，保留原任务 ID，重置次数并写审计和 `File.DeletionReplayed.v1`。需监控 DEAD_LETTER 数、最老待处理时间及 RUNNING 租约超时；任一死信告警。

## 合规删除

`POST /api/v1/staff/files/:id/compliance-delete` 需微信会话 Bearer，且调用方具备 `PLATFORM_MODERATOR` / `PLATFORM_SUPER`；body 为 5–500 字符的 `reason`。请求返回任务 `id/status`。可对 BOUND 文件发起，立即置 DELETING 阻断后续短链，Worker 物理删除后保留文件元数据与审计。重复请求返回既有任务；不存在返回 404。原因保存在审计记录，不进入 Outbox 或普通日志。已签发的 COS 60 秒 URL 无法即时撤销，合规处置需等待其自然失效或使用云侧强制控制。密码 `/api/admin/v1` 路径已停用删除。

本地模式删除 `storage/` 下对象及其元数据文件；真实 COS 模式使用 `DeleteObject`，404 视为已删除。COS 联调按当前用户授权延期，适配器测试覆盖成功、404 和可重试失败。

## 数据与恢复

迁移 `20261116140000_m3_be_03_file_cleanup` 增加 `FileStatus.DELETING` 和 `file_deletion_jobs`，会话/文件一对一唯一约束阻止重复任务。隔离库可执行对应 down 脚本；若存在 DELETING 文件，脚本拒绝回滚，须先完成或恢复任务。生产优先前向修复或快照恢复，不在有任务的库执行 down。

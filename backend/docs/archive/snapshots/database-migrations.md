# 数据库迁移与恢复


M8-SAFE-01 群管理禁用失败稿新增 `20261126124500_m8_group_management_drafts`，仅扩展 `content_safety_drafts.kind` 的 CHECK 约束。必须先应用 `20261126101500_m8_content_safety_drafts`。隔离环境回滚脚本为 `prisma/rollbacks/20261126124500_m8_group_management_drafts.down.sql`，发现仍有 `GROUP_MANAGEMENT` 草稿时主动拒绝回滚；生产按快照恢复或前向修复。本机尚未执行迁移。

## 部署与种子

部署环境只执行已提交迁移：

```bash
npm run db:migrate:deploy
```

开发或验收环境可在迁移完成后手动加载最小示例数据：

```bash
npm run db:seed
```

种子使用稳定主键和 `upsert`，可重复执行。它只创建开发示例用户，不应作为生产部署的自动步骤。

## 回滚原则

Prisma Migrate 不自动执行 down migration。生产环境优先使用数据库快照恢复或前向修复迁移；只有确认需要撤销、已备份且不存在后续业务数据时，才可人工执行对应的 `prisma/rollbacks/*.down.sql`。

初始迁移的回滚文件：

```bash
npx prisma db execute --schema prisma/schema.prisma --file prisma/rollbacks/20261113050000_init_infrastructure.down.sql
```

该脚本会永久删除初始迁移创建的用户、审计和 Outbox 表及枚举，并移除对应的 Prisma 迁移历史行，以便在隔离环境重新部署验证。执行前必须核对 `DATABASE_URL` 指向目标环境，并完成可恢复备份。若已有后续迁移或业务数据，不得直接执行，应创建独立前向修复迁移或从快照恢复。

## 验证清单

每个迁移至少验证：

1. 在空数据库执行 `npm run db:migrate:deploy` 成功。
2. 执行 `npm run db:seed` 两次，结果保持一致。
3. 运行 `npm run db:migrate:status`，不存在待执行或失败迁移。
4. 在隔离数据库执行回滚脚本，确认本卡对象被移除。
5. 再次部署迁移，确认数据库可恢复到最新结构。

## M1-BEA-03 身份会话

`20261113070000_m1_bea_03_auth_sessions` 新增 `auth_sessions` 和 `wechat_login_codes`。回滚文件为 `prisma/rollbacks/20261113070000_m1_bea_03_auth_sessions.down.sql`。只在确认没有后续迁移依赖这两张表、完成数据库快照且允许所有现有会话失效后执行；回滚后用户需要重新登录。生产环境优先采用前向修复或快照恢复。

## M2-BE-01 群组

本卡顺序执行 `20261114045148_m2_be_01_groups` 与 `20261114053000_m2_be_01_group_creation_idempotency`。前者创建群、成员、申请状态机和唯一约束；后者补齐创建幂等键及唯一索引。业务表、审计表和 Outbox 写入在同一 PostgreSQL 事务内完成，Worker 不改变群组业务状态。隔离库回滚须按第二迁移、第一迁移的倒序执行对应 `prisma/rollbacks/*.down.sql`，随后可重新 `migrate deploy`。生产库已有群组数据或后续迁移时，应优先前向修复或快照恢复，不执行这两个 down 脚本。

## M2-BE-02 群组完整管理

`20261114070000_m2_be_02_group_management` 新增 `group_management_logs`、成员禁用期限、有效 OWNER 唯一索引和到期扫描索引。本卡的成员/群组状态、管理日志、普通审计及 Outbox 在同一个 PostgreSQL 事务中提交；自动到期恢复也走相同边界。隔离库可执行 `prisma/rollbacks/20261114070000_m2_be_02_group_management.down.sql` 后重新 `migrate deploy`；生产库如已有管理日志或后续活动表依赖，应前向修复或快照恢复。

## M2-BE-03 活动、规则与成员

`20261114073148_m2_be_03_activities` 新增 `activities`、`activity_rules`、`activity_members`、状态枚举、创建幂等唯一约束、活动状态/日期/规则形状检查约束和有效 OWNER 唯一索引。活动、规则、创建者成员、审计与 Outbox 同事务写入；群解散事务同步结束该群已发布活动并写各自事件，失败则整体回滚。隔离库验证顺序：空库 `npm run db:migrate:deploy`；`npx prisma db execute --schema prisma/schema.prisma --file prisma/rollbacks/20261114073148_m2_be_03_activities.down.sql`；再次 `npm run db:migrate:deploy` 和 `npm run db:migrate:status`。生产环境有活动数据或后续迁移时优先前向修复或快照恢复。

## M2-BE-04 统一邀请

`20261114080228_m2_be_04_invites` 新增 `invites` 与 `invite_claims`，包含邀请码哈希唯一约束、同邀请同用户唯一 claim、目标类型与关联互斥检查、使用次数检查、到期和创建者索引。邀请、claim、群/活动加入、审计及 Outbox 同事务提交；Redis/Worker 不决定加入状态。隔离库可执行 `prisma/rollbacks/20261114080228_m2_be_04_invites.down.sql` 并重部署。生产库有邀请数据时优先前向修复或快照恢复。

## M2-BE-05 扫码场景别名

`20261114090000_m2_be_05_invite_scene` 为 `invites` 增加可空且唯一的 `scene_hash`，只存小程序码短场景别名哈希。已有邀请不需要回填；创建载体时按 code 确定性生成别名并绑定。临时 PNG 与 URL Link 缓存只在 Redis，过期自动清理；Redis 丢失后可重新生成，不影响邀请与加入记录。隔离库回滚文件为 `prisma/rollbacks/20261114090000_m2_be_05_invite_scene.down.sql`，只在无后续迁移或业务依赖时执行。

## M2-BE-06 邀请渠道与转化

`20261114100000_m2_be_06_invite_analytics` 新增 `invite_channels`、`invite_events` 以及 `invite_claims.channel_id/group_application_id`。加入事实与业务记录同事务；群组审核投影由既有 Outbox 事件可重放生成。隔离库回滚脚本：`prisma/rollbacks/20261114100000_m2_be_06_invite_analytics.down.sql`；生产优先前向修复或快照恢复。


## M2-BE-07 模板

`20261114120000_m2_be_07_templates` 新增 `template_categories`、`activity_templates`、活动来源模板 ID/版本及创建请求指纹。预置三种启用分类。模板使用次数、活动规则快照、成员、审计和 Outbox 在同一 PostgreSQL 事务提交；失败整体回滚。隔离库回滚文件为 `prisma/rollbacks/20261114120000_m2_be_07_templates.down.sql`，生产已有引用时优先前向修复或快照恢复。
# 后台管理员账号

`20261116100000_admin_accounts` 新增独立后台账号与会话表。回滚脚本 `prisma/rollbacks/20261116100000_admin_accounts.down.sql` 会删除全部后台账号和会话，仅用于隔离环境；生产环境优先前向修复或数据库快照恢复。

## M3-BE-01 上传会话

`20261116120000_m3_be_01_upload_sessions` 独立新增枚举和 `upload_sessions`，使用 `(owner_id, request_key)` 唯一约束、objectKey 唯一约束、正数大小 CHECK 及状态/到期索引。回滚脚本 `prisma/rollbacks/20261116120000_m3_be_01_upload_sessions.down.sql` 会删除会话和事件关联业务语义，仅用于隔离库演练；生产环境先保留云对象并用备份恢复或前向修复。

## M3-BE-02 文件元数据（待联调）

`20261116130000_m3_be_02_file_metadata` 新增文件状态、审核状态和 `files`，回填已确认上传会话；同一上传会话及 objectKey 均有唯一约束。完成确认与文件元数据、审计、Outbox 同事务。隔离库回滚文件为 `prisma/rollbacks/20261116130000_m3_be_02_file_metadata.down.sql`；生产已有文件元数据时优先前向修复或快照恢复。短期访问接口只对未绑定文件的上传者开放；绑定外键及 BOUND 文件的反向鉴权待 M4-BE-01 版本表与真实 COS 联调。

## M3-BE-03 文件清理

`20261116140000_m3_be_03_file_cleanup` 增加 DELETING 中间状态与持久删除任务表。任务唯一约束覆盖 uploadSessionId 和可选 fileId；领取/重试/死信依赖状态及时间索引。独立 down 脚本先删除任务表再重建不含 DELETING 的 FileStatus 枚举；若仍有 DELETING 文件会拒绝回滚。生产有文件或清理任务时先前向修复或快照恢复。详情见 `docs/file-cleanup-contract.md`。

## M3-BE-04 视频

`20261116150000_m3_be_04_video_upload` 增加 VIDEO 类别和文件视频时长约束；`20261116151000_m3_be_04_video_processing` 建立封面持久任务及转码预留状态。两次迁移属于同一卡，按 1510、1500 倒序回滚；存在视频会话或文件时拒绝回滚。生产优先前向修复或快照恢复，数据库恢复须同步恢复项目私有 `storage/` 对象。事务和外部存储边界见 `docs/video-contract.md`。

## M3-BE-05 位置快照

`20261116160000_m3_be_05_submission_locations` 建立独立位置快照表和经纬度、精度约束。由于 M4-BE-01 才建立 submission_versions，本迁移设置数据库写入门禁，拒绝孤儿位置；M4-BE-01 应在同一迁移中解除门禁并增加外键。隔离库回滚脚本：`prisma/rollbacks/20261116160000_m3_be_05_submission_locations.down.sql`。见 `docs/location-contract.md`。

## M4-BE-01 打卡创建

`20261116170000_m4_be_01_checkin_submissions` 新增记录、版本、附件绑定与唯一幂等键，替换位置表写入门禁为版本外键。隔离库 down 脚本 `prisma/rollbacks/20261116170000_m4_be_01_checkin_submissions.down.sql` 在有记录时拒绝回滚；生产优先前向修复或快照恢复。记录、版本、附件和位置绑定、审计、Outbox 在同一事务；外部文件对象只读复核。详见 `docs/checkin-contract.md`。

## M4-BE-02 每日额度

`20261116180000_m4_be_02_daily_quota` 新建 `user_activity_daily_stats` 并从已有有效提交回填。`(activity_id,user_id,stat_date)` 唯一，计数非负；提交事务锁定该行，并从原始记录校准后校验活动日上限。隔离库回滚脚本为 `prisma/rollbacks/20261116180000_m4_be_02_daily_quota.down.sql`，生产须在维护窗口或采用前向修复。见 `docs/checkin-daily-quota-contract.md`。

## M4-BE-03 打卡版本与状态

`20261116190000_m4_be_03_versions_lifecycle` 增加删除元数据、版本变更原因、状态审计和幂等操作表；将附件绑定改为可在同一记录的多个版本复用，并由数据库触发器禁止跨记录复用。对应 down 脚本在存在编辑或非 VALID 记录时拒绝回滚。生产已有记录时优先前向修复或快照恢复。详情见 `docs/checkin-lifecycle-contract.md`。

## M4-BE-04 日历史

`20261116200000_m4_be_04_history_indexes` 为附件反向版本查询增加 `submission_files.file_id` 索引；独立 down 脚本只删除该索引。同期校正 Prisma 模型：M4-BE-03 迁移已经移除 `file_id` 单列唯一约束，允许同一记录的多个版本复用文件，但旧 Prisma schema 仍错误标为唯一；数据库结构未在本卡重复改写。见 `docs/checkin-history-contract.md`。

## M4-BE-05 一键签到

`20261116210000_m4_be_05_one_tap_signin` 新增签到场次及记录，分别由 `(created_by,creation_key)` 和 `(session_id,user_id)` 唯一约束保护幂等；触发器禁止签到记录的活动 ID 与场次活动不一致。场次/记录、审计与 Outbox 在各自创建事务内原子提交。隔离库 down 脚本会删除所有场次与签到记录；生产有数据时采用前向修复或数据库备份恢复，不应直接回滚。见 `docs/signin-contract.md`。

## M4-BE-06 扫码签到

`20261116220000_m4_be_06_scan_tokens` 扩展场次轮换/有效期配置与记录的 token jti/轮次，增加 `(token_jti,user_id)` 唯一索引和来源字段 CHECK。业务状态与消费痕迹同一签到事务提交；Redis 只作限流，不作为签到真相源。独立 down 脚本会删除消费痕迹，生产有扫码记录时优先前向修复或备份恢复。见 `docs/signin-contract.md`。

## M4-BE-07 签到进度

本卡不改变数据库 schema，因此没有迁移或 down 脚本。进度从原始成员与签到记录实时重算；Redis/WebSocket 丢失消息时通过鉴权轮询恢复。见 `docs/signin-progress-contract.md`。

## M4-BE-08 补卡

`20261116230000_m4_be_08_makeup` 新增规则、申请、补卡记录表及状态枚举。`(user_id,request_key)` 与有效申请目标日部分唯一索引防止重复；补卡记录触发器校验活动、用户、日期和实际提交时间。规则及申请通过活动行锁串行化；补交事务把申请状态、打卡、日统计、审计和 Outbox 原子提交。独立 down 脚本拒绝在申请或补卡记录存在时回滚，生产有数据时采用前向修复或备份恢复。见 `docs/makeup-contract.md`。

## M5-BE-01 日统计事实

`20261116240000_m5_be_01_daily_facts` 新增完成来源与口径版本，并从原始有效打卡回填来源。部署后运行 `npm run statistics:daily:rebuild` 校准历史应完成日、按时和连续快照。独立 down 脚本在已有计算投影时拒绝回滚。见 `docs/daily-fact-contract.md`。

## M5-BE-02 聚合统计

`20261116250000_m5_be_02_aggregate_stats` 新增月、年、全局投影表及唯一约束、非负约束和排行预留索引。部署后运行 `npm run statistics:aggregate:rebuild`，因为旧事件可能已由空处理器签收。独立 down 脚本仅允许投影表为空时回滚。见 `docs/aggregate-statistics-contract.md`。

## M5-BE-03 统计校准

`20261116260000_m5_be_03_statistics_calibration` 新增排行索引和校准运行记录表。部署后 Worker 在上海时间每日 02:15 生成校准 Job；手工局部修复用 `npm run statistics:calibrate -- --from YYYY-MM-DD --to YYYY-MM-DD [--activity-id UUID] [--user-id UUID]`。独立 down 脚本在存在运行记录时拒绝回滚。详见 `docs/statistics-calibration-contract.md`。

## M5-BE-05 汇总预设

`20261116270000_m5_be_05_summary_presets` 新增 `summary_presets`，含拥有者、范围、名称唯一约束及 JSON 类型检查。单卡独立迁移；`prisma/rollbacks/20261116270000_m5_be_05_summary_presets.down.sql` 仅在表为空时允许回滚。有数据时先备份并采用前向修复；接口契约见 `docs/summary-contract.md`。

## M5-BE-06 导出任务

`20261116280000_m5_be_06_exports` 创建导出任务、唯一幂等键和状态索引；`20261116280001_m5_be_06_export_constraints` 添加范围、类型、JSON 与脱敏策略约束；`20261116280002_m5_be_06_export_scope` 开放群组与逐记录导出。三条迁移按顺序执行。仅在任务表为空时按 02、01、00 顺序运行 down；生产有数据时备份并前向修复。任务创建与审计同事务，投递由每分钟调和任务补偿。详见 `docs/export-contract.md`。

## M9-BE-01 书本与绑定

`20261117090000_m9_be_01_books` 新增书本、群书架和活动绑书，两个关联表复合主键防重复；创建键在用户范围内唯一。对应 `rollback.sql` 仅用于无业务数据的隔离环境；生产有书本、关联或下游提交快照时，先备份并采用前向修复。完整 35 条迁移已部署的隔离环境中，必须先撤销依赖它的 M9-BE-03 书本快照外键，再撤销 M9-BE-02 音频枚举，最后回滚 M9-BE-01；恢复时按 01→02→03 正序执行。`npm run verify:m9-be-01:migrations` 已按此顺序验证空库回滚、重建及外键恢复，不使用 `CASCADE` 掩盖依赖。详见 `docs/book-contract.md`。

## M9-BE-02 音频上传

`20261117100000_m9_be_02_audio` 为 `UploadCategory` 增加 `AUDIO`，为 `files` 增加受检查约束的 `audio_duration_ms`。同目录 `rollback.sql` 仅在 AUDIO 会话/文件为空时重建旧枚举并移除列。空 schema 部署、回滚、重建可用 `npm run verify:m9-be-02:migrations`。详见 `docs/audio-upload-contract.md`。

## M10-BE-01 圈子周月投影模型

`20261117120000_m10_be_01_group_stats` 新建 `user_group_weekly_stats` 与 `user_group_monthly_stats`。以群、用户、周一日期或月初日期唯一定位投影行；保存完成日、计榜完成日、去重书数、录音数、录音总毫秒数、按时日及口径版本。总时长使用 `BIGINT` 避免累积溢出，API 层未来须安全转换。数据库限制周期起点、非负数值、计榜日不超过完成日，并建立四类排行榜索引。两表仅是投影存储，M10-BE-02 才负责 Outbox 消费、回放和回填，部署本迁移后空表属于预期状态；现有 M10-SLICE-01 读路径继续可用。

单卡 `rollback.sql` 只允许两表都为空时回滚；已有投影数据时先备份并采用前向修复或快照恢复。隔离空 schema 的全量迁移、约束、拒绝有数据回滚、清空回滚和重建通过 `npm run verify:m10-be-01:migrations` 验证。群统计只允许投影 `activities.group_id` 匹配且 `type=CHECKIN` 的活动，个人活动不应进入群表；该范围由 M10-BE-02 的投影事务执行并测试。

## M10-BE-04 个人周月阅读投影

`20261117130000_m10_be_04_personal_stats` 新建用户周／月阅读投影表，键为 `(user_id,week_start)` 和 `(user_id,stat_month)`，记录完成日、计榜完成日、书数、录音数、录音毫秒时长和口径版本。两表仅保存数字与用户 ID，无正文、文件地址或手机号。按日期起点、非负值与计榜边界约束；`BIGINT` 时长由 API 转为十进制字符串。单卡 `rollback.sql` 仅在投影表为空时执行，生产有数据先备份并前向修复。`npm run verify:m10-be-04:migrations` 覆盖隔离空库迁移、约束、带数据拒绝回滚与重建；部署后用 `statistics:personal:rebuild` 回填旧事件。全站榜显式参与规则由下一条同卡迁移承载。
`20261117131000_m10_be_04_global_participation` 在用户维度保存主动参与状态，默认关闭；启用时间必填。参与状态写入与审计同事务，重复设置无新增审计；读榜时直接 join 当前 enabled 状态，退出立即生效。独立 `rollback.sql` 在有任何参与记录时拒绝删除表，生产先备份并前向修复。M10-PM-02 已明确批准主动参与和公开字段；`verify:m10-be-04:migrations` 还验证参与表约束、带数据拒绝回滚及重建。两个迁移按 1310→1300 逆序回滚，不能覆盖历史迁移。

## M9-BE-05 公开书与系统目录

迁移 20261117180000_m9_be_05_public_books 增加可见/审核状态、后台审核者和数据库约束；20261117181000_m9_be_05_catalog_idempotency 增加系统书创建键部分唯一索引。既有书默认私有。第一条 rollback 遇到公开/审核/系统书时拒绝执行，第二条逆序回滚。空库全量部署与逆序回滚重建用 npm run verify:m9-be-05:migrations 验证。生产有数据时先备份并前向修复。

## M11-BE-02 管理录音播放审计

20261117182000_m11_be_02_audio_preview_audit 扩展 GroupManagementAction 枚举，复用已有 group_management_logs，签发时写 AUDIO_PREVIEW_GRANTED。rollback 在已有播放审计时拒绝回滚；生产先备份并前向修复。隔离空库部署、回滚、重建见 npm run verify:m11-be-02:migrations。

## M7-BE-02 反馈工单

`20261119090000_m7_be_02_feedback_tickets` 新建 `feedback_tickets`、`feedback_messages`、`feedback_attachments`。工单含类别/状态/优先级、幂等键、加密联系电话与脱敏字段、白名单 `client_context`；消息含 `USER/STAFF/STAFF_INTERNAL/SYSTEM`；附件 `purpose` 固定 `FEEDBACK_ATTACHMENT` 且 `file_id` 唯一。隔离库回滚：`prisma/rollbacks/20261119090000_m7_be_02_feedback_tickets.down.sql`（先附件、消息，再工单）。生产有工单数据时优先快照或前向修复。

## M7-BE-03 平台运营审核人

`20261119100000_m7_be_03_staff_reviewers` 为 `books` 增加可空 `reviewed_by_user_id`（微信审核人），为 `file_deletion_jobs` 增加可空 `requested_by_user_id`。与既有 `reviewed_by_admin_id` / `requested_by_admin_id` 并存（过渡期双写）。回滚：`prisma/rollbacks/20261119100000_m7_be_03_staff_reviewers.down.sql`。

## M8-BE-03 账号注销

`20261120090000_m8_be_03_account_deletion` 增加 `FileDeletionReason.ACCOUNT_DELETION`、`users.deleted_at`，并将 `submission_locations.latitude/longitude` 改为可空（注销擦除坐标）。回滚：`prisma/rollbacks/20261120090000_m8_be_03_account_deletion.down.sql`（先回填 null 坐标为 0，再恢复 NOT NULL；枚举值 `ACCOUNT_DELETION` 保留）。生产有已注销用户或擦除坐标时优先快照/前向修复。见 `docs/account-deletion-contract.md`。

## M8-SAFE-01 文件名微信审核记录

`20261125190000_m8_filename_wechat_passed_at` 给 `upload_sessions` 和 `files` 增加可空 `filename_wechat_passed_at`，不回填历史文件。上传会话仅在微信文本 `live` 审核通过后记录时间；完成上传时复制到文件。回滚脚本为 `prisma/rollbacks/20261125190000_m8_filename_wechat_passed_at.down.sql`，仅在隔离环境且确认无后续依赖时删除两列；生产优先前向修复。先部署迁移，再启用读取代码，否则读取新列会失败。本机 Jest 使用事务内临时表验证新增列、历史 `NULL` 与回滚，不代表目标库已部署。

## M8-SAFE-02 媒体结果站内信类型

`20261126093000_m8_media_review_inbox_kinds` 扩展现有 `inbox_messages.kind` CHECK，允许媒体拒绝、待审超时及迟到通过三类通知；不改已有消息。回滚脚本 `prisma/rollbacks/20261126093000_m8_media_review_inbox_kinds.down.sql` 在仍有新类型消息时拒绝回滚；生产优先备份后前向修复。部署此迁移前不能启用媒体通知写入代码。

## M8-BE-05 备份与恢复

全库备份/恢复与 RPO·RTO 见 [m8-be-05-backup-restore-20261120.md](../records/m8-be-05-backup-restore-20261120.md)。本机演练：`npm run integrate:m8-be-05`（`pg_dump -Fc` → 空库 `pg_restore` → `files.objectKey` 夹具对账；Redis AOF 非真相源）。生产事故优先卷快照/`pg_restore`，**不要**依赖空库重放全部 migration（本仓空库 deploy 存在历史依赖断点）。`prisma/rollbacks/*.down.sql` 仍仅隔离空数据使用。

## M8-BE-05 备份与恢复

无新 Prisma 迁移。隔离演练：`npm run integrate:m8-be-05`（`pg_dump -Fc` / `pg_restore` + 本地对象对账 + Redis AOF 检查）。生产恢复优先数据库快照/`pg_restore`，不要依赖空库重放全部历史 migration（本仓空库 deploy 存在历史依赖断点）。策略与 RPO/RTO 见 `docs/m8-be-05-backup-restore-20261120.md`。

## P0-07 本人测试发送首次结果

`20261221130000_notification_test_send_results` 为原始 SQL 表 `wechat_subscription_receipts` 增加可空 `delivery_status`、`delivery_code`、`delivery_available_count` 及组合 CHECK；历史行保持空值，不回填为 SENT。`request_key` 从 80 扩为 100，以容纳最长 80 字符公开键加内部 `test-send:` 前缀。表当前不由 Prisma model 表达，本卡不改 schema.prisma。

应用代码依赖新增字段，需先迁移再更新 API/Worker。本轮只在一次性隔离 PostgreSQL 重放迁移、验证 migrate status 和 down/up，未应用到现有环境。回滚脚本 `prisma/rollbacks/20261221130000_notification_test_send_results.down.sql` 会丢失结果证据；存在长度超过 80 的内部键时主动拒绝回滚，禁止截断幂等键。详见 [通知投递契约](notification-delivery-contract.md) 和 [回归记录](../records/p0-07-notification-result-validation.md)。

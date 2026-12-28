# M11-BE-02 圈主管理录音播放契约


`POST /api/v1/groups/:groupId/checkins/:submissionId/audio/:fileId/access` 使用小程序 Bearer token、三个 UUID 路径参数，无请求正文。成功返回 `{fileId,durationMs,url,expiresAt,mode:"PREVIEW"}`，地址最长 60 秒；客户端仅在内存中使用，过期重新请求，不持久化、不写日志。API 使用统一 envelope/requestId。旧 M11 详情兼容增加 `audios: [{fileId,durationMs,canPlay}]` 与真实 `audioAvailable`；列表仅给录音数量/时长及 `audioAvailable`，不附文件 ID。非有效记录的详情 `audios=[]`。

对象权限：请求者须为本群当前 ACTIVE OWNER/ADMIN；群须 ACTIVE；提交必须是本群 CHECKIN 活动且目标成员提交时间在保存的在群区间内；提交须 VALID、文件须在当前版本、类别 AUDIO、状态 BOUND、审核未拒绝、所属用户/活动/上传会话/objectKey 均匹配。`allowViewOthers=false` 不阻断管理访问。普通成员 403，其他群/个人活动/非当前版本/无关文件 404，无效提交或文件 409。文件 HEAD 复核 MIME、大小与 ETag；存储失败沿用 `SERVICE_UNAVAILABLE`。不将 URL、objectKey、正文、完整手机号写入审计或普通日志。

每次成功签发在同一授权事务中写 `GroupManagementLog`，`action=AUDIO_PREVIEW_GRANTED`、`targetUserId`、`requestId`、`afterState={submissionId,fileId,expiresAt}`，不新增 Outbox 事件、队列或环境变量。现有 `GET /api/v1/groups/:id/management-logs` 可查审计。网络重试会生成新的短期地址并各记一条审计；不改变业务记录。

迁移 `20261117182000_m11_be_02_audio_preview_audit` 只扩展群管理动作枚举；`rollback.sql` 遇到已签发审计记录拒绝回滚，生产需备份后前向修复。`npm run verify:m11-be-02:migrations` 在隔离空库执行全量迁移、回滚与重建。真实 COS 与微信真机播放/续签仍需联调。

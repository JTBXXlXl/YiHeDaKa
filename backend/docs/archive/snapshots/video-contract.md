# M3-BE-04 视频上传与封面契约


2026-11-23：新增 OSS 和小程序 5 MiB 分片直传，API 不接收完整视频。权限、时限和私有 ACL 见 [oss-storage-contract.md](oss-storage-contract.md)。真实 OSS 视频链待联调。

上传会话沿用 `POST /api/v1/uploads/sessions`，`category=VIDEO`。仅支持 `.mp4`/`video/mp4` 和 `.mov`/`video/quicktime`；单视频上限 100 MiB、300 秒，每批最多一个，批次合计 100 MiB。服务器从 MP4/MOV movie header 读取时长，不采信客户端值。原 Bearer、`Idempotency-Key`、归属及状态规则不变。完成确认复核大小、MIME、签名、时长；超限或无有效 movie header 返回冲突。

返回 `grant.multipart=true`、`partSizeBytes=5242880`、`partCount`。COS 模式使用限定单个 objectKey 的短期 STS 权限执行 InitiateMultipartUpload、UploadPart、CompleteMultipartUpload、AbortMultipartUpload，完成后调用会话 `/complete`；API 不接收完整视频。未完成的 COS multipart uploadId 需配置 COS 生命周期清理。真实桶尚未联调。

本地模式依次调用 `PUT /api/v1/uploads/local/:id/parts/:partNumber`、`POST /api/v1/uploads/local/:id/assemble`、会话 `/complete`。每片不超过 5 MiB，片号与预期片数一致；请求需原上传者 Bearer。相同片号相同内容可重试，不同内容冲突。分片保存在项目 `storage/` 私有目录，流式组装，不缓存整个 100 MiB 文件。单文件本地上传入口拒绝视频。

文件元数据含 `videoDurationMs` 和 `coverStatus`；`POST /api/v1/files/:id/cover/access` 对有该文件权限的用户签发 60 秒私有封面地址。视频预览沿用文件私有访问入口。

确认时文件、时长、`video_processing_jobs`、审计、`Upload.SessionCompleted.v1` 与 `Video.Uploaded.v1` 同事务。Worker 每 30 秒扫描持久任务，用行锁和 120 秒租约；最多 5 次尝试，指数退避后进入 `DEAD_LETTER`。封面写入在确认事务提交后，任务完成、审计、`Video.CoverReady.v1` 同事务。任务可在进程重启后领取过期租约；固定 objectKey 保证重复处理覆盖同一对象。人工重放需先核对文件有效并记录运维操作，再将死信任务状态改为 `FAILED`、attempts 改为 0、nextAttemptAt 改为当前时间。文件删除先清封面再清视频。

当前封面为默认 PNG，尚未提取真实视频帧。`VideoTranscodeStatus.NOT_REQUESTED` 是扩展位，未执行转码。真实 COS 联调、视频帧提取与转码处理器需后续完成，本卡按待联调交付。

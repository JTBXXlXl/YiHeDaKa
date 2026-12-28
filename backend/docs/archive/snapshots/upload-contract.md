# 上传会话与对象确认契约

## 当前用途与资格

POST /api/v1/uploads/sessions 要求 Bearer、Idempotency-Key 和 batchId/category/originalName/mimeType/sizeBytes。普通活动附件还须 activityId；无 activityId 的新上传仅允许 IMAGE，用于头像/封面，不允许书籍 DOCUMENT 或其他非图片用途。书籍与反馈工单 HTTP 入口已卸载，不能再把其附件绑定作为当前流程。

个人活动要求有效活动成员；圈内计划任务要求 ACTIVE 圈成员，且 openToMembers=true 或已有 ACTIVE 活动成员。开放参与者可以在首次打卡前上传，上传本身不建立成员。圈内独立任务、旧阅读容器、未发布/到期等不可用活动拒绝新会话和 PENDING 首次 complete。

## 当前接口

- POST /api/v1/uploads/sessions：创建会话。同用户同键同参复用，异参 409；返回 id、status、objectKey、expiresAt、grant。键格式与长度以 UploadController/Service 校验为准。
- POST /api/v1/uploads/sessions/:id/complete：仅本人，复核对象大小/MIME/签名及活动状态，确认文件并将会话置 UPLOADED。已完成的幂等重放返回既有结果，不新建文件。
- POST /api/v1/uploads/sessions/:id/cancel：仅本人，按 PENDING/UPLOADED 和绑定状态校验，重复取消按现有结果处理。
- PUT /api/v1/uploads/local/:id：local 模式鉴权传原始字节。
- 视频分片、组装、进度等当前方法见 [API 路由索引](api-contract.md)，具体字段见 upload.dto.ts。

batchId 为同次提交稳定标识，不能跨活动/用途混用。objectKey 由服务端生成，不接受任意自定义 key。无活动图片的路径占位不代表存在真实活动。上传完成不等于已绑定；BOUND 由资料或打卡事务写入。

## 大小、类型与审核

扩展名、MIME 和文件签名必须一致。支持的图片、文档、压缩包、音频和视频白名单由 UploadPolicy 定义，音频还包括 audio/webm 的规范化处理。类别大小/数量和总大小由 UPLOAD_MAX_* 与活动内容规则共同限制；视频同批最多 1、音频同批硬顶 5，不能用普通文件计数覆盖音频规则。

live 下 IMAGE/AUDIO 超过 10 MiB 拒绝；其上传确认后初始 PENDING，微信当前对象审核通过后才可向他人展示。DOCUMENT/ARCHIVE/VIDEO 跳过微信媒体审核，服务端校验/封存完成后按当前完成逻辑设文件审核状态，不宣传为微信已审核。拒绝、删除状态与对象归属仍限制绑定和读取。

originalName 单独进行文字审核；失败保存本人 UPLOAD_INTENT 加密稿和原键，重试重新审核，客户端需重新选择本地文件。文件名审核不替代媒体审核。

## 存储、事务与并发

COS_MODE 可选 local/cos/oss。cos/oss 返回单对象临时授权，客户端直传；local 返回鉴权 URL，使用持久化 storage 目录，API/Worker 必须共享该卷。不得保存长期密钥或公开静态挂载业务对象。

local 上传使用数据库租约约束全局/用户并发，分片与完成/取消存在互斥状态校验。会话完成、文件元数据、审计和 Upload.SessionCompleted 等 Outbox 按当前事务边界写入。云对象确认、封存和短链仍需复核 HEAD/ETag，已发临时凭证的物理传输与数据库业务状态不同。

已有 OSS 适配与本地对象迁移/回退脚本见 [OSS 契约](oss-storage-contract.md)；不能再写“迁移工具尚未实现”，也不能仅切 COS_MODE 代替数据迁移。目标环境是否执行迁移须另有运行记录。

实现：[上传服务](../../../src/modules/file/upload.service.ts)、[策略](../../../src/modules/file/upload.policy.ts)、[DTO](../../../src/modules/file/upload.dto.ts)。历史联调结论不作为本次验收。

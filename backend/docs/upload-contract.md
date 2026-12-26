# M3-BE-01 上传会话契约

> 2026-12-21：书籍上传关闭。未传 activityId 时仅允许头像/封面 IMAGE，DOCUMENT 等类型拒绝；历史无活动非图片 PENDING 会话不能 complete。活动打卡附件上传继续按既有类别规则开放，已完成上传的幂等回放保留。以下个人书本上传说明失效。见 [关闭契约](retired-features-contract.md)。

P1-01 增量：活动上传的预检、创建事务复核以及 PENDING 会话首次 complete 统一检查有效状态和截止时间；到 `endAt` 后，即使原始状态仍为 PUBLISHED，也按不可用活动返回既有 404。复核使用活动行锁，与到期 Worker、编辑、结束、归档和重开串行化。失败不新建会话/文件，也不将原 PENDING 标为 UPLOADED。已 UPLOADED 的 complete 重放仍返回既有文件结果，不重新创建文件；历史文件读取仍依原访问权限策略。COS/OSS 已发出授权的物理传输截止及已有对象清理策略不在本次改变范围。

## P0-02 live 附件策略统一

当前 `DOCUMENT`、`ARCHIVE`、`VIDEO` 跳过微信媒体异步审核，完成上传的服务端对象校验与封存后初始化为 `PASSED`，允许进入附件绑定校验；这不代表微信已审查内容。`IMAGE`、`AUDIO` 在 live 模式仍受 10 MiB 审核上限约束，完成后为 `PENDING` 并走微信审核。绑定仍检查上传者、活动、批次、文件/会话状态、拒绝/删除状态、数量/总大小及对象 MIME、大小、etag、文件头；打卡内容类型与数量仍由活动规则单独限制。此说明优先于下文历史审核限制描述，不重新开放已关闭的书籍或反馈接口。

2026-11-23 OSS-BE-01：新增 `COS_MODE=oss` / `grant.mode=oss`，使用阿里云 STS 单对象直传。配置、时限、小程序适配和历史本地对象离线迁移见 [oss-storage-contract.md](oss-storage-contract.md)。真实桶待联调，不能只切配置代替迁移。

## API

创建个人或圈子书本时上传图片、文档，`POST /api/v1/uploads/sessions` 可不传 `activityId`；上传完成后将 `fileId` 作为 `coverFileId` 或 `contentFileId` 提交给 `POST /api/v1/books` 或 `POST /api/v1/groups/:id/books/create`。反馈工单附件（M7-BE-02）同样不传 `activityId`，仅 `IMAGE`，绑定后 `purpose=FEEDBACK_ATTACHMENT`，不可走打卡附件绑定。活动中的打卡附件仍必须传 `activityId`，并按活动参与规则校验。书本上传只接受 `IMAGE` 和 `DOCUMENT` 类别。

全部需微信 Bearer 登录，响应沿用统一信封；不会返回用户正文、完整手机号或云长期密钥。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/v1/uploads/sessions` | `Idempotency-Key` 必填（8–80 位字母、数字、下划线、连字符）；请求含 `batchId`、`category`、`originalName`、`mimeType`、`sizeBytes`，活动附件另传 `activityId`。已发布 CHECKIN 活动的附件：个人活动要求 ACTIVE 活动成员；圈活动要求 ACTIVE 圈成员，且开放参与或已有 ACTIVE 活动成员。开放参与的圈成员可在首次打卡前上传，上传本身不创建活动成员关系。不传 `activityId` 时仅允许个人书本图片或文档。返回 `id/status/objectKey/expiresAt/grant`。同键同参返回同一会话；异参 409。 |
| POST | `/api/v1/uploads/sessions/:id/complete` | 仅创建者；复核对象存在、HEAD MIME/大小和对象头格式，成功变为 `UPLOADED`，重复请求返回原结果。 |
| POST | `/api/v1/uploads/sessions/:id/cancel` | 仅创建者；`PENDING/UPLOADED` 可取消，重复取消返回原结果。 |
| PUT | `/api/v1/uploads/local/:id` | `COS_MODE=local` 时使用；开发机与初期服务器私有存储均适用，使用同一微信 Bearer 和对象 MIME 传原始字节。 |

`batchId` 是一次提交的稳定 UUID。同一批次不得跨活动或个人书本用途；含未过期已取消会话的数量仍计入上限，因为云凭证在过期前仍可能写入。图片与普通文件分别计数，合计大小另受上限控制。`objectKey` 完全由服务端生成，格式 `uploads/{userId}/{activityId}/{sessionId}.{extension}`；个人书本上传的路径段使用全零 UUID，占位符不代表活动。请求体不接受自定义 key。无成员资格或冒用其他用户的会话统一返回 404。

`grant.mode=cos` 时包含单对象 `PutObject` 临时凭证、桶、地域和到期时间；客户端直传 COS，不经 API 转发。真实桶必须为 private，不能给 AllUsers/AuthenticatedUsers 授权。前端不得持久化或记录临时密钥。`grant.mode=local` 时提供鉴权 `uploadUrl`，开发机与初期生产服务器均可用。真实云模式需要 `COS_MODE=cos`、`COS_BUCKET`、`COS_REGION`、`COS_SECRET_ID`、`COS_SECRET_KEY`。

本地模式将对象及 MIME/大小/校验和元数据写入后端项目根目录的 `storage/`（可用 `LOCAL_STORAGE_ROOT` 指定项目内相对目录，默认 `storage`）；目录已加入 `.gitignore`，不能作为静态目录公开。部署时 API 与 Worker 必须挂载同一个持久化卷；数据库与文件卷需形成同一恢复点的备份。对象按服务端生成的 `uploads/{userId}/{activityId}/{sessionId}.{extension}` 存放；进程重启后可继续确认和访问。测试环境使用独立子目录并在测试后清理。

未来迁移 COS 时，不得只切换 `COS_MODE`。应先以 `files` 和 `upload_sessions` 中的 `bucket/objectKey` 建清单，按对象复制并复核字节数、MIME 和校验和，再在可回滚的批次中更新存储位置元数据；预览/下载与清理需在迁移期按每条记录的存储位置路由。全部历史对象可读、短期访问地址可用、清理任务可运行并完成备份后，再关闭本地写入；迁移脚本及双存储读取适配器尚未实现，须另立开发与验收卡。

完成确认与取消的状态、审计及 Outbox 事件位于同一 PostgreSQL 事务。COS HEAD/前缀读取发生在确认事务前且不改变云对象；签发 STS 发生在创建事务提交后。COS/STS 请求限时 8 秒；若 STS 暂时失败，PENDING 会话保留，客户端以同一幂等键重试。COS 凭证过期前可覆盖对象，因此 M3-BE-02 绑定时必须重新核对 ETag/大小/MIME；M3-BE-03 负责孤儿对象与过期会话清理。

## 状态与限制

`PENDING → UPLOADED → CANCELED` 或 `PENDING → CANCELED`；`EXPIRED` 为后续清理任务状态。`UPLOADED` 只是服务端确认对象，不代表已绑定打卡。`UPLOAD_MAX_IMAGE_MB`、`UPLOAD_MAX_FILE_MB`、`UPLOAD_MAX_IMAGE_COUNT`、`UPLOAD_MAX_FILE_COUNT`、`UPLOAD_MAX_TOTAL_MB` 控制上限，默认 10/50/9/5/100。上传会话 10 分钟到期。COS 超时、限流和临时凭证失败统一 503，允许保留幂等键重试；不匹配 MIME、大小、内容头或对象不存在返回 409，需重新上传或新建会话。

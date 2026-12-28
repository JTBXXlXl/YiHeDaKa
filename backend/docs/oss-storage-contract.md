# 私有对象存储与离线迁移

## 配置与权限

保留 `COS_MODE` 开关名称以兼容旧部署，仅在完成历史迁移后设为 `oss`。API / Worker 必须使用一致配置；长期密钥由用户注入环境，不进入代码、日志或小程序。

```dotenv
COS_MODE=oss
OSS_BUCKET=<private-bucket>
OSS_REGION=oss-cn-hangzhou
OSS_STS_ROLE_ARN=acs:ram::<account-id>:role/<upload-role>
OSS_ACCESS_KEY_ID=
OSS_ACCESS_KEY_SECRET=
```

公网 Endpoint：`oss-cn-hangzhou.aliyuncs.com`；对象域名：`<private-bucket>.oss-cn-hangzhou.aliyuncs.com`。强制 HTTPS，不接受客户端指定 Endpoint。角色 ARN 必须包含 `role/`，不能使用 RAM 登录名或 `user/` ARN。

RAM 角色信任策略应允许指定 RAM 用户扮演；RAM 用户需该角色 ARN 的 `sts:AssumeRole` 权限，不必授权所有角色。角色基础权限对 `acs:oss:*:*:<private-bucket>/uploads/*` 允许 `oss:PutObject`、`oss:AbortMultipartUpload`；服务端签发时再收紧到单个 objectKey。客户端不能读取、列举、修改 ACL 或写 `sealed/`。

后端 RAM 用户还需当前桶的 `oss:GetBucketAcl`，以及桶对象的 `oss:GetObject`、`oss:PutObject`、`oss:DeleteObject`。迁移校验另需 `oss:GetObjectAcl`，可在迁移签收后移除。CopyObject 封存依赖源 GetObject / 目标 PutObject。桶和对象保持私有，不配置匿名访问策略。

微信公众平台配置对象域名到 request / downloadFile 合法域名。本实现通过 `wx.request` PUT 字节及分片；未来改为 `wx.uploadFile` 时再配置 uploadFile 域名。开发者工具若有浏览器跨域校验，CORS 仅开放实际来源、必要方法/请求头及 ETag 响应头；CORS 与微信合法域名是不同检查。桶应配置清理未完成 multipart 的生命周期，兜底取消/断线后的残留分片。

## 上传和访问

原 API、Idempotency-Key、归属/成员权限、配额、MIME/大小/文件头、音视频时长校验和业务事务不变。`grant.mode` 新增 `oss`。`bucket/region/objectKey/expiresAt/credentials` 结构不变；OSS 模式下 `tmpSecretId/tmpSecretKey/sessionToken` 分别是临时 STS AccessKeyId / AccessKeySecret / SecurityToken，不能持久化或记录。长期 AccessKey 不返回客户端。

普通文件直接 PUT 到 OSS。视频按 5 MiB 分片执行 InitiateMultipartUpload → UploadPart → CompleteMultipartUpload，再调用后端会话 `/complete`；API 不接收完整视频。初始化使用原视频 MIME。错误/取消尽力 AbortMultipartUpload，过期或网络异常可能使取消失败，由桶生命周期兜底。小程序复用 SHA1/HMAC 进行 OSS V1 签名，无新增云 SDK 依赖。

STS 最短有效期 900 秒，但本项目会话为 600 秒。会话策略使用 `DateLessThan/acs:CurrentTime` 限制到真实会话到期时间，并要求 HTTPS；不能把批次保护时限延长为 15 分钟。对公开对象 ACL 的 PutObject 显式 Deny；正常上传初始化显式指定私有对象 ACL。

完成前按源 ETag 条件复制到新 `sealed/{uuid}/uploads/…`，目标显式私有并复核元数据；临时凭证不能覆盖目标。私有访问仍先执行既有对象级鉴权，再签发不超过 60 秒的 HTTPS URL。云错误统一安全 503，不记录 SDK 原始异常、连接信息或签名 URL。

## 离线迁移与回退

本工具采用完整停写切换，不提供混合存储读取。迁移前备份数据库及本地持久化卷并验证可恢复，确认数据库、环境、卷挂载位置和受控清单目录。停止全部 API / Worker、定时任务及其他写入者；待 PENDING 会话到期，并在原模式清理流租约后停止 Worker。迁移期间数据库及本地目录保持静止。

工具仅读进程环境，不自动加载 `.env`。运维可安全注入环境，或自行确认配置文件后使用 Node 的 `--env-file` 参数。迁移时保持 `COS_MODE=local`，配置原数据库、原 LOCAL_STORAGE_ROOT 和 OSS 目标。清单包含内部对象 key/数据库标识，按私有数据管理，不入 Git。

```powershell
# 在 backend 根目录执行；受控清单目录须预先存在，文件名不能已存在。
node scripts/oss-local-migration.cjs plan D:/private-migration/oss-plan.json --offline
node scripts/oss-local-migration.cjs copy D:/private-migration/oss-plan.json --offline
node scripts/oss-local-migration.cjs apply D:/private-migration/oss-plan.json --offline
```

`plan` 只读对象/数据库并生成清单和原 bucket/ETag 快照。核对非删除文件、已完成会话、书封面、视频封面和未过期导出引用；扫描也包括预览页及有效元数据的未引用对象，不扫描其他私有目录。拒绝路径越界/符号链接、坏校验和、缺元数据、缺有效引用对象。单表超过 10 万行需另做分批方案。

`copy` 保留原 objectKey，显式私有、禁止覆盖写；同 key 已存在时仅复用内容和元数据完全匹配的私有对象。对每个对象校验大小、MIME、完整 SHA-256、对象 ACL，成功生成 `.verified.json`。云端 ETag 不当作内容 SHA-256。失败可重跑；已有成功校验报告时检查报告后继续 apply，不覆盖报告。

`apply` 再验远端完整内容/ETag、本地清单和数据库快照。随后在短事务内锁定相关表，同步更新 files / upload_sessions 的 bucket 和 ETag，并写审计；网络复制/校验不在事务内。快照变化时拒绝应用。物理已删除对象无需存在，但记录的桶标识也统一切换。无 schema 变更，无新增 Prisma 迁移。

成功后同时把 API / Worker 切换至 `COS_MODE=oss` 再启动。OSS 启动检查发现非目标桶记录或遗留上传租约会拒绝启动。验收旧文件、音视频和短链权限/过期；新增普通上传/视频分片、封面、预览、导出及清理链。未验证通过不算迁移完成。

切换验收前需要恢复时，保持全部写入者停止：

```powershell
node scripts/oss-local-migration.cjs rollback D:/private-migration/oss-plan.json --offline
# 恢复 API / Worker 为 COS_MODE=local，再启动。
```

rollback 校验本地原件与数据库未发生变化，再恢复原 bucket/ETag 并审计；无需云端可用，不删除云/本地对象或备份。若 OSS 启动后已产生新上传或状态变化，旧清单可能拒绝回退，应停写后规划反向迁移/一致备份恢复，禁止强制套旧快照。删除本地原件须业务签收、确认保留期并另行授权。

## 访问故障排查

后端 RAM 用户需对象读取权限及指定角色 AssumeRole 权限，角色需匹配的信任策略。上传角色权限不能替代服务端用户的 Head/GetObject 权限。签名预览沿用对象 MIME，不添加 OSS 不支持的 response-content-type 覆盖。

在 backend 执行 `node --env-file=.env scripts/oss-access-diagnose.cjs <fileId>`，检查桶 ACL、STS、对象 HEAD、元数据和签名 GET。脚本会申请受限短期诊断凭证，按脚本约束不上传业务文件；不得输出凭证、签名 URL、objectKey 或对象正文。配置来自当前进程环境，需与 API/Worker 实际配置对照。

access 成功后仍需检查微信请求/下载合法域名、TLS、客户端加载结果与缓存。409 可能是预览类别不支持；503 需结合受控错误码定位；不凭状态码直接认定签名或权限故障。

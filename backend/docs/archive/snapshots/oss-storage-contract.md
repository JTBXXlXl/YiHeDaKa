# OSS-BE-01 / OSS-FE-01 私有存储与离线迁移


已确认修复（OSS-BE-02，2026-11-23）：OSS `0017-00000902` 禁止 GET 的 `response-content-type` 参数。预览和下载签名已移除该覆盖，沿用对象已验证的 MIME，保留 inline/attachment 和短 TTL；详细复现、验证及 Ubuntu 更新步骤见 [oss-content-type-fix-20261123.md](../records/oss-content-type-fix-20261123.md)。用户真实云确认无覆盖参数时下载成功，代码修复后仍待服务器部署验收。

后续决定（2026-11-23）：用户明确不保留旧文件访问，授权清空服务器 easyhe 全部业务数据。可选的空库启用路径见 [reset-easyhe-business-data-contract.md](../retired/reset-easyhe-business-data-contract.md)；此授权不是服务器已执行的证明，原迁移工具保留备用。

上传会话 503 补充：`AliyunOSSFullAccess` / `AliyunOSSReadOnlyAccess` 不替代 RAM 用户的 `sts:AssumeRole` 授权。用户还需对指定角色有扮演权限，并满足角色信任策略。诊断脚本已独立检查 GetBucketAcl、AssumeRole、数据库记录、HeadObject 和对象前缀；AssumeRole 会生成一次仅允许随机诊断 key 上传的短期凭证，但不输出凭证、不上传文件、不写数据库。即使文件不存在，也仍检查 STS。HeadObject 仅输出 sizeMatches/mimeMatches/etagMatches 布尔值，不泄露真实值。文件 access 的 409 还可能来自预览类别不支持，不得仅凭状态码认定权限或对象缺失。

图片不显示排查补充：文件 access 返回 200 仅证明对象检查/签发流程通过，不证明微信下载已成功。诊断新增 `SignedGetRange`，用与 API 相同参数签发 60 秒 URL，并在服务器对公网 URL 执行有超时、禁止重定向的 Range GET，检查 HTTP 状态及 MIME 后取消响应体；不输出 URL/正文。若这一阶段 PASS 而微信仍不显示，下一步查微信下载请求、合法域名及缓存；若 HeadObject 404 或元数据不符，先处理对应文件记录/对象。页面现有预览失败处理会显示占位图，普通图片读取没有弹窗不等同于成功。上传成功须结合创建会话、直传及 complete 的同一链路证据。待审核 backlog 不表示上传失败，仍按原审核规则限制他人访问。

用户实际结果为第一张 Head/Get 前缀 PASS、签名 Range GET 400，另一张 NoSuchKey 404。诊断进一步增加普通签名 GET、移除响应覆盖参数的 GET、V4 签名 GET 对照；错误响应最多读取 8192 字节，仅提取白名单 Code/ArgumentName 及固定格式 EC，绝不输出 XML Message、Key、Signature、AccessKey。由具体云错误码和对照结果决定后续修复，不把未知 400 直接认定成权限、签名版本或 MIME 错误。

排查 `/files/:id/access` 返回 503：本实现后端使用 `OSS_ACCESS_KEY_ID` 所属 RAM 用户直接 Head/GetObject，不使用上传角色的临时权限。仅给角色授权不会让该 RAM 用户获得 OSS 读取权限。用户需当前桶 GetBucketAcl、对象 GetObject/PutObject/DeleteObject，以及指定角色 AssumeRole 权限；角色权限仍按上传单对象策略收紧。新增 `oss_operation_failed` 日志只记录操作名、受控错误码和状态码，不输出 SDK 原始错误。可在服务器运行 `node --env-file=.env scripts/oss-access-diagnose.cjs <fileId>`，只读检查配置模式、数据库记录、桶 ACL、对象 HEAD/前缀；输出不含密钥、objectKey、签名 URL 或对象字节。它使用当前 shell/.env，不保证与尚未重启的 API 进程环境一致。

日期：2026-11-23。状态：Review（有条件），非 Accepted。用户指定 OSS、要求迁移历史本地文件，并授权同步修改小程序上传适配。此次云存储选型覆盖旧卡的 COS 选型；已有 local/COS 兼容路径保留。真实云联调、微信真机与历史数据迁移尚未执行。

## 配置与权限

保留 `COS_MODE` 开关名称以兼容旧部署，仅在完成历史迁移后设为 `oss`。API / Worker 必须使用一致配置；长期密钥由用户注入环境，不进入代码、日志或小程序。

```dotenv
COS_MODE=oss
OSS_BUCKET=yh-yhdk-wechatpm
OSS_REGION=oss-cn-hangzhou
OSS_STS_ROLE_ARN=acs:ram::1629178417931081:role/yhdk
OSS_ACCESS_KEY_ID=
OSS_ACCESS_KEY_SECRET=
```

公网 Endpoint：`oss-cn-hangzhou.aliyuncs.com`；对象域名：`yh-yhdk-wechatpm.oss-cn-hangzhou.aliyuncs.com`。强制 HTTPS，不接受客户端指定 Endpoint。角色 ARN 必须包含 `role/`，不能使用 RAM 登录名或 `user/` ARN。

RAM 角色信任策略应允许指定 RAM 用户扮演；RAM 用户需该角色 ARN 的 `sts:AssumeRole` 权限，不必授权所有角色。角色基础权限对 `acs:oss:*:*:yh-yhdk-wechatpm/uploads/*` 允许 `oss:PutObject`、`oss:AbortMultipartUpload`；服务端签发时再收紧到单个 objectKey。客户端不能读取、列举、修改 ACL 或写 `sealed/`。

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

## 验证限制与依据

2026-11-23 上传故障增量（OSS-FE-02，Review 有条件）：用户反馈联通手机体验版也出现上传网络异常。检查发现小程序 `utils/oss-put.ts` 将 V1 签名日期字段留空，与本仓锁定 `ali-oss` 的 `buildCanonicalString` 不一致。现改为填入 `x-oss-date` 的相同值，影响普通 PUT 和视频分片请求。修前现有签名测试失败（4/5），修后 OSS/上传相关测试 11/11 通过，typecheck 与 test:compile 通过，并用官方 SDK 本地比较确认日期字段。真实手机/OSS 上传尚未复验；签名问题通常应产生 HTTP 错误，不能据此宣称已解释或修复 `ERR_CONNECTION_RESET`。需重新编译上传小程序体验版，重新选择文件获取新会话；本次无需更改服务器配置。仍失败时需真机原始 `errMsg`，区分域名校验、TLS/连接与云端 HTTP 错误。未新增依赖、未变更对象授权范围或数据库。

本机证据见 [oss-be-01-local-acceptance-20261123.md](../records/oss-be-01-local-acceptance-20261123.md)。Mock 只能证明策略参数和处理逻辑；上线前必须在真实云验证：AssumeRole/当前 key 上传成功，其他 key、封存 key、公开 ACL、到期凭证写入拒绝；短链过期、视频分片和迁移对象内容一致。没有宣称生产已发布。

依据：[官方 STS 直传](https://www.alibabacloud.com/help/en/oss/user-guide/uploading-objects-to-oss-directly-from-clients/)、[STS 有效期](https://www.alibabacloud.com/help/en/ram/user-guide/assume-a-ram-role)、[OSS 策略条件与时间](https://www.alibabacloud.com/help/en/oss/user-guide/authorization-syntax-and-elements)。

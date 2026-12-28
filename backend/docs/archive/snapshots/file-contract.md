# 文件状态、绑定与短期访问契约

## 状态与引用

UPLOADED 为服务端已确认但未绑定，BOUND 为资料/打卡版本等受控事务已绑定，BLOCKED 为合规阻断，DELETED 为已处置对象并保留删除元数据。auditStatus 与存储状态分别管理。deletedAt 非空文件不能普通读取或绑定，不能仅因拥有者身份放行。

上传确认与 files 元数据、审计及事件同事务；打卡创建/编辑当前已写 submission_files 和 BOUND，不是未来功能。一个文件可以出现在同一记录的多个版本，不能跨记录借用。资料/头像绑定按各自事务检查引用和状态。

## 访问接口

GET /api/v1/files/:id 返回经权限投影的元数据，既覆盖本人未绑定文件，也按当前绑定/资料/记录授权处理；不是“仅未绑定文件可用”。

POST /api/v1/files/:id/access 传 PREVIEW 或 DOWNLOAD，重新做对象级鉴权与 HEAD/大小/MIME/ETag 校验，返回 url/expiresAt/mode，通常最长 60 秒。PREVIEW 支持 IMAGE、AUDIO、VIDEO 及 PDF；Office/ZIP 等走 DOWNLOAD。视频封面还有独立受控读取路径。不能再将预览范围写成仅图片/PDF。

BOUND 附件沿文件→版本→记录→活动/圈成员反查。ACTIVE 圈成员可读取圈内有效、未屏蔽记录的已放行附件，圈子共享不再受 allowViewOthers 限制；个人活动仍按发起人/本人/有效成员和互看规则。退出/禁用、记录删除、合规屏蔽、文件拒绝/删除等会限制访问。圈书架成员身份不再提供专用文件授权。

元数据和列表不返回 objectKey、云凭证或永久签名 URL。短链不得写普通日志，过期后须重新鉴权申请。

## 微信媒体与文件名展示

live 的 IMAGE/AUDIO 需要 auditStatus=PASSED 及匹配当前 objectKey/etag 的微信 PASSED 结果；DOCUMENT/ARCHIVE/VIDEO 跳过微信媒体审核，只要满足相应文件审核及访问条件，不要求虚构的微信审核记录。作者待审展示、普通公开读取、平台审阅访问是不同路径。

有授权的审阅者可通过 staff review-access 获取待审文件，并记录审计。live 模式人工 review 操作返回 403“当前仅支持微信自动审核”，不能以人工通过替代当前对象微信审核；非 live 的遗留人工服务按角色和原因规则处理。

原文件名向非上传者展示时按 filenameWechatPassedAt 与模式保护，未取得文字审核证据时使用类别固定名称；不因改名放行文件。文件名审核与媒体审核独立。

## 本地与云对象

local 对象/元数据位于受控持久化 storage 目录，不公开静态挂载；短链 grant 保存在当前进程内，重启后需重新申请。cos/oss 为私有对象短链，切换存储前须按对象元数据和迁移工具复核，不能只改配置。

上传/绑定复核大小、MIME、ETag、签名与业务用途；live 图片/音频不超过 10 MiB，音频时长由服务端探测并受活动规则限制。并发上传租约、分片幂等与删除补偿见上传/清理领域文档。

## 头像与回收

头像设置按用户→会话→文件加锁，同事务写头像引用和 BOUND，拒绝删除中/已拒绝/不属于本人等文件。自动回收排除当前头像和兼容旧签名 URL 引用。替换/清空头像不直接释放旧 BOUND，统一旧头像引用释放尚未完善；不要写成所有旧头像都会自动回收。

历史版本和仍被引用的 BOUND 文件保留，合规删除/账号注销通过专门任务处置。已丢失对象和已进入删除流程的历史头像不自动修复。

实现：[FileService](../../../src/modules/file/file.service.ts)、[StorageGateway](../../../src/modules/file/storage.gateway.ts)、[媒体策略](../../../src/modules/file/wechat-media-support.policy.ts)、[审核服务](../../../src/modules/file/file-review.service.ts)。迁移/回滚遵循既有依赖，不重写历史迁移。

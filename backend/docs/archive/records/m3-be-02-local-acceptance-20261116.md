# M3-BE-02 本地验收记录（2026-11-16）


当时状态（2026-11-16）：待联调。用户已确认 M2-QA-01 签收；M3-BE-01 真实 COS 联调仍缺凭证。M3-BE-02 的 BOUND 文件反向鉴权需打卡版本表，本卡先交付可独立验证的上传文件能力与绑定前检查。

- 新增 `20261116130000_m3_be_02_file_metadata`：文件元数据、状态和审核状态、会话及 objectKey 唯一约束，并回填已完成会话。本地 PostgreSQL 应用后 14 张迁移均为最新。
- 上传完成时同事务写文件、审计和原有 `Upload.SessionCompleted.v1`；重复完成不重复写。取消已上传且未绑定的会话时，同事务将文件置为 BLOCKED。
- 新增本人未绑定文件元数据和 60 秒预览/下载地址 API。预览仅图片和 PDF；签发前检查活动成员资格、文件状态、会话状态及 COS HEAD 的大小、MIME、ETag。无权限统一 404。真实 COS 使用 HTTPS 单对象 GET 签名；本地替身使用内存短期随机令牌。
- `FileService.assertBindable` 在调用方事务内锁定文件行并复核 owner、活动、批次、状态、数量、总大小及存储对象头。M4-BE-01 创建版本后需在同一事务内建立真实绑定外键、改状态、写审计和 Outbox；当前不允许手工创建 BOUND 文件。
- 测试：`npm test -- --forceExit` 27 组、95 例通过；`npm run build`、`npm run lint`、`npm run format:check` 通过；`npx prisma validate` 通过；`npm run db:migrate:deploy` 与 `npx prisma migrate status` 通过。上传 E2E 覆盖重复确认、越权元数据、短期本地预览、绑定前校验、取消阻断；COS 契约覆盖 60 秒 HTTPS GET 签名。
- 复核：隔离空库 `easyhe_m3be02_verify_20261116` 部署全部 14 张迁移成功；本卡 down 脚本执行后 `files` 不存在；删除隔离库的本卡迁移登记后重新部署并检查状态成功；验证库随后删除。新增本地随机令牌 60 秒过期及文件 ID 篡改测试，修改范围 2 组 9 例通过。再次执行 `npm run build`、`npm run lint`、`npm run format:check` 均通过。
- 未执行：真实 COS 私有桶 HEAD/签名 URL 与过期验证、真机预览下载、BOUND 文件反向鉴权。当前环境与 `.env` 均无 `COS_BUCKET`、`COS_REGION`、`COS_SECRET_ID`、`COS_SECRET_KEY`。故不能宣称本卡已完成。

本地存储调整：用户明确允许暂不接腾讯云 COS，当前本地运行的对象改为写入后端项目根目录 `storage/`，并通过 `LOCAL_STORAGE_ROOT` 配置项目内相对目录。存储对象和 MIME/大小/校验和元数据落盘，进程重启后可重新确认和申请访问；短期访问令牌仍随进程失效。服务端限定 objectKey，目录不作为静态资源公开，已加入 `.gitignore`。切换 COS 前必须迁移本地文件，单独切换环境变量不能读取旧对象。

调整后验证：`npm run build`、`npm run lint`、`npm run format:check` 均通过；`npm test -- --forceExit` 27 组、97 例通过，包含持久化重建实例读取、60 秒失效、路径配置越界拒绝、上传确认与预览。测试专用目录清理完成。真实 COS 联调按用户决定延期，不计作本地交付阻塞；BOUND 文件的版本外键及反向鉴权仍待 M4-BE-01。

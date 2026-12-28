# M3-BE-04 本地验收记录（2026-11-16）


当时状态（2026-11-16）：待联调。依赖 M3-BE-01 已实现；M3-PM-01 的 MP4/MOV、100 MiB、300 秒、每批一个视频口径已按服务端约束落地。此前用户批准本地运行，真实 COS 私有桶延后配置。

交付：5 MiB 本地视频分片与流式组装；COS 单对象分片 STS 适配；服务端 ftyp/movie header 与时长复核；私有视频预览；持久封面任务、租约、退避、死信和短期封面访问；转码状态扩展位。默认封面是生成的 PNG，尚无真实视频帧提取。`ffmpeg-static` 安装两次均因本机 npm 代理 `127.0.0.1:13999` 拒绝连接而失败；未增加该依赖。

验证：`npm run format:check`、`npm run lint`、`npm run build` 均通过；`npm test -- --forceExit` 为 30 套件/108 用例通过，包含真实 PostgreSQL 与 Redis 的上传 API、对象级越权、分片、时长、封面任务和存储契约。隔离空库部署 17 个迁移成功；M3-BE-04 两个 down 脚本倒序执行及重新部署成功，隔离库已删除。`prisma validate` 和主库迁移部署已通过。

未执行：真实 COS 私有桶的分片直传、HEAD/Range、封面写入及删除联调；真机视频播放；100 MiB 压测和云故障演练。COS 未完成 multipart uploadId 的生命周期清理需在桶配置时启用。视频帧提取需可用 FFmpeg 或等价处理器，并扩充成功/失败契约与性能测试。当前本地分片 API 逐片接收最多 5 MiB，生产 COS 模式 API 不接收整段视频。

前端：可按 `docs/video-contract.md` 的 `grant.multipart`、片数、完成确认、`videoDurationMs`、`coverStatus`、封面访问接口联调本地替身；真实云路径待凭证和私有桶。既有上传会话与 Outbox v1 事件不变，新增字段可选，新增视频事件独立版本。

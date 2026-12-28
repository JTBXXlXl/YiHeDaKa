# 上线审查第二批修复记录


范围：C-01～C-08；用户确认人工审核。状态为本机技术验证，非生产发布、非 Accepted。

## 最终行为

- C-01：文件默认 PENDING；平台审核人员可查看队列、申请审核链接、通过或拒绝。结果与审计、Outbox 同事务提交，同结论重试不重复记账；禁止审核本人上传内容。拒绝后须重新上传，不能直接重审通过。
历史实现说明：- 普通入口统一：他人的 PENDING / REJECTED 文件不得取得新链接，包括头像、书本内容、管理员录音入口。作者可查看自己的待审文件。唯一审阅例外为角色 PLATFORM_MODERATOR / PLATFORM_SUPER 的专用接口，记录 FILE_REVIEW_ACCESS。

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。

- Worker 每分钟输出 file_review_backlog（pending、oldestAgeSeconds）；等待超过 30 分钟输出 warn，查询失败输出 file_review_monitor_failed。告警渠道、值班负责人仍需部署方接入。
- C-02：不再信任文件名 durationTime。尚无可信完整 WebM 解码器，因此拒绝 WebM 上传；支持实际容器解析的 M4A/MP3/AAC。Windows 微信模拟器若生成 WebM，需转换为支持格式，不能再伪造时长。
- C-03：本地 HTTP 上传先查会话归属、有效期、类型，再流式写临时文件；按声明大小限制，超限/中断清临时文件。Postgres 共享锁限制每用户 2 路、全局 8 路、同会话 1 路，接收超时 45 秒，事务覆盖接收过程；complete 仍复核元数据和签名。
- C-04：设置头像拒绝 REJECTED；公开头像签名只允许 PASSED。无法关联 fileId 的旧头像 URL 返回空值，避免绕过审核。
- C-05：上传先按 ETag 条件复制到 `sealed/<随机ID>/uploads/...`，只验证、绑定独立副本；客户端临时凭证不能写 sealed key。COS 使用私有 ACL；本地复制核对 SHA-256。旧文件审核通过时同样封存。失败/并发输掉的副本，仅在数据库明确无引用时删除；状态不明保留待对账。
- C-06：HTTP 限流采用共享 Redis Lua 原子计数，IP 与稳定会话双维度。登录 IP 10/分钟；刷新 IP 60/分钟且会话 30/分钟；手机号 IP 30/分钟且会话 10/分钟。Redis 不可用返回 503，不退回无保护；健康检查不走限流。Compose 默认仅向 127.0.0.1 发布 API；Nginx 覆盖来源转发头，日志不记录查询串。
- C-07：Office 错误不再把可执行路径、stderr 或系统诊断返回客户端，PDF 日志不记录 stack / 文档内容。
- C-08：PDF 在独立子进程执行，60 秒可终止，JS 堆 192 MiB；单页边长上限 8192、800 万像素，总计 4000 万像素、40 页、32 MiB PNG。每 API 进程同时一个未缓存转换，源文件上限 50 MiB。Office 仍为独立子进程、90 秒超时。原生内存及全部实例总量还需容器 CPU/内存限制。

## 人工审核接口

前缀 `/api/v1/staff/files`，使用审核人员微信 Bearer 会话：

1. `GET /pending?page=1&pageSize=20`：按上传时间排序，上限 100。
2. `POST /:id/review-access`：记录审计后获取 60 秒链接；Office/压缩包应在隔离审阅环境打开。
3. `POST /:id/review`：`{"decision":"PASSED","reason":"已检查内容合规"}`，或 decision 为 REJECTED；理由 5～500 字。
4. 核对 FILE_REVIEWED 审计（actorId / requestId / decision / reason）及 File.Reviewed Outbox。

超级管理员通过既有 `POST /api/v1/staff/platform-roles/grant` 给审核账号授予 PLATFORM_MODERATOR。本轮没有给真实账号授予权限。接口接入现有 Swagger，未新增小程序审核操作页。

拒绝会立即停止新链接签发；已经签发的短链最长仍可使用 60 秒，不能宣称即时撤销。

## 验证入口和已发现的阻塞

- `npm run verify:prelaunch:security`：在本机 Docker easyhe-postgres-1 创建随机命名空库，部署迁移并运行审核、上传、IDOR 测试，结束后删除本次新建库；不连接原应用库。
- `npm run verify:prelaunch:security:schema`：明确的 schema-only 模式，用 Prisma schema 建独立空库，仅证明行为，不能证明历史迁移正确。Redis 测试使用 127.0.0.1:56380、DB14、随机前缀和短 TTL，不执行 FLUSH。
- 标准迁移重放失败：20261118110000_m14_completion_facts 引用尚不存在的 plan_rule_versions（42P01 / P3018）。未改写历史迁移，须解决后重跑标准入口。
- 标准 `npm run build` 的 prisma generate 因 Windows query_engine DLL 被占用而 EPERM；直接生产 TypeScript 编译可验证源码，但不能将标准 build 标为通过。未终止用户进程。
- 全仓 lint 有未触及文件报错；本轮修改文件单独执行 ESLint，不能称全仓全绿。
- 相关非数据库测试：prelaunch-security、book-preview-security、storage.gateway、audio-metadata、audio-access-audit、upload-txt.policy、phone-crypto、redaction、auth-logging。

最终本机结果：以上 9 个非数据库套件 37/37 通过；独立空库 schema-only 模式中，人工审核/跨用户封面访问、共享 Redis 限流与故障拒绝、原上传 HTTP、两组 IDOR 矩阵合计 4 个套件 18/18 通过。生产 TypeScript 编译通过，本次修改文件 ESLint 通过。测试库均由运行器删除；没有修改原应用数据库。标准迁移入口及标准 build 仍按上述原因未通过，不能用 55 项测试通过替代这些发布门禁。

## 发布与回滚待办

- [ ] 确认上传者与审核者为不同账号，审核人员真实具备职责及值班安排。
- [ ] 接入审核积压日志告警；未绑定文件仍沿用原 24 小时清理规则，审核不能长期搁置。
- [ ] 真实 COS 验证服务端读取、条件复制、sealed 读取权限；客户端凭证写 sealed 必须失败。本轮没有调用真实 COS。
- [ ] 备份 sealed 前缀；临时原对象、失败提交留下的孤儿须按数据库引用对账后清理。不要给整个 uploads 前缀直接配置删除策略，旧版合法文件可能仍在该前缀。
- [ ] 真实微信录音测试 M4A/AAC，确认 Windows 模拟器的 WebM 拒绝提示。
- [ ] 核对实际 API_PUBLISH / Nginx 配置，确认 3000 无公网直连，日志无 query/token。
- [ ] 解除 DLL 占用后重跑标准 build；解决迁移顺序并空库演练；处理全仓 lint 门禁。
- [ ] 保存镜像、数据库及对象备份后灰度。本轮未新增数据库表，未改写历史迁移。
- [ ] 回滚先停止新上传/审核，保留 sealed 对象及数据库引用；回退到支持 sealed 的镜像。直接回旧镜像会造成部分本地文件和管理员录音路径不兼容，须保留本补丁的读取兼容层，不能盲回滚。

本记录不代替生产授权、COS 真连、迁移演练或人工签收。

# M3-BE-01 本地验收记录（2026-11-16）


当时状态（2026-11-16）：待联调。用户于 2026-11-16 确认 M2-QA-01 已签收；M3-PM-01 的产品规则按临时 PM 授权整理于 `m3-pm-01-file-decisions.md`。真实腾讯云 COS 凭证和私有桶仍未提供，故本卡只证明本地替身和 COS 适配器契约，不能声称真实云上传通过。

- 实现：单对象临时 STS 授权、私有桶 ACL 检查、服务端 objectKey、上传会话幂等与批次上限、对象 HEAD/前缀复核、取消与审计/Outbox 同事务。本地替身仅开发使用。
- 兼容：新增 `/api/v1/uploads/*` 和 `Upload.SessionCreated/Completed/Canceled.v1`，不变更已存在的小程序 API。前端按 `grant.mode` 选择 COS 直传或本地 PUT；完成前不得将附件视为可提交。M3-BE-02 仍需绑定复核、反向鉴权和短期预览。
- 迁移：`20261116120000_m3_be_01_upload_sessions` 已在本地库应用。隔离空库部署 13 张迁移、执行本卡回滚、删除隔离库迁移登记后重部署均通过；隔离库随后删除。
- 测试：`npm run lint`、`npm run format:check`、`npm run build`、`npm test -- --forceExit`（27 组、94 例通过）；上传 API 测试覆盖越权、文件名越界、MIME/内容头、幂等、并发数量、确认与取消、STS 失败同键恢复。COS 契约覆盖私有桶、单 key 策略、公开桶拒绝、HEAD 不存在/限流及 STS 超时。本地 API 健康检查 200，OpenAPI 请求体及幂等头存在。后续加上 8 秒云请求限时，`npx tsc -p tsconfig.build.json` 与 COS 契约测试再次通过。
- 未执行：真实云临时凭证与小程序直传、真机上传、云对象覆盖竞态、压力测试。云环境需验证 Bucket ACL/CORS、子账号最小权限、签名时钟和 COS HEAD/Range 行为。COS SDK 安装后 `npm audit --omit=dev --audit-level=high` 报 Prisma 配置链 `deepmerge-ts` 高危告警，尚未升级破坏性 Prisma 主版本；上线前应完成依赖处置评估。

2026-11-16 门禁签收后复核：`npm run db:migrate:status` 显示 13 张迁移已应用；`npm run format:check` 通过；`npm test -- --forceExit` 为 27 组、94 例通过；`npx eslint "{apps,src,test}/**/*.ts"` 与 `npx tsc -p tsconfig.build.json` 通过。`npm run lint` 和 `npm run build` 的前置 `prisma generate` 均因 Windows 查询引擎 DLL 重命名被占用（EPERM）失败，串行重试仍失败；上述直接命令仅验证了 lint 与 TypeScript 阶段。环境变量和 `.env` 均未配置 `COS_BUCKET`、`COS_REGION`、`COS_SECRET_ID`、`COS_SECRET_KEY`，真实云联调保持阻塞。

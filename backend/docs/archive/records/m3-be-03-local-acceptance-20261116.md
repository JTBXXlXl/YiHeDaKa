# M3-BE-03 本地验收记录（2026-11-16）


当时状态（2026-11-16）：本地已完成，真实 COS 联调延期。用户明确授权当前使用项目根目录的私有本地存储；真实云删除仍需之后验证。

- 自动清理：Worker 每 60 秒扫描；过期 PENDING、到期 CANCELED、上传满 24 小时仍未绑定的 UPLOADED 可入队。文件先置 DELETING；BOUND 自动扫描始终跳过。删除对象后保留文件元数据、删除时间、审计和 Outbox。
- 合规处置：`POST /api/admin/v1/files/:id/compliance-delete` 仅后台 SUPER_ADMIN，原因只写审计；可处置 BOUND 文件。重复请求返回原任务。短期 COS URL 已签发后需等待最多 60 秒自然过期。
- 恢复：持久任务、120 秒租约、1/2/4/8 分钟退避、5 次后 DEAD_LETTER；`npm run file:cleanup:replay -- <job-uuid>` 人工重放。进程在外部删除后中断时，重试把对象不存在视作成功。
- 数据库：`20261116140000_m3_be_03_file_cleanup` 独立迁移，15 张迁移在本地库已应用。隔离空库 `easyhe_m3be03_verify_20261116` 部署全部迁移、执行本卡 down、删除本卡迁移登记后重部署均通过；隔离库已删除。
- 测试：`npm test -- --forceExit` 29 组、103 例通过；本卡集成覆盖 PENDING/UPLOADED/BOUND、失败重试、死信、人工重放、过期 RUNNING 租约恢复和并发领取；后台 API 覆盖未登录、参数错误、不存在及重复请求；COS 适配器覆盖 DeleteObject 成功、404、503。`npm run build`、`npm run lint`、`npm run format:check`、`npm run db:migrate:status` 均通过。
- 未执行：真实 COS 删除、云侧短链强制失效、真机文件处置、生产级文件量压力测试。旧版本附件的实际绑定表属于 M4-BE-01；本卡以 BOUND 状态保护旧版本，不自行推断记录归属。

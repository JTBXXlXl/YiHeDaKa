# M7-BE-02 反馈工单后端（2026-11-19）


依据：`docx/EasyHe-任务卡.md` M7-BE-02；`m7-pm-02-feedback-platform-roles-decisions-20261119.md` R2–R5；契约 `feedback-contract.md`。

当时状态（2026-11-19）：**Integrated（本机有条件）**。联调证据见 `m7-be-02-integration-20261119.md`。`M6-QA-01` / `M7-QA-01` 未签收；客服/平台角色 API 归 M7-BE-03。

## 实现

- 迁移 `20261119090000_m7_be_02_feedback_tickets`：`feedback_tickets` / `feedback_messages` / `feedback_attachments`；回滚 `prisma/rollbacks/20261119090000_m7_be_02_feedback_tickets.down.sql`。
历史实现说明：- 用户 API：`POST/GET /api/v1/feedback/tickets`、`GET /:id`、`POST /:id/messages`、`POST /:id/cancel`、`POST /:id/reopen`。创建幂等；非本人 404。

现行对应行为：反馈工单 API 未挂载、工单页未注册；当前求助为本地帮助与小程序客服，平台举报/帮助管理保留。

- 附件：个人 `IMAGE` 上传绑定为 `FEEDBACK_ATTACHMENT`；文件 access SQL 增加工单主人路径；不可经打卡 `assertBindable`（无 `activityId`）。
- 联系电话加密 + 脱敏；`clientContext` 白名单过滤。

## 验证

| 检查 | 结论 | 摘要 |
| --- | --- | --- |
| `npm run db:migrate:status` | PASS | schema up to date（含 `20261119090000_m7_be_02_feedback_tickets`） |
| `npx tsc -p tsconfig.build.json --noEmit` | PASS | |
| `npx prisma generate` | BLOCKED/软 | Windows `EPERM` 替换 query engine DLL（客户端已含 Feedback* 模型） |
| `npx jest test/feedback.integration.spec.ts --runInBand` | PASS | 3/3：创建/脱敏/404、附件绑定、取消/WAITING_USER/重开 |
| eslint（触达文件） | PASS | feedback 模块 + file ACL + 集成测试 |

## 未做 / 下游

- Staff 队列已由 **M7-BE-03** 落地（见 `m7-be-03-staff-platform-20261119.md`）。
- FE 意见反馈页与真机：M7-FE-02 / M7-QA-01。

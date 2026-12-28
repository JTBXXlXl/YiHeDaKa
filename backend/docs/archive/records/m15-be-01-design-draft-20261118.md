# M15-BE-01 任务提醒后端设计（对齐 M15-PM-01，2026-11-18）


当时状态（2026-11-18）：**Self Test：本机/stub 实现完成，待真实微信模板与 QA 联调**。实现与限制见 [m15-be-01-readiness-20261118.md](m15-be-01-readiness-20261118.md)。产品规则见 [m15-pm-01-reminder-decisions-20261118.md](m15-pm-01-reminder-decisions-20261118.md)。
前置 M14-QA-01 / M6 全量仍未签收；真实微信模板与公网发送可延期，须用可替换网关 + 集成测试覆盖去重、完成跳过、退圈取消。

## 已冻结产品输入（摘要）

| 编号 | 冻结结论 |
| --- | --- |
| R1 | `systemPushEnabled` / `incompleteReminderEnabled` 独立，默认 false；首期必做未打卡提醒；系统推送最小事件 `TASK_WINDOW_OPEN`（有 dailyStartTime 时） |
| R2 | 候选人：群=ACTIVE 圈成员，个人=ACTIVE 活动成员；未完成=M14 `required && !completed` |
| R3 | 有 `dailyEndTime` → 结束前 30 分钟；否则任务时区 20:00；每用户每任务每业务日每 purpose 最多一次；过窗不补发 |
| R4 | 用户点击订阅；次数预占；静默 22:00–08:00（用户提醒时区，默认上海）不顺延 |
| R5 | 发送前复核开关/成员/完成/窗口/授权 |
| R6 | 模板仅任务名+日+跳转 |
| R7 | 唯一键去重；与 M6 `PERSONAL_REMINDER` 冲突时优先 M6 |
| 历史条件：开关生效 | **立即生效**（与完成规则「次日生效」不同）；现行：圈内新活动必须关联计划；任务全部可选，requiredInPlan 固定 false，解绑与圈完成规则写入返回 404；历史查询/合法迁入保留。 |

## 后端设计

1. **规则**：活动规则/版本上增加双开关；开关变更立即生效并审计。  
2. **授权**：落地与 M6 readiness 对齐的用户×模板授权及 `availableCount`；提供 `POST /notifications/wechat-subscriptions`；可选用户 `incompleteReminderOptOut`。  
3. **意图表**：唯一键 `(channel, purpose, activityId, userId, businessDate)`；状态 PENDING/SENDING/SENT/SKIPPED/FAILED/DEAD_LETTER。  
4. **扫描 Worker**：按任务时区计算触发点；读 M14 任务日事实；分页候选人；写意图时预占授权。  
5. **发送前复核**：R5 全项；失败分类重试；过窗放弃；超时未知不二次发送。  
6. **网关**：`WechatSubscribeGateway` 接口；env 无凭证时 Stub；真机换真实实现。  
7. **观测**：按 skipReason 计数；日志禁止 openid/token/正文。

### 数据与事务边界

- `activity_reminder_settings`：`activity_id` 主键、两个开关、更新时间与操作者；规则编辑写审计。开关读取此表当前值，关闭立即生效；不借用次日生效的打卡规则版本。
- `wechat_subscription_grants`：`(user_id, template_id)` 唯一，保存最近授权结果、可用次数和预占次数；`availableCount >= reservedCount >= 0`。每次客户端授权结果有独立流水及请求幂等键，避免网络重试重复 `+1`。拒绝或禁用不抹掉历史流水。
- `notification_intents`：UUID、`channel/purpose/activity_id/user_id/business_date` 唯一、状态、触发/过期时间、尝试次数、下一次尝试时间、稳定错误码、创建/更新时间。只存模板标识与必要的任务名快照，不存 access token、openid 或签名 URL。
- 创建意图时事务锁定授权行，先扣可用余额并记预占，再插入唯一意图；若唯一冲突则回滚预占。明确未到达微信的失败或发送前取消时释放预占；发送成功时将预占转为已消耗。超时结果未知进入人工核查状态，不自动释放或重发。
- `notification_attempts` 记录每次网关调用的开始/结束、稳定结果码和耗时；意图由数据库行锁或租约抢占。重入队只恢复非终态意图，不能重新生成一个去重身份。

### 扫描与发送状态机

`PENDING → SENDING → SENT`；发送前不符合条件则 `PENDING → SKIPPED`；可重试失败为 `SENDING → PENDING`（带 `nextAttemptAt`）；不可重试错误为 `SENDING → FAILED`；重试耗尽为 `SENDING → DEAD_LETTER`。平台结果未知单独 `UNKNOWN`，禁止自动重发。过期清理由扫描器转为 `SKIPPED`，保留原因码。

扫描以任务时区计算触发点和业务日，分页读取已发布 CHECKIN 任务及 ACTIVE 成员。扫描与发送前均检查 M14 事实；缺失事实行时调用既有事实计算/校准边界，而不是直接把缺行解释为未完成。发送前再次锁定意图、重验开关、成员、用户状态、窗口、静默期、授权和事实；群组 ACTIVE 成员即使没有活动成员行仍为候选。

M6 个人提醒的同日冲突须通过数据库级共同排他键或同一事务锁保护；仅在插入前查询不能防并发双发。M6 尚未实现时，先为共同排他键留出结构与用例，不能宣称跨模块去重已经完成。网关支持真实实现与测试替身；无真实模板配置时标记 `SKIPPED_TEMPLATE_UNAVAILABLE` 并告警，测试替身不得在生产环境自动选用。

## 建议 API（与 M6 草案合流）

- `PATCH/POST` 任务提醒开关（创建者）：`systemPushEnabled`、`incompleteReminderEnabled`  
- `POST /api/v1/notifications/wechat-subscriptions`：上报模板授权  
- `GET /api/v1/me/reminders`：本人授权余量与 opt-out  
- `PUT /api/v1/me/reminder-preferences`：opt-out  
- 管理只读：任务维度发送计数（可选，非首期阻塞）

## 开发顺序

1. 迁移：开关字段、授权表、意图表、唯一约束  
2. 授权与开关 API + 单测  
3. 纯函数：触发点计算、候选人、完成判定（夹具 M14 事实）  
4. Worker + Stub 网关 + 去重/退圈/完成取消用例  
5. 真机模板联调（凭证就绪后）

编码时先固定迁移与 API 契约，再以 PostgreSQL 并发用例验证授权预占、唯一键和租约恢复。Worker 集成测试需用可控时钟及替身网关覆盖时区边界、扫描后完成、退圈、关闭开关、静默期、网络超时未知、死信与重启重入队。最后执行 `prisma validate`、迁移演练、类型检查、lint 和相关/全量测试；真机发送留给 M15-QA-01。

## 验收样例

见 M15-PM-01 UAT §三；自动化至少覆盖：双发抑制、完成后取消、退圈取消、静默跳过、M6 去重优先、无授权跳过。

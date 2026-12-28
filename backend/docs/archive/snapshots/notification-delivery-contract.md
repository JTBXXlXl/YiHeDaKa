# 通知投递与本人测试发送契约（P0-07）


状态：本机 Review（有条件），真实微信投递、真机和 QA 验收待完成。此增量优先于历史文档中“测试发送同键即 SENT”的描述。

## 网关结果

- live：只有 HTTP 成功、合法 JSON 对象、自有 `errcode` 字段为安全整数且恰好数值 0 时返回 SENT。缺字段、字符串 `"0"`、null、布尔、对象及非法数值均为 UNKNOWN / WECHAT_RESPONSE_INVALID。
- 既有明确失败码保留 FAILED；限流/繁忙保留 RETRY；其他合法非零码保留 UNKNOWN。HTTP 错误、空体、解析异常、网络异常均不得推断为 SENT。token 失效仅按原规则换 token 重试一次。
- UNKNOWN 可能已实际发送，保留预占、不自动重发。异常日志不记录原始响应、openid、access token、secret 或异常消息中的 URL。
- sandbox 的 SENT 仍是本地模拟结果，不能视为微信确认送达；unavailable 仍失败关闭。

## 本人诊断接口

`POST /api/v1/me/reminders/test-send`，有效登录会话，`Idempotency-Key` 8–80 字符，body 不变。成功信封 data 仍为 `{ status, code, availableCount }`。

- 幂等作用域是本人 + 操作键。内部键加 `test-send:` 前缀，持久化首次真实结果，而不是凭流水存在返回 SENT。
- 首次调用在事务内按本人和键加 advisory 锁，预占 1 次，保存内部 SENDING 记录，再调用网关。发送结果、额度结算和返回额度快照在第二个事务原子提交。
- SENT：扣减可用总数并释放预占；FAILED/RETRY：只释放预占；UNKNOWN：保留预占。无额度或未配置模板的新请求不发送、不创建结果流水。
- 已保存结果的同键重放准确返回首次 status/code/availableCount，不调用网关、不再次结算。即使授权余额、模板配置或服务实例已变化，也使用原结果；需要最新余额时另调 `GET /me/reminders`。
- 同键并发或崩溃后遗留 SENDING，只返回 UNKNOWN / DELIVERY_IN_PROGRESS（尚无确认结果），不伪报成功、不再次发送。最终结果落库后才按真实结果返回；进程崩溃造成的未决结果和预占不自动推断或释放。
- 老流水缺少投递证据时返回 UNKNOWN / LEGACY_RESULT_UNAVAILABLE，并保留此未知快照；不把旧行回填为 SENT、不自动补发。多条歧义老流水返回 CONFLICT，不能任取一条制造结果。
- 诊断首次返回 RETRY 后，同键仍重放 RETRY；它不等于触发 Worker 自动重试。需要新的诊断必须是明确的新操作；未知结果不可自动换键重发。

## Worker、重试与死信

- 原有状态机保留：RETRY 按 30s 指数退避，最多 5 次尝试；失败/跳过/死信释放预占；UNKNOWN 不自动重发。重试成功清除旧 error_code、skip_reason。
- 只有数据库确实完成 SENDING→SENT，且结果事务提交成功后，才输出 `notification_sent`。过期租约、状态已变化及事务回滚不能伪报数据库成功。
- 重复扫描/重复执行不得将 SENT、FAILED、UNKNOWN、DEAD_LETTER 当成新 PENDING。BullMQ 的 job completed 只代表扫描作业执行完成，不代表某条通知送达。
- 当前没有独立通知死信重放 API/命令，本卡不增加自动重发。不能手工把 DEAD_LETTER 改成 PENDING 并当作受支持重放：还须重新复核资格、预占、时间窗和未知结果风险。

## 迁移与上线前置

新增 `20261221130000_notification_test_send_results`：在 `wechat_subscription_receipts` 增加结果字段与组合约束，内部 request_key 容量扩为 100。历史行结果为空，不做 SENT 数据回填；无需修改原 Prisma model。

代码依赖新增字段，必须先应用迁移，再更新 API/Worker。对应原开发记录未向当时环境应用；本次仅检查代码与文档，未读取目标环境迁移状态。down 脚本会删除结果证据，且遇到超过 80 字符的键会拒绝收缩，禁止截断键强行回滚。真实环境升级、锁等待评估和回滚授权须另行安排。

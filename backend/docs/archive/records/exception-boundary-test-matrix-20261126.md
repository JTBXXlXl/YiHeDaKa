# EasyHe 后端异常 / 边界测试用例矩阵（2026-11-26）


依据当前已实现模块与契约整理。状态：`Covered`=已有自动化；`Added`=本轮新增；`Manual/Gap`=需联调或待补。

## 1. 横切与安全

| ID | 场景 | 预期 | 状态 | 证据 |
| --- | --- | --- | --- | --- |
| X-01 | 未登录访问受保护 API | 401 `UNAUTHORIZED` | Covered | `idor-matrix.api.e2e` / auth 套件 |
| X-02 | 有读无权写 | 403 `FORBIDDEN` | Covered | `idor-matrix.*` |
| X-03 | 无读权或不存在 | 404 `RESOURCE_NOT_FOUND`（防枚举） | Covered | `idor-matrix.*` |
| X-04 | 同幂等键不同参数 | 409 `CONFLICT` | Covered | upload/activity/checkin e2e |
| X-05 | 生产缺 `CONTENT_SAFETY_DRAFT_KEY` | 启动失败 | Covered | `environment.spec` |
| X-06 | 生产缺/过短 `WECHAT_CALLBACK_TOKEN` | 启动失败 | Added | `environment.spec` |
| X-07 | 生产非法 `WECHAT_ENCODING_AES_KEY` | 启动失败 | Added | `environment.spec` |
| X-08 | `LOCAL_STORAGE_ROOT` 含 `..` | 启动失败 | Covered | `environment.spec` |
| X-09 | 日志脱敏密钥/手机号/正文 | 不落盘明文 | Covered | `redaction.spec` |
| X-10 | Help / GroupActivityAccess 缺 ContentSafety DI | Nest 编译失败 | Added | `content-safety-wiring.spec` |

## 2. 内容安全修改稿

| ID | 场景 | 预期 | 状态 | 证据 |
| --- | --- | --- | --- | --- |
| D-01 | 审核失败保存私有稿 | 密文入库、站内信无正文 | Covered | `content-safety-draft.spec` |
| D-02 | 他人/过期草稿读取 | 404 | Covered | `content-safety-draft.spec` |
| D-03 | 版本冲突更新 | 409 | Covered | `content-safety-draft.spec` |
| D-04 | 缺加密钥写草稿 | 503 | Covered | `content-safety-draft.spec` |
| D-05 | 快照 >8192 字节 | 409 | Added | `content-safety-draft.spec` |
| D-06 | 非法 `requestKey` | 409 | Added | `content-safety-draft.spec` |
| D-07 | 列表 `page=0` / `pageSize>100` | 409 | Added | `content-safety-draft.spec` |
| D-08 | 密文损坏无法解密 | 503 | Added | `content-safety-draft.spec` |
| D-09 | 旧钥轮换窗口解密 | 成功读出快照 | Added | `content-safety-draft.spec` |
| D-10 | 编辑不延长 7 天期限 | SQL 不含 `SET expires_at` | Covered | `content-safety-draft.spec` |

## 3. 上传 / 媒体审核

| ID | 场景 | 预期 | 状态 | 证据 |
| --- | --- | --- | --- | --- |
| U-01 | live 模式 VIDEO/DOCUMENT | 拒绝上传 | Covered | `upload-wechat-safety-policy` |
| U-02 | IMAGE >10MiB | 拒绝 | Covered | 同上 |
| U-03 | AUDIO >10MiB | 拒绝 | Added | 同上 |
| U-04 | IMAGE/AUDIO =10MiB | 允许 | Added(AUDIO)/Covered(IMAGE) | 同上 |
| U-05 | 文件名文本审核拒绝 | 不创建会话 | Covered | `upload-filename-safety` |
| U-06 | 待审满 60 分钟 | `expire` + 仍不可公开 | Added | `file-review-monitor-wechat` |
| U-07 | 待审 30–60 分钟 | 写入 `FILE_REVIEW_DELAYED` | Added | 同上 |
| U-08 | 非 live 模式 | 不跑 expire/delay/retry | Added | 同上 |
| U-09 | 非作者读未通过媒体 | 不可见/无原名 | Covered | filename-display / feed 套件 |
| U-10 | 回调验签失败 | 拒绝更新 | Covered | `wechat-media-callback` |

## 4. 圈子 / 活动 / 计划 / 模板 / 打卡

| ID | 场景 | 预期 | 状态 | 证据 |
| --- | --- | --- | --- | --- |
| G-01 | 非成员读私密资源 | 404 | Covered | group/idor |
| G-02 | 成员非管理员写管理接口 | 403 | Covered | group-management |
| G-03 | 活动状态冲突发布/结束 | 409 | Covered | activity.* |
| G-04 | 打卡日限额 | `CHECKIN_DAILY_LIMIT_REACHED` | Covered | checkin.* |
| G-05 | 文本审核拒绝 | `CONTENT_REJECTED` + 可选草稿 | Covered | *-content-draft / checkin |
| G-06 | 文本审核 `review` | `CONTENT_REVIEW_REQUIRED` | Covered | content-safety.spec |
| G-07 | 审核通道不可用 | `CONTENT_CHECK_UNAVAILABLE` | Covered | content-safety.spec |
| 历史条件：G-08 | 补卡窗口外 / 超额 | `MAKEUP_WINDOW_EXPIRED` / `MAKEUP_QUOTA_EXCEEDED` | Covered | makeup.*；现行：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。 |
| 历史条件：G-09 | 签到 token 过期/已消费 | 对应 SIGNIN_* | Covered | signin-token / signin.*；现行：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |

## 5. 账号 / 手机号 / 导出

| ID | 场景 | 预期 | 状态 | 证据 |
| --- | --- | --- | --- | --- |
| A-01 | 注销阻塞条件 | `ACCOUNT_DELETION_BLOCKED` | Covered | account-deletion |
| A-02 | 手机号已被他人绑定 | `PHONE_BOUND_TO_ANOTHER_ACCOUNT` | Covered | phone-binding |
| A-03 | 导出无权 | 404/403 | Covered | export.* |
| A-04 | 短链过期 | 不可用 | Covered | storage/file 套件 |

## 6. 执行说明

```bash
# 本轮新增/强化的异常边界（无需完整 DB）
npx jest test/content-safety-draft.spec.ts test/environment.spec.ts test/upload-wechat-safety-policy.spec.ts test/file-review-monitor-wechat.spec.ts test/content-safety-wiring.spec.ts --runInBand

# 全量（需本机 Postgres/Redis，见 .env DATABASE_URL）
npm test
```

真实微信回调、公网 HTTPS、生产密钥注入不在本机自动化范围内，记 `Manual/Gap`。

## 7. 下一轮高价值异常用例（尚未验证）

以下是基于当前 API、Worker、数据库和外部服务边界设计的补充用例。`Gap` 表示本轮没有可据以宣称通过的执行证据；执行时应在隔离数据库和 Redis 上运行，不能对现有业务数据注入故障。

| 优先级 | 场景与输入 | 可观察预期 | 状态 |
| --- | --- | --- | --- |
| P0 | 两个账号并发使用同一个手机号动态码绑定同一号码 | 至多一个成功；另一方稳定冲突；手机号唯一约束、审计和 Outbox 与结果一致 | Gap |
| P0 | 同一 `Idempotency-Key` 的写请求并发到达，参数相同/不同各一组 | 同参仅一次领域写入；异参 409；无重复 Outbox 和审计 | Gap |
| P0 | 文件绑定后撤销群成员资格，同时复用已获取的文件 ID 请求新下载链接 | 立即拒绝；不因文件所有者或旧关联泄露私有媒体 | Gap |
| P0 | 微信审核回调重复、乱序或在媒体已删除后到达 | 状态不倒退、不复活删除对象、不重复发送通知 | Gap |
| P1 | Worker 在业务事务提交后、确认消费前退出，随后重启重放同一 `eventId` | 最终状态正确，`processed_events` 和下游结果仅各一份 | Gap |
| P1 | Redis 短暂不可用后恢复，Outbox 积压并重试 | PostgreSQL 中业务写入不丢；恢复后投递且无重复业务效果 | Gap |
| 历史条件：P1 | 活动/签到/补卡在北京时间日界线、闰日以及窗口精确边界提交 | 日期和配额按 `Asia/Shanghai` 计算；窗口内外结果稳定 | Gap；现行：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。 |
| P1 | 导出任务执行中用户失去资源权限或注销账号 | 下载和后续访问拒绝；临时文件按保留策略清理 | Gap |
| P1 | 上传文件元数据合法但实际 MIME、大小或对象 key 与会话不符 | 完成确认拒绝；不生成可访问文件记录或短链 | Gap |
| P1 | 外部微信/OSS 请求超时、返回畸形 JSON 或成功响应缺字段 | 有界失败和可诊断错误；敏感信息不进入日志；重试不产生重复业务写入 | Gap |
| P2 | 列表分页在空集、末页、`pageSize=100/101`、极大 page 时请求 | 结果、总数、排序稳定；越界参数按 DTO 契约拒绝 | Gap |
| P2 | 用户可见文本含空白、控制字符、超长 UTF-8 与多字节边界 | 长度/审核按契约执行；错误信封包含 `requestId` 且不回显敏感正文 | Gap |

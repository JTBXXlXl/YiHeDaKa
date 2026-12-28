# 错误码目录


所有响应都包含 `requestId`。前端只依赖稳定 `code` 分支，不解析中文 `message`。

| HTTP | code                     | 含义                                       |
| ---- | ------------------------ | ------------------------------------------ |
| 400  | `BAD_REQUEST`            | 非 DTO 校验类的请求协议错误                |
| 400  | `VALIDATION_FAILED`      | DTO、枚举、长度或格式校验失败              |
| 401  | `UNAUTHORIZED`           | 未登录、令牌无效或会话失效                 |
| 403  | `FORBIDDEN`              | 已登录但无资源操作权限                     |
| 404  | `RESOURCE_NOT_FOUND`     | 资源不存在，或为防止泄露而隐藏其存在性     |
| 405  | `METHOD_NOT_ALLOWED`     | 路径存在但 HTTP 方法不允许                 |
| 409  | `CONFLICT`               | 并发、唯一约束或状态机冲突                 |
| 413  | `PAYLOAD_TOO_LARGE`      | 请求体超过服务端限制                       |
| 415  | `UNSUPPORTED_MEDIA_TYPE` | 请求媒体类型不受支持                       |
| 429  | `RATE_LIMITED`           | 请求频率超过限制                           |
| 503  | `SERVICE_UNAVAILABLE`    | 依赖暂时不可用                             |
| 500  | `INTERNAL_ERROR`         | 未分类服务端错误；响应不返回堆栈和内部细节 |

## 身份与会话

| HTTP | code                       | 触发条件                                            | 前端动作                        |
| ---- | -------------------------- | --------------------------------------------------- | ------------------------------- |
| 401  | `WECHAT_CODE_INVALID`      | 微信 code 无效、过期或已使用                        | 重新调用 `wx.login` 获取新 code |
| 503  | `WECHAT_LOGIN_UNAVAILABLE` | 微信接口超时、异常或登录配置缺失                    | 提示稍后重新获取 code           |
| 401  | `SESSION_INVALID`          | access/refresh token 无效、已轮换、过期或会话已注销 | 清除本地 token 并重新登录       |
| 403  | `ACCOUNT_DISABLED`         | 微信账号已禁用或注销                                | 展示账号状态页，不重复自动登录  |
| 409  | `ACCOUNT_DELETION_BLOCKED` | 注销预检/确认时 blockers 非空（圈主/管理员/平台角色/未结工单） | 按 blockers 引导转让/解散/卸角色 |
| 409  | `ACCOUNT_ALREADY_DELETED`  | 预检时账号已是 DELETED                              | 退出登录态，不再调注销          |
| 409  | `CONFLICT`                 | 微信 openid 与 unionid 关联冲突                     | 停止自动重试，联系人工处理      |

业务模块新增错误码时使用大写下划线命名，将错误码、HTTP 状态、触发条件和前端动作同步到本目录。

## 上传会话（M3-BE-01）

| HTTP | code | 触发条件 | 前端动作 |
| --- | --- | --- | --- |
| 400 | `VALIDATION_FAILED` | 文件名、扩展名、MIME、大小或幂等键无效 | 修正选中文件，不自动重试 |
| 401 | `SESSION_INVALID` | 未登录或微信会话失效 | 重新登录 |
| 404 | `RESOURCE_NOT_FOUND` | 活动不可用、非有效成员、会话不属于调用者 | 返回通用不可用页 |
| 409 | `CONFLICT` | 同键异参、批次数量/大小超限、对象不存在/元数据或内容不符、状态/到期冲突 | 重新上传或创建新会话 |
| 413 | `PAYLOAD_TOO_LARGE` | 本地替身上传请求超限 | 选择更小文件 |
| 503 | `SERVICE_UNAVAILABLE` | COS/STS 超时、限流、凭证错误或桶权限不是私有 | 使用同一幂等键稍后重试 |

## 群组（M2-BE-01）

| HTTP | code | 触发条件 | 前端动作 |
| --- | --- | --- | --- |
| 400 | `VALIDATION_FAILED` | 名称、枚举、分页、UUID 或创建群的 `Idempotency-Key` 不合法 | 修正输入，不自动重试 |
| 403 | `FORBIDDEN` | 已可读取群组但当前角色不可编辑、审核或查看成员目录；被禁用成员不可申请 | 隐藏操作入口并刷新权限 |
| 404 | `RESOURCE_NOT_FOUND` | 群组/申请不存在，或调用方无读取权 | 返回通用不存在页，避免资源枚举 |
| 409 | `CONFLICT` | 同幂等键异参、申请已处理、已过期或审核竞争失败 | 刷新服务端状态后再决定操作 |

创建群重试须复用同一 `Idempotency-Key`；同键同参返回首次创建的群组。申请加入重复提交返回当前结果，不产生第二条待审申请。

## 群组管理（M2-BE-02）

| HTTP | code | 触发条件 | 前端动作 |
| --- | --- | --- | --- |
| 400 | `VALIDATION_FAILED` | UUID、原因、禁用到期时间或二次确认不合法 | 修正输入或重新确认 |
| 403 | `FORBIDDEN` | 当前成员角色不足，或尝试操作 OWNER/ADMIN | 刷新角色与可用按钮 |
| 404 | `RESOURCE_NOT_FOUND` | 群组、目标成员不存在或调用方已退出/移除 | 返回通用不可见状态 |
| 409 | `CONFLICT` | 目标状态不允许操作、管理员达到上限或群主未先转让就退出 | 刷新成员/群组状态 |

相同管理操作对已经达到目标状态的成员返回当前状态，不生成重复管理日志或事件；不同禁用原因/期限重复提交返回 409。

## 活动（M2-BE-03）

| HTTP | code | 触发条件 | 前端动作 |
| --- | --- | --- | --- |
| 400 | `VALIDATION_FAILED` | 活动类型、规则、时区、时间、分页或创建幂等键非法；设置 `targetCheckinDays` 时缺少 `endAt`，或结束业务日不晚于目标最后一天（提示「打卡时间超出结束时间」） | 修正输入 |
| 403 | `FORBIDDEN` | 可见群活动但不是创建者，或群成员角色不足以创建 | 刷新服务端 capabilities |
| 404 | `RESOURCE_NOT_FOUND` | 活动或群不可见、成员身份失效 | 关闭操作入口并刷新列表 |
| 409 | `CONFLICT` | 状态转换无效、发布后修改冻结规则、同键异参；普通打卡提交晚于活动 `endAt`（提示「打卡时间超出结束时间」） | 刷新详情后再操作 |

创建重试使用原 `Idempotency-Key`；发布、结束、归档的重复请求返回当前状态且不重复发送事件。

## 邀请（M2-BE-04）

| HTTP | code | 触发条件 | 前端动作 |
| --- | --- | --- | --- |
| 400 | `VALIDATION_FAILED` | code 格式、目标类型、有效期、使用次数无效 | 修正输入 |
| 403 | `FORBIDDEN` | 当前群角色不足，或尚未加入群就尝试加入群活动 | 刷新权限或先加入群 |
| 404 | `RESOURCE_NOT_FOUND` | 邀请/目标不存在，或非指定目标用户 | 展示通用不可用页 |
| 409 | `CONFLICT` | 邀请过期、撤销、次数用尽或审核状态冲突 | 重新获取邀请或刷新状态 |

解析接口用 `status` 明确返回 EXPIRED/REVOKED/EXHAUSTED/UNAVAILABLE；不要从中文 message 推断。

## 邀请载体（M2-BE-05）

| HTTP | code | 触发条件 | 前端动作 |
| --- | --- | --- | --- |
| 400 | `VALIDATION_FAILED` | code、scene、素材 ID 或路径参数非法 | 修正输入 |
| 404 | `RESOURCE_NOT_FOUND` | 非邀请创建者、code 不匹配、素材不存在或访问者不符 | 刷新邀请或重新生成素材 |
| 409 | `CONFLICT` | 邀请已失效、目标不可分享 | 刷新邀请状态 |
| 409 | `WECHAT_SHARE_REJECTED` | 微信拒绝页面/配置等不可重试请求 | 联系运营复核小程序页面和资质 |
| 503 | `WECHAT_SHARE_UNAVAILABLE` | 微信超时、限流、凭证失效或响应异常 | 稍后重试 |
| 503 | `SERVICE_UNAVAILABLE` | Redis 临时素材/链接缓存不可用 | 稍后重新生成 |

URL Link 与临时素材路径属于敏感结果，不写普通日志；素材过期后应重新请求生成。

## 手机号绑定

| HTTP | code | 触发条件 | 前端动作 |
| --- | --- | --- | --- |
| 401 | `WECHAT_PHONE_CODE_INVALID` | 动态 code 无效、过期或已使用 | 重新触发用户授权 |
| 503 | `WECHAT_PHONE_UNAVAILABLE` | 微信接口或手机号配置暂不可用 | 稍后重新授权 |
| 409 | `PHONE_ALREADY_BOUND` | 首次绑定时账号已有有效绑定 | 改走换绑流程 |
| 409 | `PHONE_BOUND_TO_ANOTHER_ACCOUNT` | 号码已由其他账号有效绑定 | 停止覆盖并提示人工处理 |
| 409 | `PHONE_NOT_BOUND` | 换绑或解绑时账号无有效绑定 | 刷新绑定状态 |
| 409 | `PHONE_UNBIND_BLOCKED` | 群主、管理员或强制手机号活动阻止解绑 | 按 reasons 完成转让、降级或退出 |

## M2-BE-06 邀请事件与统计

| HTTP | code | 触发条件 | 前端动作 |
| --- | --- | --- | --- |
| 400 | `VALIDATION_FAILED` | code/scene 二选一、渠道格式或 Idempotency-Key 不合法 | 修正参数；重试沿用原键 |
| 401 | `SESSION_INVALID` | LOGIN 或 statistics 无有效登录会话 | 重新登录 |
| 404 | `RESOURCE_NOT_FOUND` | 邀请/渠道不匹配、邀请失效、LOGIN 目标用户不符或统计非创建者 | 刷新邀请并停止上报 |

OPEN/LOGIN 只接受服务端定义的事件类型；JOIN_REQUEST、JOIN_SUCCESS、REJECTED 无客户端写入接口。

## M2-BE-07 模板错误码

| HTTP | code | 场景 |
| --- | --- | --- |
| 400 | `VALIDATION_FAILED` | 枚举、长度、日期、分页、规则或 Idempotency-Key 无效 |
| 401 | `SESSION_INVALID` | 无有效登录会话 |
| 403 | `FORBIDDEN` | 用户端尝试创建 OFFICIAL、普通群成员尝试维护或创建群组草稿 |
| 404 | `RESOURCE_NOT_FOUND` | 模板不可见、分类失效、群组成员失效或模板已归档 |
| 409 | `CONFLICT` | 同幂等键不同请求、模板状态冲突或活动创建约束冲突 |

## M4-BE-02 打卡日上限错误码

| HTTP | code | 场景 |
| --- | --- | --- |
| 409 | `CHECKIN_DAILY_LIMIT_REACHED` | 用户在活动时区对应的业务日有效提交次数已达规则上限；原幂等键重试仍可取首次结果。 |

## M4-BE-06 动态扫码签到

| HTTP | code | 场景 | 前端动作 |
| --- | --- | --- | --- |
| 400 | `SIGNIN_TOKEN_INVALID` | 令牌格式、签名或活动/场次绑定无效 | 停止提交并重新扫码 |
| 409 | `SIGNIN_TOKEN_EXPIRED` | 动态码已过期或尚未生效 | 让发起人刷新动态码 |
| 409 | `SIGNIN_TOKEN_CONSUMED` | 当前成员已在该场次签到 | 展示已签到状态 |
| 429 | `RATE_LIMITED` | 用户、IP 或设备扫码过于频繁 | 等待一分钟后重试 |
| 503 | `SERVICE_UNAVAILABLE` | Redis 限流或签名密钥不可用 | 稍后重试并排查配置 |
# M4-BE-08 补卡

`MAKEUP_WINDOW_EXPIRED`：409，申请或补交超过目标日窗口；`MAKEUP_QUOTA_EXCEEDED`：409，月或活动额度已用尽。其他参数、权限、冲突及每日上限沿用 `VALIDATION_FAILED`、`RESOURCE_NOT_FOUND`、`CONFLICT`、`CHECKIN_DAILY_LIMIT_REACHED`。

## M5-BE-05 汇总

`VALIDATION_FAILED`：400，日期范围超过 366 天、日期/枚举/字段/分页无效；`SESSION_INVALID`：401，无有效会话；`RESOURCE_NOT_FOUND`：404，无汇总对象权限或对象不存在；`FORBIDDEN`：403，独立脱敏手机号权限不足；`CONFLICT`：409，同名预设内容不同。

## M5-BE-06 导出

`VALIDATION_FAILED`：400，幂等键、日期、类型、字段组合或分页无效；`RESOURCE_NOT_FOUND`：404，活动或任务不存在/无权限；`FORBIDDEN`：403，敏感字段未二次确认或无独立权限；`CONFLICT`：409，幂等键与原请求不一致、不能取消的状态或下载未成功/已过期；`SERVICE_UNAVAILABLE`：503，私有存储暂不可用。

## M9-BE-01 书本与绑定

`VALIDATION_FAILED`：400，书名、作者、ISBN、幂等键、分页无效或超过单活动 50 本；`RESOURCE_NOT_FOUND`：404，书本/群/活动不存在或用户无对象读取权；`FORBIDDEN`：403，可读取但无归档、移除或绑书管理权；`CONFLICT`：409，同幂等键不同内容、活动状态不可变更或群已解散。M9-BE-03 提交校验另见 `docs/checkin-audio-book-contract.md`。

## M9-BE-02 音频上传

`VALIDATION_FAILED`：400，AUDIO 扩展名/MIME 不匹配或大小超过 `UPLOAD_MAX_AUDIO_MB`；`CONFLICT`：409，批次已有 AUDIO、服务端无法解析时长或超过 600000 ms；`RESOURCE_NOT_FOUND`：404，无上传会话/文件对象权限；`SERVICE_UNAVAILABLE`：503，私有存储或 COS 暂不可用。M9-BE-03 打卡接口另返回 `AUDIO_REQUIRED`（400）、`AUDIO_DURATION_OUT_OF_RANGE`（400）、`AUDIO_FILE_INVALID`（409）、`BOOK_REQUIRED`（400）、`BOOK_NOT_IN_ACTIVITY`（400）。

## M9-BE-05 公开书

沿用 VALIDATION_FAILED（非法字段或创建键）、RESOURCE_NOT_FOUND（无权访问书本）、CONFLICT（审核状态冲突或同键异内容）、BOOK_NOT_IN_ACTIVITY（撤回书不可由他人新打卡）。无新增错误码。

## M11-BE-02 圈主管理录音 access

沿用 FORBIDDEN（非 ACTIVE 圈主/管理员）、RESOURCE_NOT_FOUND（非本群/非当前版本/无关文件）、CONFLICT（记录或文件不可播放）、SERVICE_UNAVAILABLE（存储不可用）、VALIDATION_FAILED（UUID 参数非法）。无新增错误码。

- `ACTIVITY_MEMBERSHIP_REQUIRED` (403): 已是 ACTIVE 圈成员，但群组任务关闭全员参与且尚非 ACTIVE 活动成员；请先通过邀请加入本任务。

## M8 微信文本内容安全（2026-11-25）

`WECHAT_CONTENT_SAFETY_MODE=live` 时，资料、圈子、活动、打卡及评论等已接入入口可能返回：`CONTENT_REJECTED`（400，微信建议 risky）、`CONTENT_REVIEW_REQUIRED`（409，建议 review，当前不公开也不保存）、`CONTENT_CHECK_UNAVAILABLE`（503，微信接口/配置/响应异常）。`off` 与 `sandbox` 不调用微信；两者均不能作为上线审核通过的证据。当前仍有未接入入口，详见 [任务卡](../records/m8-wechat-safety-task-cards-20261125.md)。

# M1-BEA-04 手机号绑定契约


手机号不是登录或普通打卡的前置条件。所有接口要求当前有效 access token，响应采用公共信封，且只返回脱敏号码。

| 方法 | 路径 | 请求 | 成功 data |
| --- | --- | --- | --- |
| GET | `/api/v1/me/phone-binding` | 无 | `{ bound, maskedPhone?, boundAt? }` |
| POST | `/api/v1/me/phone-bindings/wechat` | `{ code }` | 当前绑定状态 |
| POST | `/api/v1/me/phone-bindings/replace` | `{ code, reason? }` | 新绑定状态 |
| DELETE | `/api/v1/me/phone-binding` | `{ reason? }` | `{ bound: false }` |

`code` 是 `getPhoneNumber` 返回的一次性动态 code；不得缓存、记录或重放。换绑必须再次提供动态 code，不能提交明文手机号。解绑以当前有效 access token 重新验证会话；`PhoneUnbindPolicyService` 已阻止有效群组的群主和管理员解绑，强制手机号活动成员的阻断待 M2-BE-03 接入。

M2-BE-02 已接入群组角色阻断：ACTIVE 群组的 ACTIVE OWNER/ADMIN 返回 `GROUP_OWNER_OR_ADMIN`。强制手机号活动的阻断仍待 M2-BE-03 接入 Activity 域策略。

手机号使用 AES-256-GCM 加密保存，规范化号码使用独立 pepper 做 HMAC-SHA256 唯一性检查。密文、哈希和完整号码均不进入普通日志、API、审计元数据或 Outbox payload。生产环境必须配置 `PHONE_ENCRYPTION_KEY`（32 字节 Base64）和 `PHONE_HASH_PEPPER`。轮换窗可配置 `PHONE_ENCRYPTION_KEY_PREVIOUS` / `PHONE_HASH_PEPPER_PREVIOUS`（双钥解密与查重）；完成后执行 `npm run phone:reencrypt` 并清空 previous，见 `m8-be-02-key-rotation-20261120.md`。

状态为 `ACTIVE`、`REPLACED`、`UNBOUND`；数据库部分唯一索引保证每个用户和每个号码最多一个有效绑定。绑定、换绑、解绑与 Outbox 在同一事务中写入，旧绑定在换绑时标记 `REPLACED`。

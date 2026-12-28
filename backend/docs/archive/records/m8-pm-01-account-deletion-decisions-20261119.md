# M8-PM-01 账号注销规则冻结（2026-11-19，2026-11-20 用户确认）


历史实现说明：任务依据：`docx/EasyHe-任务卡.md` M8-PM-01 / M8-BE-03；`docx/EasyHe-需求总览.md`（注销后 token 失效并按规则匿名化）；设计方案 Auth / 文件独立处置；对照 [m8-be-03-account-deletion-readiness-20261119.md](m8-be-03-account-deletion-readiness-20261119.md)、[m3-pm-02-location-decisions.md](m3-pm-02-location-decisions.md)、[product-decisions-m1-m2-groups.md](product-decisions-m1-m2-groups.md)、解绑策略与群管理既有实现。

现行对应行为：圈内新活动必须关联计划；任务全部可选，requiredInPlan 固定 false，解绑与圈完成规则写入返回 404；历史查询/合法迁入保留。


当时状态（2026-11-19）：**有条件冻结（规则可开发）**。用户于 2026-11-20 确认本文建议稿，供 `M8-BE-03` / FE 引用。
不替代微信审核素材全文；不宣称 M7/M8 QA Accepted。

---

## 一、项目实际约束（设计必须服从）

| 事实 | 含义 |
| --- | --- |
| 一圈唯一 ACTIVE OWNER；OWNER 不能 `leave`，须先转让或解散 | 注销不能「带走」圈主身份，否则孤儿 `owner_id` |
| 历史条件：手机解绑已阻断 ACTIVE OWNER/**ADMIN** | 注销阻断至少不低于解绑，避免「解绑堵、注销反而过」；现行：圈内新活动必须关联计划；任务全部可选，requiredInPlan 固定 false，解绑与圈完成规则写入返回 404；历史查询/合法迁入保留。 |
| User 被大量表 `ON DELETE Restrict`；`completion_facts` 对 user 是 Cascade | **禁止硬删 user 行**；否则要么 FK 炸、要么榜事实被 Cascade 抹掉 |
| `openid` 唯一；登录按 openid upsert 再 `assertActive` | 必须明确「同微信再来」策略，否则永久 `ACCOUNT_DISABLED` 或撞唯一键 |
| 位置/附件：注销 = 独立物理清除，≠ 打卡软删 | 异步清理队列；不能拿 checkin DELETE 冒充隐私擦除 |
| 隐私文案已写「我的—设置—账号注销」、数据不可恢复 | 必须做**应用内**注销入口（仅客服人工违背已上架文案） |
| `disableUser` 已实现：撤全会话 + 审计 + Outbox | 自助注销复用该事务骨架，状态改为 `DELETED` 并加强匿名化 |

---

## 二、冻结总原则

**软注销 + 行级匿名化 + 敏感字段清除 + 异步擦除位置/私有文件。**

```text
用户确认注销
  → 同步：校验阻断 → status=DELETED → 撤全部会话 → 匿名化资料
           → 清除手机密文/hash → 审计/Outbox
  → 异步：擦位置精确字段 → 入队私有文件物理删 → 取消提醒/导出等
```

圈子历史、打卡结构、统计投影、审计行：**保留**（去掉可识别 PII）。  
这与「解散不删历史」「统计可重建」「审计可追溯」一致，也满足微信/个保法「删除或匿名化」的常见合规表述。

---

## 三、冻结规则

### R1：入口与确认

| 项 | 口径 | 理由 |
| --- | --- | --- |
| API | `POST /api/v1/me/account-deletion`，body `{ confirm: true }` | 对齐转让/解散二次确认；避免误触 `DELETE /me` |
| 生效 | **立即不可逆**（同步进 `DELETED`） | 文案已写不可恢复；冷静期要额外状态机与撤销 API，首期成本高 |
| 与退出登录 | UI 文案必须区分：「退出登录」= 当前会话；「账号注销」= 删除账号 | 现 `logout` 已叫会话注销，易混 |
| 预检 | `GET /api/v1/me/account-deletion/preflight` 返回 `canDelete` + `blockers[]` | FE 可在确认前展示要先转让的圈子列表 |

不做：邮箱验证码、短信二次验证（无短信通道）；15 天冷静期（与「不可恢复」文案冲突，若要冷静期须先改隐私协议）。

### R2：阻断条件（与现网行为对齐）

| 条件 | 口径 | 错误码/理由码 |
| --- | --- | --- |
| 仍为任一 **ACTIVE 圈的 OWNER** | **阻断**；须先转让或解散 | `ACCOUNT_DELETION_BLOCKED` + `GROUP_OWNER` |
| 历史条件：仍为任一 ACTIVE 圈的 **ADMIN** | **阻断**（与手机解绑一致） | `GROUP_ADMIN`；现行：圈内新活动必须关联计划；任务全部可选，requiredInPlan 固定 false，解绑与圈完成规则写入返回 404；历史查询/合法迁入保留。 |
| 仍持有 `platform_user_roles` | **阻断**；须 SUPER 先 revoke | `PLATFORM_ROLE` |
| 作为 assignee 的未关闭工单（OPEN/IN_PROGRESS/WAITING_USER） | **阻断**；须改派或结单 | `OPEN_FEEDBACK_ASSIGNEE` |
| 个人/群组活动 OWNER（未结束） | **不单独阻断** | 活动 `ownerId` 留在匿名用户上；详情展示「已注销用户」；管理入口因非 ACTIVE 自然不可用。避免首期发明「活动转让」API |
| 进行中导出 / 催办 RESERVED | **不阻断**；注销事务内取消未完成导出意图，催办 RESERVED 走既有租约恢复 | 降低阻塞面 |

**为什么不自动解散圈子：** 解散是破坏性社区操作，必须用户显式二次确认（已有 dissolve API）；注销时静默解散会误伤其他成员。  
**为什么不自动转让：** 无法安全猜继承人。

### R3：数据处置矩阵

| 数据 | 处置 | 说明 |
| --- | --- | --- |
| `users` 行 | **保留**，`status=DELETED` | FK / 统计锚点 |
| nickname / avatar / bio | 匿名：`已注销用户` / null / null | 列表与动态可展示 |
| openid / unionid | 改为不可逆占位：`deleted:{userId}`（仍唯一） | **释放原微信**可重新注册成新用户；旧数据挂在旧 tombstone |
| 全部 `auth_sessions` | 立即 `revokedAt` | 验收：token 失效 |
| 历史条件：手机绑定 | 所有行强制清除 `phoneCiphertext`/`phoneHash`，status→`UNBOUND`；展示用 mask 可抹成 `****` | 强于公开 unbind（公开解绑仍留密文）；现行：圈内新活动必须关联计划；任务全部可选，requiredInPlan 固定 false，解绑与圈完成规则写入返回 404；历史查询/合法迁入保留。 |
| 手机绑定审计 | **保留脱敏号** | 已有口径 |
| 打卡正文/版本/点赞评论结构 | **保留** | 圈子历史；作者显示匿名名 |
| `submission_locations` | **擦除** lat/lon/address/accuracy（行可留） | 对齐位置 PM |
| 用户私有未绑定/已绑定文件对象 | 异步物理删对象；**元数据保留** | 新 `FileDeletionReason.ACCOUNT_DELETION`；BOUND 也删对象（隐私优先于「活动结束留一年」——注销场景例外，须在帮助/协议写明） |
| 完成事实 / 日周月统计 | **保留** userId 指向 tombstone | 圈榜完整；全站榜已滤非 ACTIVE |
| 提醒规则 / 订阅授权预占 | 删除规则；授权行清零或删 | Cascade 友好 |
| 站内信 | 可删本人收件箱；已发出摘要可留 | 首期建议硬删收件箱行 |
| 平台角色行 | 阻断保证删前已空；若漏网则事务内删 | — |
| `audit_logs` | **保留**；metadata 继续走脱敏 | 动作 `AUTH_ACCOUNT_DELETED` |

### R4：同微信再注册

**冻结：允许。** 注销后原 openid 从 `users.openid` 挪走（占位），新登录 `upsert` 创建**新** `userId`。  
旧圈子/打卡仍挂旧 tombstone，互不合并。

### R5：审计与异步

| 项 | 口径 |
| --- | --- |
| 同步审计 | `AUTH_ACCOUNT_DELETED`，target=User，metadata 仅 `{ blockersCleared: true }` 类布尔，禁手机号/坐标 |
| Outbox | `Auth.AccountDeleted.v1`，payload `{ userId }` |
| Worker | 消费后：擦位置；按 ownerId 入队文件删除；取消 PENDING 导出；删 reminder_rules |
| 幂等 | 已 `DELETED` 再调 → 409 或幂等返回已注销摘要 |

### R6：FE / 帮助 / 协议

1. 页面：`我的 → 设置 → 账号注销`：先调 preflight；有 blockers 展示深链（转让圈主/解散/联系运营卸角色）。  
2. 确认文案：不可恢复；圈子历史中发言将显示「已注销用户」；须先处理圈主/管理员身份。  
3. 帮助中心 `PRIVACY_ACCOUNT` 补一篇操作说明（M7 种子可后补）。  
4. 协议已写不可恢复 → 与「立即生效」一致；若日后冷静期须改协议再改 BE。

---

## 四、错误码建议（实现时）

| HTTP | code | 场景 |
| --- | --- | --- |
| 409 | `ACCOUNT_DELETION_BLOCKED` | blockers 非空；body 带 `blockers: string[]` |
| 409 | `ACCOUNT_ALREADY_DELETED` | 重复注销（若不用幂等 200） |
| 403 | `ACCOUNT_DISABLED` | 已禁用号走登录（与现网一致；DELETED 同码即可，FE 统一「账号不可用」） |
| 400 | `VALIDATION_FAILED` | `confirm !== true` |

---

## 五、明确不做（首期）

- 硬删 `users` 行  
- 注销时自动解散/自动转让圈子  
- 发明活动 OWNER 转让 API  
- 把打卡软删 / 作废当成隐私清除  
- 冷静期可撤销（除非先改协议）  
- 仅客服工单完成注销、无小程序入口  

---

## 六、对 M8-BE-03 的输入包（确认后）

1. 迁移：如需 `FileDeletionReason.ACCOUNT_DELETION`；可选 `users.deleted_at`。  
2. `AccountDeletionService` + preflight/confirm API。  
3. Worker 消费者或扩展 file-cleanup。  
4. 契约 `account-deletion-contract.md` + 专项测试（阻断、token、密文清除、位置擦除、审计无 PII）。  
5. FE 注销页与帮助文案。

---

## 七、签收建议

| 项 | 结论 |
| --- | --- |
| 本文 | **有条件冻结**（2026-11-20 用户确认） |
| 与现状 | 最大化复用 leave/transfer/unbind/disable 语义，避免双轨 |
| 条件 | 不替代 M7/M8 QA；微信审核素材与 FE 注销页另计 |

`M8-BE-03` 可按本文实现写路径。

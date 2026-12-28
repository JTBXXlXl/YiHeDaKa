# 核心主路径测试覆盖矩阵（2026-12-16）


历史验收原文：状态：**矩阵已交付；P0–P5 写测已完成**。口径：主路径优先（登录 → 圈子 → 活动/计划 → 打卡/签到 → 补卡 → 完成/榜/统计）；本文件只做覆盖摸底与缺口 backlog，不宣称全仓 Accepted / QA 签收。

现行对应行为：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。


写测约定：每批只补本文件点名的缺口；跑相关 `npx jest <spec> --runInBand`，按需 `lint`/`build`；不把全仓 `npm test` 当本批门槛。

---

## 1. 覆盖强度摘要

| 路径 | 覆盖强度 | 主要缺口 |
| --- | --- | --- |
| Auth | 集成强；会话上限 3；同 openid 并发登录已补 | 微信官方错误码矩阵 |
| 历史条件：Groups | 强；sole admin 退出已补 | dissolve 与进行中打卡/签到交织（补卡本期不扩）；现行：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。 |
| Activities | 生命周期强；仅天数 HTTP/推导已补 | 1/0/366 创建边界矩阵、DST 推导可再扩 |
| Plans | 集成强；HTTP bind/unbind/分页；并发双绑 B3-18 | 任务数上限产品未设（N/A） |
| Checkin | 强；B9-14 抢额度已补 | 弱网/真机提交 |
| 历史条件：Signin | 强 | 场次时间边界、多场次策略；现行：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |
| Makeup | 中强 | REJECT/过期/配置变更中途 |
| 历史条件：Completion/榜 | 投影强；DST/偏移桶与目标天数×日历已补 | 补卡×榜本期不扩；现行：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。 |

---

## 2. 分路径矩阵

### 2.1 Auth / wechat-login / refresh

| 项 | 内容 |
| --- | --- |
| 既有规格 | `test/auth.integration.spec.ts`、`test/auth.api.e2e.spec.ts`、`test/wechat-identity.spec.ts`、`test/auth-logging.spec.ts`；相邻 `test/phone-binding.integration.spec.ts` |
| 已覆盖 | **正常**：登录写会话哈希与 Outbox/审计；refresh 轮换；refresh 后 `/me`；logout。**边界**：并发 refresh（一成一败）；code 复用；禁用账号挡 login/refresh/me。**异常**：非法 body；缺鉴权 → `SESSION_INVALID`；微信换票网络失败安全映射；本地/生产 code 策略单测。**API e2e（P4）**：`AuthTokens`/`logout` 信封对拍；仅 access 过期仍可 refresh；logout 后 access+refresh → `SESSION_INVALID`；缺鉴权/坏 refresh/校验失败稳定信封 |
| 缺口 | 微信 login 常见 errcode 映射已扩；其余官方码可按需再补 |

### 2.2 Groups（创建 / 加入 / 管理 / 解散）

| 项 | 内容 |
| --- | --- |
| 既有规格 | `test/group.integration.spec.ts`、`test/group.api.e2e.spec.ts`、`test/group-management.integration.spec.ts`、`test/invite.integration.spec.ts`、`test/invite.api.e2e.spec.ts`、`test/invite-carrier.integration.spec.ts`、`test/group-management-draft.api.e2e.spec.ts`、`test/group-draft-controller.spec.ts`、`test/group-disable-draft.spec.ts`、`test/idor-matrix.integration.spec.ts`；成员分类见 `test/group-member-category.integration.spec.ts` |
| 已覆盖 | **正常**：创建+OWNER；搜索/发现；直加幂等；申请审核；邀请加入；角色矩阵、移除/退出、转让、解散留痕；禁用/恢复。**边界**：并行申请去重；管理员上限（含并发）；驳回再申；过期 pending；创建/转让/解散 Outbox 回滚。**越权/异常**：私密对陌生人隐藏；审核角色；外人管理 → 404；API 校验；解散/转让确认 |
| 历史条件：缺口 | 解散时进行中打卡/签到场次（补卡本期不扩）；公开动态属旁路（`public-group-feed.spec.ts`）。已补：sole admin、退圈再邀请、joinPolicy 竞态；现行：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。 签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |

### 2.3 Activities（创建 / 发布 / 结束；含活动天数）

| 项 | 内容 |
| --- | --- |
| 既有规格 | `test/activity.integration.spec.ts`、`test/activity.api.e2e.spec.ts`、`test/activity-rule.spec.ts`、`test/target-checkin-window.spec.ts`、`test/submission-window.spec.ts`、`test/open-to-members.integration.spec.ts`、`test/activity-content-draft.spec.ts`；决策见 `docs/m2-activity-days-only-20261216.md` |
| 历史条件：已覆盖 | **正常**：个人草稿→发布→结束；群组创建发布；到期 Worker；解散结束已发布。**边界**：创建幂等键；同键并发；发布/结束重试；手动结束 vs 到期竞态；SIGNIN 到期。**越权**：外人隐藏；成员不可建群活动；非创建者发布禁止；退圈列表收回。**规则**：规范化强制 DAILY；非法时区/频率输入/内容/音频；提交窗；`openToMembers`。**天数**：创建写入天数；计划关联后改天数版本化；拒 367/null；窗长助手；现行：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |
| 缺口 | HTTP 拒收 `startAt`/`endAt`/`rules.frequencyType|weekdays|customDates`；创建缺 `targetCheckinDays`→400；`endAt` 精确等于 `endAtFromTargetDays`；历史 WEEKLY/CUSTOM 读兼容不回写；`activity.api.e2e` / 模板 create-from 仍可能缺天数（过期用例）；1/0/366 创建边界矩阵；时区/DST 推导 |

### 2.4 Plans（创建 / 绑定 / 发布）

| 项 | 内容 |
| --- | --- |
| 既有规格 | `test/plan.integration.spec.ts`、`test/plan.api.e2e.spec.ts`、`test/plan-create-draft.spec.ts`、`test/plan-edit-draft.spec.ts`、`test/plan-content-draft.spec.ts` |
| 已覆盖 | **正常**：创建；bind/unbind；可见性；发布；更新版本；解散结束已发布计划；发布后目标天数版本化。**边界**：创建/生命周期幂等；绑定重试；快照历史。**越权**：成员/他管不可绑；跨圈、SIGNIN、无重叠窗口拒绝。**API**：创建幂等；草稿对成员隐藏；发布后成员可见；外人 404 |
| 缺口 | P1 HTTP bind/unbind/分页已补；B3-18 并发双绑已补。任务数上限：产品未设（N/A） |

### 2.5 Checkin 提交 + 生命周期

| 项 | 内容 |
| --- | --- |
| 既有规格 | `test/checkin.integration.spec.ts`、`test/checkin-lifecycle.integration.spec.ts`、`test/checkin.api.e2e.spec.ts`、`test/submission-window.spec.ts`、`test/checkin-submission-draft.spec.ts`、`test/checkin-status-draft.spec.ts`、`test/checkin-history.integration.spec.ts`、`test/checkin-feed.integration.spec.ts`、`test/open-to-members.integration.spec.ts`、`test/idor-matrix.integration.spec.ts` |
| 已覆盖 | **提交正常**：版本+位置原子；附件绑定；幂等键；同日并发串行。**异常**：空内容；任务已过结束；Outbox 回滚。**生命周期**：编辑追加快照+重放幂等；软删/恢复；日统计回滚；发起人作废；恢复过期拒绝；日额度满阻恢复；版本间附件保留；**DELETED/VOIDED/超 24h 编辑 → 409 CONFLICT**；**日上限 create 集成 + HTTP 409 信封**。**越权**：外人编辑/位置/文件 → 404；IDOR 矩阵 |
| 缺口 | 内容规则/删恢/openToMembers×窗已补；剩余弱网与真机 |

### 2.6 Signin 场次

| 项 | 内容 |
| --- | --- |
| 历史条件：既有规格 | `test/signin.integration.spec.ts`、`test/signin.api.e2e.spec.ts`、`test/signin-token.spec.ts`、`test/signin-scan-rate.integration.spec.ts`、`test/signin-progress.api.e2e.spec.ts`、`test/signin-progress.bus.integration.spec.ts`、`test/signin-progress.gateway.e2e.spec.ts`、`test/signin-content-draft.spec.ts`、`test/open-to-members.integration.spec.ts`；现行：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |
| 已覆盖 | **正常**：创建者开场；一键签；发码/扫/关场；进度与成员分页。**边界**：创建/签/关幂等；并发签去重；token 45s 轮换/篡改/过期；Redis 扫码限流 fail-closed。**越权**：非创建者开/关/进度 → 404；非成员扫签拒绝；已关场扫码拒绝 |
| 历史条件：缺口 | 场次起止边界（恰开始/已结束）；同活动多开场策略；轮换后跨端旧码；未发布 SIGNIN 开场；进度 WS 故障；签中途退圈；现行：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |

### 2.7 Makeup（申请 / 审批 / 补交）

| 项 | 内容 |
| --- | --- |
| 既有规格 | `test/makeup.integration.spec.ts`、`test/makeup.api.e2e.spec.ts`、`test/makeup-date.policy.spec.ts`、`test/makeup-review-draft.spec.ts`、`test/makeup-content-draft.spec.ts`、`test/makeup-content-safety.spec.ts`、`test/open-to-members.integration.spec.ts` |
| 历史条件：已覆盖 | **正常**：申请→OWNER 通过→补交完成（含 `actualSubmittedAt`）；审核幂等。**边界**：配额/同日并发申请；驳回后再申；日期策略（不可达/过往/DST）。**异常（P3）**：驳回必填评语 + `Makeup.Rejected`；过期审核/窗外申请 → `MAKEUP_WINDOW_EXPIRED`；下次申请持久化 `EXPIRED`；COMPLETED 后 `MAKEUP_QUOTA_EXCEEDED`；改规则不改已受理快照/`expiresAt`；关闭规则拒新申；完成后异键再补交 409；approve/reject HTTP 转发 + 窗口/额度 409 信封。**越权**：仅圈主配置/审（ADMIN 404）；成员不可审；外人 404；`openToMembers` 约束申请；现行：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。 |
| 历史条件：缺口 | 补卡与普通日额度交叉；降低额度低于已占用时的 upsert 拒绝；现行：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。 |

### 2.8 Completion / leaderboard / statistics

| 项 | 内容 |
| --- | --- |
| 既有规格 | `test/completion-fact.integration.spec.ts`、`test/completion.api.e2e.spec.ts`、`test/completion-leaderboard.spec.ts`、`test/optional-task-policy.spec.ts`、`test/daily-fact.policy.spec.ts`、`test/aggregate-statistics.integration.spec.ts`、`test/statistics-query.integration.spec.ts`、`test/statistics-query.api.e2e.spec.ts`、`test/group-statistics.integration.spec.ts`、`test/group-leaderboard.spec.ts`、`test/group-leaderboard-projected.integration.spec.ts`、`test/global-leaderboard.integration.spec.ts`、`test/global-leaderboard.api.e2e.spec.ts`、`test/summary.integration.spec.ts`、`test/summary.api.e2e.spec.ts` |
| 历史条件：已覆盖 | **完成事实**：自愿计划；删恢回写；rebuild 幂等；圈投影与漂移修复；分类过滤；必做退休。**聚合/查询**：删恢/补卡/作废回滚；校准；缺日 vs 完成日；按角色隐私；API 鉴权参数。**榜**：圈周/月投影与权限；可发现访客最小字段；全站 opt-in 与并列；竞赛名次。**摘要**：创建者范围；生命周期回滚。**HTTP（P5）**：`GET /plans/:id/completion`；`completion-leaderboard?scopeType=PLAN`；缺 `scopeId`/跨圈 plan 404；退圈后本人 completion/榜 404 且榜去掉 LEFT；解散后 OWNER 亦 404；现行：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。 |
| 历史条件：缺口 | 投影周月 DST 边界；补卡计入/排除在圈榜 vs 全站一致性；`targetCheckinCompletedDays` vs 日历完成对齐；空圈/单人分页边界；现行：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。 |

---

## 3. 缺口优先级 backlog（点名后写测）

勾选仅作会话进度；写测完成时在批注中写证据命令。

| 优先级 | 主题 | 建议落点 | 用例类型 | 状态 |
| --- | --- | --- | --- | --- |
| **P0** | 活动仅天数：HTTP 拒收起止/频率；缺天数 400；`endAt` 精确推导；历史 WEEKLY 只读；模板 create-from 必填天数；修正过期 e2e | `test/activity.api.e2e.spec.ts`、`test/activity.integration.spec.ts`、`test/template.integration.spec.ts`、`test/template.api.e2e.spec.ts`、`test/target-checkin-window.spec.ts` | 正常 / 边界 / 异常 | **已完成**（2026-12-16；`npx jest` 上述 6 套件 22/22 PASS） |
| **P1** | 计划 HTTP bind/unbind + 结束态绑定拒绝 | `test/plan.api.e2e.spec.ts` | 正常 / 异常 / 越权 | **已完成**（`npx jest test/plan.api.e2e.spec.ts --runInBand` PASS） |
| **P2** | 打卡生命周期错误路径：DELETED/VOIDED 编辑、日上限、窗外编辑 | `test/checkin-lifecycle.integration.spec.ts`、`test/checkin.api.e2e.spec.ts` | 异常 / 边界 | **已完成**（2026-12-16；`npx jest test/checkin.api.e2e.spec.ts test/checkin-lifecycle.integration.spec.ts --runInBand` 10/10 PASS） |
| 历史条件：**P3** | 补卡 REJECTED/过期/配额/配置中途变更 | `test/makeup.integration.spec.ts`、`test/makeup.api.e2e.spec.ts` | 正常 / 异常 / 边界 | **已完成**（2026-12-16；`npx jest test/makeup.api.e2e.spec.ts test/makeup.integration.spec.ts --runInBand` 9/9 PASS）；现行：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。 |
| **P4** | Auth HTTP e2e：refresh/logout/会话失效信封 | 新建或扩 `test/auth.api.e2e.spec.ts` | 正常 / 异常 | **已完成**（2026-12-16；`npx jest test/auth.api.e2e.spec.ts --runInBand` 4/4 PASS） |
| **P5** | 计划维度完成/榜 HTTP；解散/退圈后一致性 | completion / group-leaderboard 相关 spec | 正常 / 异常 | **已完成**（2026-12-16；`npx jest test/completion.api.e2e.spec.ts --runInBand` 3/3 PASS） |

**默认建议首批：P0**（对齐近期「活动仅保留活动天数」产品变更，且存在过期 e2e 风险）。

---

## 4. 非目标

- 本文件交付不等于开始写测；需会话中点名批次（如「做 P0」）
- 不扩 books / staff / help / export / 通知全量（模板仅在 P0 与活动天数交叉）
- 不以全仓 `npm test` 或覆盖率阈值作为本矩阵验收

---

## 5. 下步

回复批次编号或主题即可开工，例如：

- `做 P0`
- `做计划 bind`
- `做 P0+P1`

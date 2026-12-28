# M16-QA-01 汇合设计与本机回归计划（2026-11-19）


任务依据：`docx/EasyHe-任务卡.md` M16-QA-01；决策 [`m16-pm-01-open-to-members-decisions-20261119.md`](m16-pm-01-open-to-members-decisions-20261119.md)；BE：`m16-be-01-*` / `m16-be-02-*`；FE：`wechat-miniprogram/docs/M16-FE-0{1,2,3}-integration.md`；对照 [`m13-qa-01-regression-plan-20261119.md`](m13-qa-01-regression-plan-20261119.md)、[`m14-qa-01-regression-plan-20261119.md`](m14-qa-01-regression-plan-20261119.md)。

用户指令：「领取 M16-QA-01」。

当时状态（2026-11-19）：**Developing（汇合设计已落盘；本机 L0–L3 已复跑）**。
本轮结论：**本机有条件通过（L0 + L1 12/12 + L2 m16 helpers 2/2 + L3 integrate:m16 16/16）**；**不得 Accepted**（真机 L5 未做；L6 PM 未签；M12–M15 QA 正式门禁未清）。

---

## 1. 领取依据（对照现状）

| 卡 | 任务卡状态 | 本轮 |
| --- | --- | --- |
| M16-PM-01 | Review 有条件冻结 | 口径真源（UAT 1–13） |
| M16-BE-01 | Integrated（本机有条件） | 纳入汇合 |
| M16-BE-02 | Integrated（本机有条件） | 纳入汇合（摘要 + 关模式提醒候选） |
| M16-FE-01/02/03 | Integrated 本机 10+10+6 | 须复跑 `integrate:m16` |
| M13-QA-01 | Developing / 不通过 | **正式门禁未清**；本卡只签 `openToMembers=false` 全量，不代替 M13 Accepted |
| M14/M15 QA | Developing / Backlog | 累加抽样；M15 live 真机仍归 M15-QA |

选择本卡：用户点名领取；M16 开发面本机已齐，缺汇合包、门禁分层与真机签收。

---

## 2. 范围与非目标

### 2.1 必须覆盖

| 域 | 实现锚点 | QA 焦点 |
| --- | --- | --- |
| 参与开关字段 | `open_to_members`；Create/Update/详情/列表 | 缺省 true；个人强制 false；发布后可切换 |
| 历史条件：提交门槛 | CHECKIN / SIGNIN / 补卡 | 开：圈成员直提+入成员；关：`ACTIVITY_MEMBERSHIP_REQUIRED`；邀请后可提；现行：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。 签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |
| `canSubmit` / 文案 | 详情、空态、邀请前置提示 | 与真实提交一致；不误导「先加入圈子」 |
| 摘要标签 | 活动列表 / 圈任务 / 计划任务 | 关→「仅受邀」；开/个人无堆标签 |
| M15 提醒候选 | Worker `scanMembers` + 发送前复核 | 关：仅活动∩圈成员；开：可圈成员；退圈 `MEMBERSHIP_INACTIVE` |
| 累加 | M2 活动邀请、M13 默认开路径、M15 stub | 抽样不回退 |

### 2.2 明确不在本卡签收

| 项 | 归属 |
| --- | --- |
| M13 真机录音/播放 Accepted | M13-QA-01 |
| M14 完成公式/榜/导出 Accepted | M14-QA-01 |
| M15 `live` 微信实发 | M15-QA-01 |
| Plan 级默认值 UI | PM R7 延期 |
| 用本机绿改写 M4/M5/M9/M6 历史不通过 | 禁止 |

---

## 3. 门禁分层（L0–L6）

| 层 | 动作 | 通过标准 |
| --- | --- | --- |
| L0 | `npm run db:migrate:status`（含 M16 `open_to_members`） | up to date；DB 宿主机可达 |
| L1 | `open-to-members.integration` + `notification.worker.integration` | 5/5 + 7/7 |
| L2 | `cd wechat-miniprogram && npm run check`（或至少 `tests/m16-open-to-members.spec.cjs`） | 绿 |
| L3 | `npm run integrate:m16`（≡ FE-01/02 10/10 + FE-03 6/6） | 16/16 |
| L4 | 权限/IDOR：非成员任务 404；非创建者改开关拒绝；关模式越权提交 | 矩阵绿 |
| L5 | 真机：开/关创建、直提、邀请加入、空态 CTA、列表标签 | 设备+版本+证据 |
| L6 | PM：UAT 1–13 + P0/P1=0 签字 | **Accepted 唯一出口** |

**本机有条件** = L0–L4（L2 可记 typecheck 环境债为 P2）。  
**Accepted** = L0–L6，且不宣称上游里程碑 Accepted。

---

## 4. 用例矩阵（对齐 PM UAT 1–13）

| ID | 场景 | 期望 | 证据锚 |
| --- | --- | --- | --- |
| U1 | 新建群组不传字段 | 持久化 `true`；圈成员可直提 | jest + FE-01 |
| U2 | 新建显式 `false` | 仅圈成员 → `ACTIVITY_MEMBERSHIP_REQUIRED`；邀请后可提 | jest + FE-01/02 |
| U3 | 个人活动 | 无开关 UI；传字段不影响门槛 | jest + FE |
| U4 | 存量迁移后旧群组任务 | 与迁移前 M13 直提一致 | 迁移 + 抽样 |
| U5 | 已发布开→关 | 未入活动圈成员 `canSubmit=false` / 403；已是活动成员仍可 | jest + FE |
| U6 | 关→开 | 未入活动圈成员可直提 | jest + FE |
| 历史条件：U7 | SIGNIN 同闸 | 开可入成员；关非活动成员不可 | jest；现行：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |
| 历史条件：U8 | 补卡同闸 | 与 R3 一致 | jest；现行：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。 |
| U9 | `allowViewOthers` 正交 | 不影响开模式可提交 | 抽样 |
| U10 | M15 关模式提醒 | 不发给仅圈非活动成员；发送前复核 | worker 7/7 |
| U11 | 非创建者改开关 | 拒绝 | jest/HTTP |
| U12 | 详情/列表字段一致 | `openToMembers`/`canSubmit` 与提交一致 | FE-01/02/03 |
| U13 | FE 文案/CTA | 关模式「仅受邀」+ 管理端邀请；错误码不误导 | FE-02/03 + 真机 |

### 累加抽样（最低）

| ID | 路径 | 期望 |
| --- | --- | --- |
| A1 | M2 活动邀请加入 | 关模式邀请后 ACTIVE 可打卡 |
| A2 | M13 默认开路径 | 标题/动态在开模式下仍可用（不宣称 M13 Accepted） |
| A3 | M15 stub / sandbox | 关模式候选收窄可观测；≠ live |

---

## 5. 执行记录（领取当轮 2026-11-19）

| 层 | 命令/动作 | 结果 |
| --- | --- | --- |
| L0 | `db:migrate:status`；API `health/ready` | **PASS**（75 migrations up to date；postgres/redis up） |
| L1 | `open-to-members.integration` + `notification.worker.integration` | **12/12 PASS**（5+7） |
| L2 | `node tests/m16-open-to-members.spec.cjs` | **2/2 PASS**（全量 `npm run check` 本轮未重跑） |
| L3 | `npm run integrate:m16` | **16/16 PASS**（FE-01/02 10/10 + FE-03 6/6） |
| L4 | 越权矩阵 | 本轮以集成断言为准（关模式 403/邀请后可提/非创建者等）；专项 IDOR 脚本未单开 |
| L5 | 真机 | **未做** |
| L6 | PM 签收 | **未做** → **不可 Accepted** |

---

## 6. 签收口径

- 本卡领取后状态：**Developing**。
- 本机 L0–L3 全绿可标「本机有条件」；**仍 ≠ Accepted**。
- Accepted 仅在 L5 真机 + L6 PM 且 P0/P1=0 之后。

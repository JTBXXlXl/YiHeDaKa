# M13-QA-01 汇合设计与本机回归计划（2026-11-19）


任务依据：`docx/EasyHe-任务卡.md` M13-QA-01；决策 [`m13-pm-01-diary-feed-decisions-20261118.md`](m13-pm-01-diary-feed-decisions-20261118.md)；后端分项 [`m13-qa-01-backend-readiness-20261118.md`](m13-qa-01-backend-readiness-20261118.md)；本机扫收 [`qa-local-acceptance-sweep-20261118.md`](qa-local-acceptance-sweep-20261118.md)；FE 联调 `wechat-miniprogram/docs/M13-FE-0{1,2,3}-integration.md`。

用户指令：「领取下一个 QA 任务卡并根据项目现有实际情况设计」。

当时状态（2026-11-19）：**Developing（有条件汇合设计已落盘）**。
结论预置：**本机可自动化门禁有条件通过候选**；**不得**标 Accepted（缺真机录音/播放证据；M12-QA 未签收；M16 参与门槛修订未纳入本卡正式签收）。

---

## 1. 为何领本卡（对照现状）

| 候选 QA | 状态 | 是否本轮领取 |
| --- | --- | --- |
| M12-QA-01 | Developing（本机 FE 37/37；待真机/PM） | 否（已在途，续跑真机即可） |
| **M13-QA-01** | 原 Backlog；FE-01～03 本机 Integrated；BE Self Test | **是** |
| M14/M15/M16/M6 QA | Backlog；或下游未齐 | 否 |

选择依据：日历 M12→M13；M13 全部开发卡已达 Self Test / Integrated；2026-11-18 后端分项 readiness 仍写「待 FE」，现已过期，需整卡重新设计汇合包。

前置现实：

- `M12-QA-01` **未** Accepted → 本卡正式门禁仍挂「有条件」。
- M13-PM「群组一律 ACTIVE 圈成员直提」已被 **M16 `openToMembers`** 修订：默认 `true` 路径 = M13 基线；`false` 路径归 **M16-QA-01**，本卡只做 **默认开** 与兼容抽样，不宣称关模式签收。
- 真机录音/播放、断网手工、设备证据仍缺 → 与 M9/M11 同类阻塞。

---

## 2. 范围与非目标

### 2.1 本卡必须覆盖（M13 增量）

1. 打卡标题：必填 1–40、与正文分离、旧数据占位「打卡」、编辑新版本、幂等含标题、导出 TITLE 列。  
2. 今日 / 动态：活动时区业务日、排序 `submittedAt DESC,id DESC`、分页、删/作废过滤、摘要字段。  
当时决策/实现记录：3. 互看：`allowViewOthers` 开→ACTIVE 圈成员互看；关→普通成员仅己；OWNER/ADMIN 管理看不依赖开关。

现行 ACTIVE 圈成员共享有效未屏蔽圈记录，不再受 allowViewOthers 限制；个人活动仍按其互看规则。

4. 参与（M13 基线 / M16 默认开）：ACTIVE 圈成员可直提，首次幂等入活动成员；禁用/非成员拒绝。  
5. 赞 / 评 / 圈主点评：幂等、软删、不改写原打卡；退圈/删作废后禁互动；跨圈 ID 404。  
6. 音频：当前版本短期 URL；旧版本不可申；离圈撤权；列表不泄永久 URL。  
7. 累加抽样：M4 提交/版本/删恢、M3 文件鉴权、M9 录音绑定、M11 管理查看与 M13 互看边界、M12 计划下任务动态不串圈。

### 2.2 明确不在本卡签收

| 项 | 归属 |
| --- | --- |
| `openToMembers=false` 全量正反例、错误码 `ACTIVITY_MEMBERSHIP_REQUIRED` | M16-QA-01 |
| 完成公式 / 新榜 / 管理台统计 | M14-QA-01 |
| 任务未打卡提醒实发 | M15-QA-01 |
| 个人提醒/催办/举报 | M6-QA-01 |
| M12 真机资料上传签收 | M12-QA-01 |
| 把本机绿改写为里程碑 Accepted | 禁止 |

---

## 3. 环境与门禁分层

| 层 | 命令 / 动作 | 通过标准 | 当前预期 |
| --- | --- | --- | --- |
| L0 迁移 | `npx prisma migrate status` | up to date | 以本轮执行为准 |
| L1 BE 单测+集成 | `cd backend && npm test` | 全绿；含 feed/interaction/audio | 历史 83/277 级 |
| L2 FE 静态 | `cd wechat-miniprogram && npm run check` | typecheck + 单测绿 | 历史 40/171 级 |
| L3 FE HTTP 联调 | `integrate:m13-fe-01`～`03` | 9+10+10 | 2026-11-18 已绿；本轮重跑 |
| L4 权限/IDOR 抽检 | 见 §4 矩阵手动或脚本 | 跨圈/禁用/非成员 404；无存在性差异泄露优先 | 后端集成已有；FE 抽检 |
| L5 真机 | 录音提交、列表播放/暂停/进度/切条停、离页停 | 设备+微信版本+requestId+录屏 | **未执行 → 阻断 Accepted** |
| L6 PM 签收 | P0/P1=0 + 本报告 + 真机证据 | 签收栏签字 | 未到 |

**有条件通过本机门禁** = L0–L4 绿且已知缺陷仅 P2 有主责。  
**Accepted** = L0–L6 全满足，且不改写 M12/M9 等历史「不通过」。

---

## 4. 用例矩阵（可执行）

### 4.1 标题与提交（BE-01 / FE-01）

| ID | 场景 | 期望 | 证据源 |
| --- | --- | --- | --- |
| T1 | CHECKIN 无 title / 空 / >40 | 校验失败，明确文案 | 单测 + integrate:m13-fe-01 |
| T2 | 合法标题+图文心得提交 | 成功；详情/历史见标题 | 同上 |
| T3 | 同幂等键改标题再提 | 冲突或按既有幂等策略；不双写 | BE |
| T4 | 编辑改标题 | 新版本；旧版本标题不变 | BE + FE |
| T5 | 旧无标题记录 | 列表「打卡」；可读 | BE + FE |
| 历史条件：T6 | SIGNIN | 不受标题约束 | BE；现行：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |
| T7 | 断网失败后重试 | 草稿保留标题；不重复成功单 | FE 手工 / 真机 |

### 4.2 今日 / 动态（BE-02 / FE-02）

| ID | 场景 | 期望 | 证据源 |
| --- | --- | --- | --- |
| F1 | 今日仅当日 VALID | 跨日切前台重拉 | integrate:m13-fe-02 |
| F2 | 动态分页稳定序 | 不重不漏 | BE feed 集成 |
| F3 | 删/作废 | 不出现在 feed；恢复后按权限回 | BE |
| F4 | 非成员 / 跨圈 activityId | 404，不可枚举 | BE |
| F5 | 音频摘要与播放申领 | 短期 URL；过期失效 | BE audio + 真机 L5 |

### 4.3 互看与参与（R3 + M16 默认开）

| ID | 场景 | 期望 | 证据源 |
| --- | --- | --- | --- |
| P1 | 圈 ACTIVE + `openToMembers=true`（默认）直提 | 成功并幂等入活动成员 | BE + FE |
| P2 | 禁用圈成员 | 提交/读动态 404 | BE |
| P3 | `allowViewOthers=false` | 成员只见己；OWNER/ADMIN 仍可管理看 | BE + FE-03 |
| 历史规则：P4 | `allowViewOthers=true` | 成员互见 ACTIVE 圈内日记 | BE + FE；现行 ACTIVE 圈成员共享有效未屏蔽圈记录，不再受 allowViewOthers 限制；个人活动仍按其互看规则。 |
| P5 | `openToMembers=false` | **本卡仅冒烟记录实际行为**；正式正反例 → M16-QA | 可选抽样 |

### 4.4 互动（BE-03 / FE-03）

| ID | 场景 | 期望 | 证据源 |
| --- | --- | --- | --- |
| I1 | 点赞连点 | 幂等；计数不飞 | integrate:m13-fe-03 |
| I2 | 评论创建/软删 | 原打卡正文不变 | BE + FE |
| I3 | 点评仅 OWNER/ADMIN | MEMBER 无入口或 403 | FE-03 + BE |
| I4 | 记录已删/作废后赞评 | 拒绝 | BE |
| I5 | 退圈后互动 | 拒绝；历史展示按既有 | BE |
| I6 | 跨圈 submissionId | 404 | BE |
| I7 | FE 失败回滚 | 无虚假成功态 | FE-03 |

### 4.5 累加回归抽样（最低集）

| ID | 路径 | 期望 |
| --- | --- | --- |
| R1 | M4 删→恢→feed | 恢复后可见可互动（权限内） |
| R2 | M3 非成员文件 URL | 不可下载 |
| R3 | M9 绑书+录音提交 | 标题+音频同时可见摘要 |
| R4 | M11 管理播放 vs 互看关 | 管理可播；普通成员互看关不可见他人 |
| R5 | M12 两计划各一任务 | 动态按 activity 隔离，不串计划 |

---

## 5. 缺陷定级（沿用门禁）

- **P0**：越权见他人日记/录音、丢提交、永久 URL 泄露、跨圈枚举成功。  
- **P1**：今日口径错日、互动改写打卡正文、点评权限洞、播放地址不过期。  
- **P2**：模糊时间文案、空态文案、非核心 UI。  

P0/P1 未清零 → 不可 PM 签收 Accepted。

---

## 6. 本轮执行清单与结果

> 执行日：2026-11-19。认领时按**项目现况**实测回填。

| 步骤 | 命令 | 结果 |
| --- | --- | --- |
| 6.1 | `docker compose ps` + `npx prisma migrate status` | 容器 `postgres`/`redis` **healthy**（映射 `55434`/`56380`）；**宿主机 Prisma P1001 连不上 `localhost:55434`**（容器内 `pg_isready` 正常）→ L0 **阻断** |
| 6.2 | `backend`: `npm test` | **未跑**（依赖可达 DB） |
| 6.3 | `wechat-miniprogram`: `npm run check` | **失败**（typecheck exit 2）：`config/env.ts` `localApiOverride` 被推成 `never`；`completion-leaderboard` `heroSub` 模板串类型过窄；`group-create` `visibility: string` 不满足联合类型。单测未进入 |
| 6.4 | `integrate:m13-fe-01`～`03` | **未跑**：API `127.0.0.1:3000` 不可达；且 L2 已红 |
| 6.5 | 真机 L5 | **未执行** |
| 6.6 | PM 签收 | **不可签 Accepted** |

### 6.A 历史仍有效的正向证据（不替代本轮重跑）

| 证据 | 日期 | 说明 |
| --- | --- | --- |
| BE 全量 83 suites / 277 tests；M13 feed/interaction/audio 集成 | 2026-11-18 扫收 / readiness | 本轮因 DB 端口不可达未能复验 |
| `integrate:m13-fe-01/02/03` = 9+10+10 | 2026-11-18 | 本轮未复验 |
| FE `check` 40/171 | 2026-11-18 | **本轮已退化**（见 6.3） |

### 6.B 本轮新发现（须跟踪，不全改写为 M13 功能 P0）

| 编号 | 问题 | 建议定级 | 建议处理 |
| --- | --- | --- | --- |
| N1 | 宿主机无法访问 Docker 映射 Postgres `55434` | 环境 P1（阻断本机 QA） | 修 Docker Desktop / 端口发布或改用 `host.docker.internal` 可达配置后重跑 L0–L2 |
| N2 | 小程序 `npm run check` typecheck 失败（env / leaderboard / group-create） | 回归 P1（阻断 FE 门禁） | FE 热修类型后再跑 check；与 M13 功能无直接耦合但挡汇合 |
| N3 | 本地 API 未监听 3000 | 环境 | 修 DB 后 `npm run start:dev`（或既有启动脚本）再跑 integrate |

已知历史债（不本卡清零、须跟踪）：

历史实现说明：1. `integrate:m4-fe-05` 补卡 title、Export Worker、`m9-fe-03` 音频脱敏、隔离迁移 `plan_rule_versions`（见扫收文档）。

现行对应行为：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。

2. M1/M4/M5/M9/M11 QA 历史「不通过」保持不变。

---

## 7. 签收声明模板

```text
M13-QA-01（2026-11-19）
- 本机 L0–L4：□通过 / ☑本轮失败/阻断（N1 端口、N2 typecheck、API 未起）
- 真机 L5：□通过（设备____ 微信____）/ ☑未做
- P0/P1：功能侧待复验；环境/工程门禁见 N1/N2
- 结论：☑不通过（本轮无法有条件签本机门禁）/ □有条件通过本机门禁 / □Accepted
- 签字：________
```

**本轮结论：Developing + 汇合设计已就绪；执行面不通过。**  
解除「本机有条件」前必须：N1 修复且 L0–L2 复绿 → 启 API → L3/L4 重跑全绿；Accepted 另需 L5 真机与 M12 签收策略裁定。

---

## 8. 下游

- 本机 L0–L4 有条件绿后：可继续 **M14-QA-01** 设计领卡（不宣称 M13 Accepted）。  
- `openToMembers=false` 全量 → **M16-QA-01**。  
- 真机录音播放与 M9/M11 共用设备窗口，建议一次排期多里程碑补证。

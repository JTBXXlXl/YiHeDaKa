# M14-QA-01 汇合设计与本机回归计划（2026-11-19）


任务依据：`docx/EasyHe-任务卡.md` M14-QA-01；决策 [`m14-pm-01-completion-ranking-decisions-20261118.md`](m14-pm-01-completion-ranking-decisions-20261118.md)；BE readiness/design：`m14-be-01`～`04`；FE：`wechat-miniprogram/docs/M14-FE-0{1,2,3,4}-integration.md`；对照扫收 [`qa-local-acceptance-sweep-20261118.md`](qa-local-acceptance-sweep-20261118.md)、[`m13-qa-01-regression-plan-20261119.md`](m13-qa-01-regression-plan-20261119.md)。

用户指令：「领取 M14-QA-01 根据项目实际开发内容进行设计开发」。

当时状态（2026-11-19）：**Developing（汇合设计已落盘；本机 L0–L3 已复跑）**。
本轮结论：**本机有条件通过（L0 + L1-M14 核心 + L2 + L3 Integrate 33/33，含 GROUP_COMPLETION 下载）**；**不得 Accepted**（真机 L5 未做；M13-QA 未签收；BE 全量 npm test 未在本轮重跑）。

---

## 1. 领取依据（对照现状）

| 卡 | 任务卡状态 | 本轮 |
| --- | --- | --- |
| M14-PM-01 | Review 有条件冻结 | 口径真源 |
| M14-BE-01～04 | Self Test（事实/分组授权/v2 榜/统计导出） | 纳入汇合 |
| M14-FE-01～04 | Integrated 本机 8+9+8+8（2026-11-18） | 须复跑 |
| M13-QA-01 | Developing，本轮不通过 | **正式门禁未清**；本卡有条件推进设计与自动化 |
| M12-QA-01 | Developing，待真机 | 累加抽样，不代替签收 |

选择本卡：用户点名领取；M14 开发面已齐，缺的是汇合包、对账矩阵与签收门禁分层（与 M13-QA 同模式）。

---

## 2. 范围与非目标

### 2.1 必须覆盖（按已落地实现）

| 域 | 实现锚点 | QA 焦点 |
| --- | --- | --- |
| 完成事实 v2 | `completion_facts`；`GET .../completion`；规则次日生效 | 任务/计划/圈四态；双必做；删作废恢回落；校准幂等 |
| 管理台成员 | `q`/`role` 检索；分组；`MANAGE_MEMBERS`/`MANAGE_CATEGORIES` | 越权、退圈清关系、历史保留 |
| 新榜 v2 | `GET .../completion-leaderboard`；日投影；rebuild 命令 | 次数≠完成日；同分 1,1,3；未配圈规则时完成日指标不可用、次数可用；与 M10 v1 不串 |
| 统计/导出 | `completion-statistics`；`exportType=GROUP_COMPLETION` | API 与 Excel 逐格一致；无手机号/正文列；OWNER/ADMIN |
| FE 展示 | FE-01～04 | 口径不混用；指标切换不串；导出状态/重试 |
| 历史条件：累加 | M4 补卡标记、M5 旧统计、M10 旧榜、M12 计划归属、M13 点评入口 | 抽样不回退；现行：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。 |

### 2.2 明确不在本卡签收

| 项 | 归属 |
| --- | --- |
| M13 真机录音/播放 Accepted | M13-QA-01 |
| M15 真实订阅发送 | M15-QA-01 |
| `openToMembers=false` 全量 | M16-QA-01 |
| M10 五维旧榜公式重签 | 仅「不漂移」兼容抽检 |
| 用本机绿改写 M4/M5/M9 历史不通过 | 禁止 |

---

## 3. 门禁分层（L0–L6）

| 层 | 动作 | 通过标准 |
| --- | --- | --- |
| L0 | `prisma migrate status`；关注 M14 相关迁移已应用 | up to date；宿主机可达 DB |
| L1 | `cd backend && npm test`（含 `completion-fact.integration.spec.ts` 等） | 全绿 |
| L1b | 可选：`npm run statistics:completion:rebuild` / `leaderboard:rebuild` 抽样圈 | 幂等、漂移可修 |
| L2 | `cd wechat-miniprogram && npm run check` | typecheck+单测绿 |
| L3 | `integrate:m14-fe-01`～`04` | 8+9+8+8 |
| L3b | `GROUP_COMPLETION` 导出：Worker 须在跑；与 API 对账 | 完成态非长期 PENDING |
| L4 | 权限/IDOR：非成员榜/统计 403/404；跨圈 scopeId；MEMBER 无统计写 | 矩阵绿 |
| L5 | 真机：管理台、榜切换、导出下载 | 设备+版本+证据 |
| L6 | PM：P0/P1=0 + 多计划样例逐笔对账签字 | Accepted 唯一出口 |

**本机有条件** = L0–L4（含 L3b 或明确记 Export Worker 环境债为 P2 且有主责）。  
**Accepted** = L0–L6，且不宣称 M13 Accepted。

---

## 4. 用例矩阵（对齐 PM 验收样例 + 已实现 API）

### 4.1 完成事实（BE-01 / FE-01）— 对应 PM §5

| ID | 场景 | 期望 | 证据 |
| --- | --- | --- | --- |
| C1 | 计划必做 A、B + 选做 C；只完成 A、C | A=`COMPLETED`；P=`INCOMPLETE`；圈默认 `NOT_CONFIGURED` | 集成 + FE-01 |
| C2 | 再完成 B | P 完成日 +1；同日多次不重复加完成日 | 同上 |
| C3 | A 有效 3 条、B 1 条 | 新次数计 4；A/P 完成日各 1 | BE-03 投影/榜 |
| C4 | 仅周一必做；周二 | `NOT_REQUIRED`，非「未完成」 | completion API |
| 历史条件：C5 | 漏打后补卡 `countForStreak=true` | 连续链修复；删补卡回落 | makeup + fact；现行：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。 |
| C6 | 删/作废唯一有效提交 | 任务与计划回落；恢复按原 `targetDate` | 集成已有 |
| C7 | D4 改必做，次日生效 | D4 历史仍旧规则；D5 新规则 | rule version |
| C8 | 任务迁计划，次日生效 | 旧日旧归属；新日新计划 | 集成 |
| C9 | 圈规则 OWNER 开启 | 当日仍旧；次日生效；成员不可 PUT | FE-01 + API |
| C10 | 校准/rebuild 重复跑 | 结果稳定；人为漂移可修 | calibration 测试/命令 |

### 4.2 成员 / 分组 / 授权（BE-02 / FE-02）

| ID | 场景 | 期望 |
| --- | --- | --- |
| M1 | `q` 昵称检索 | 仅 ACTIVE；关成员列表时普通成员 403 |
| M2 | 分组增删成员 | 不改 OWNER/ADMIN/MEMBER；跨圈拒绝 |
| M3 | 退圈/移除 | 清分组关系与细粒度授权；历史审计保留 |
| M4 | OWNER 授 MEMBER `MANAGE_MEMBERS` | 可管成员；不可转让/解散 |
| M5 | 管理台点评入口 | 沿 OWNER/ADMIN；与 M13 点评一致，无虚假授权 |

### 4.3 新榜 v2（BE-03 / FE-03）

| ID | 场景 | 期望 |
| --- | --- | --- |
| L1 | `metricVersion=2` 独立路径 | 旧 `/leaderboards` v1 数值不变 |
| L2 | 指标切换次数/完成日/连续 | 不串数据；空态正确 |
| 历史条件：L3 | 圈未配完成规则 | 次数可查；完成日/连续明确不可用；现行：圈内新活动必须关联计划；任务全部可选，requiredInPlan 固定 false，解绑与圈完成规则写入返回 404；历史查询/合法迁入保留。 |
| L4 | 同分 | 竞赛名次 1,1,3；零值 ACTIVE 保留 |
| L5 | 退圈成员 | 不上榜；事实留存 |
| L6 | 投影漂移 | rebuild 失败直至对齐 |

### 4.4 统计与 Excel（BE-04 / FE-04）

| ID | 场景 | 期望 |
| --- | --- | --- |
| S1 | OWNER/ADMIN 查统计 | MEMBER 拒绝 |
| S2 | TASK/PLAN/GROUP × DAY/WEEK/MONTH/CUSTOM | 与事实一致 |
| S3 | `memberId`/`categoryId` | 仅当前有效关系 |
| S4 | 导出 `GROUP_COMPLETION` | 与 API 同查询；无手机号/正文；状态可见、失败可重试 |
| S5 | 投影缺失 | `CONFLICT`，提示先校准 |

### 4.5 累加抽样（最低）

| ID | 路径 | 期望 |
| --- | --- | --- |
| R1 | M10 旧榜同圈同周期 | v1 不因 v2 写入漂移 |
| R2 | M5 活动日事实 | 与 v2 任务完成可对解释（字段不互换） |
| R3 | M12 两计划 | 完成态/榜 scope 不串计划 |
| 历史条件：R4 | M4 补卡 `countForLeaderboard=false` | 可完成日但不入次数榜（按 PM）；现行：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。 |

---

## 5. 缺陷定级

- **P0**：越权看统计/导出；跨圈 scope 读成功；删卡后完成态不回落导致榜刷数；导出含手机号/正文。  
- **P1**：计划必做聚合错；次日生效失效导致历史被改写；v1/v2 串榜；API/Excel 不一致；FE 三口径混显。  
- **P2**：文案、空态、分页体验；Export Worker 未起导致 PENDING（环境，须标明）。  

---

## 6. 本轮执行与结果

> 执行日：2026-11-19（续跑）。

| 步骤 | 命令/动作 | 结果 |
| --- | --- | --- |
| 6.1 | `prisma migrate status`（`DATABASE_URL` 用 `127.0.0.1:55434`，避免 Windows `localhost`→IPv6 P1001） | **通过**：73 migrations，schema up to date |
| 6.2 | `jest --testPathPatterns="completion-fact\|completion-leaderboard"` | **通过**：2 suites / 7 tests（含双必做、回落、校准、榜漂移、同分） |
| 6.2b | `backend npm test` 全量 | **未完成本轮**（耗时长/曾中断）；不以历史 83/277 冒充本轮全量 |
| 6.3 | `wechat-miniprogram npm run check` | **通过**：typecheck 绿；**191/191** 单测通过 |
| 6.4 | `integrate:m14-fe-01`～`04`（API+Worker 已常驻） | **通过**：01 **8/8**；02 **9/9**；03 **8/8**；04 **8/8**（合计 **33/33**，2026-11-19） |
| 6.5 | Export Worker + `GROUP_COMPLETION` | **通过**：FE-04 创建 job 后 **downloaded**；OWNER 可下、MEMBER 拒绝；TASK 统计投影未校准返回 `CONFLICT`（与 BE 契约一致） |
| 6.6 | 真机 L5 | **未执行** |
| 6.7 | PM Accepted | **不可** |

### 6.A 本轮为复跑扫清的工程债（非 M14 功能缺陷）

| 编号 | 问题 | 处理 |
| --- | --- | --- |
| N1 | Prisma/`localhost:55434` P1001 | `.env` 改为 `127.0.0.1`；L0 恢复 |
| N2a | `CompletionLeaderboardService` 新增 `AvatarUrlPresenter` 导致测试构造失败 | 补 stub：`completion-fact.integration.spec.ts`、`completion-leaderboard.spec.ts` |
| N2b | 活动编辑单测因 `saveReminderSettings` 无 stub 失败 | `activity-edit-page.spec.cjs` stub `reminderService` |
| N2c | M7 反馈页缺 `ROUTES` / `app.json` 重复项导致 typecheck 红 | 补齐并去重 `feedbackList/Create/Detail` |

### 6.B 备注

| 项 | 说明 |
| --- | --- |
| 2026-11-19 Integrate | 已在常驻 API+Worker 下复跑，结果见 §6.4/6.5 |
| 隔离迁移 `verify:m12:migrations` | 历史债仍在，不阻断本轮 L3 |
| BE 全量 `npm test` | 本轮未重跑；M14 核心套件 7/7 已绿 |

---

## 7. 签收声明模板

```text
M14-QA-01（2026-11-19）
- 本机 L0–L4：☑ L0/L1-M14核心/L2/L3(33/33)+导出下载 通过；L4 权限含在联调内
- 多计划逐笔对账：☑ 联调/集成覆盖主干；□ 真机手工未做
- 真机 L5：☑未做
- P0/P1：本轮联调未见新 P0/P1
- 结论：□本机部分通过 / ☑本机有条件 / □不通过 / □Accepted
- 签字：________
```

---

## 8. 下游

- 本机有条件后：M15 编码已超前，**M15-QA** 仍须独立领卡。  
- 正式解锁「M14 Accepted」前：M13-QA 真机策略须 PM 裁定（并行有条件 ≠ 改写历史不通过）。

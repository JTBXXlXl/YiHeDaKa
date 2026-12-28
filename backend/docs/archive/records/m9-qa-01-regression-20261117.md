# M9-QA-01 里程碑汇合与累加回归（2026-11-17）


当时状态（2026-11-17）：**不通过（不可全量签收）**。本轮已核对 M9 全卡交付物，并执行本机后端全量单测、M9 FE 联调、M4/M5 累加联调与 M9 迁移校验。按任务卡门禁，**真机录音证据缺失**，不得宣称 M9 里程碑 Accepted，也不得据此放开全量 `M10-BE-01` / `M11` 音频半段。

授权说明：用户指令「领取 M9-QA-01」。本文件为 QA 回归证据与签收建议，非正式“已签收”。

## 1. 环境与构建

| 项 | 值 |
| --- | --- |
| 日期 | 2026-11-17 |
| API | 本机已运行 `127.0.0.1:3000`；`health/ready` → postgres/redis **up** |
| Worker | 本轮补启 `start:worker:dev`（导出轮询复测需要） |
| Postgres / Redis | Docker healthy（55434 / 56380） |
| 迁移 | `prisma migrate status` → **35/35** 已部署 |
| 存储 | `COS_MODE=local`；真实腾讯云 COS **未**联调 |
| 产品口径 | [m9-pm-01](m9-pm-01-book-audio-decisions.md) 有条件冻结；[m9-pm-02](m9-pm-02-book-audio-ux-decisions.md) 有条件冻结并 PM 正式签收 |

## 2. M9 任务卡盘点

| 卡 | 代码/文档交付 | 本机联调/自动化 | 真机/正式签收 |
| --- | --- | --- | --- |
| M9-PM-01 | `m9-pm-01-book-audio-decisions.md` | 规则可对账 | 有条件冻结（非里程碑签收） |
| M9-PM-02 | `m9-pm-02-book-audio-ux-decisions.md` | 文案/状态机可测 | PM 正式有条件签收 |
| 历史条件：M9-BE-01 | Book/书架/绑书 + local-acceptance | 集成/E2E 含于全量套件；见 §3 | 待联调 / 无里程碑签收；现行：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。 |
| M9-BE-02 | AUDIO 上传/时长/access + local-acceptance | 音频专项含于全量套件 | 真机 MIME 清单未冻 |
| 历史条件：M9-BE-03 | contentRule.audio / bookId / 错误码 + local-acceptance | 含于全量套件 + FE-02 | 待真机；现行：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。 |
| M9-BE-04 | 历史音频摘要 + local-acceptance | 含于全量套件 + FE-03 | 待真机播放 |
| 历史条件：M9-FE-01 | 书本/书架/绑书页 | `integrate:m9-fe-01` **7/7** | 开发者工具手工未做；现行：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。 |
| M9-FE-02 | 录音提交 | `integrate:m9-fe-02` **9/9**（合成 M4A，非麦克风） | **真机 RecorderManager 未做** |
| M9-FE-03 | 历史播放器 | `integrate:m9-fe-03` **10/10** | **真机播放未做** |

前置：`M5-QA-01` 仍为不通过；增量计划允许在有条件前提下推进 M9，**不**等同 M5/M9 全量通过。

## 3. 本轮实际执行证据

### 后端

- `npm test -- --runInBand --silent`：**59 套 / 213 项通过**（含 `checkin-audio`、`book`、`upload`、`checkin-history`、统计、导出等）。
- `npm run db:migrate:status`：35 migrations up to date。
- `npm run verify:m9-be-02:migrations`：隔离空 schema 正向 + 回滚重建 **通过**。
- `npm run verify:m9-be-03:migrations`：同上 **通过**。
- `npm run verify:m9-be-01:migrations`：**失败**（见 §5 P2）：在已应用 BE-03（`checkin_submission_versions.book_id` FK）后单独执行 BE-01 `rollback.sql` 无法 DROP `books`。正向 35 条迁移可完整应用；需按 **BE-03 → BE-02 → BE-01** 逆序回滚，脚本未覆盖该顺序。
- `npm run integrate:m4-qa-01`：**23/26**（3 soft：WSS、真机 UI、M4-PM 独立 md）。
- `npm run integrate:m5-be-05`：**19/19**。

### 前端

- `npm run check`：typecheck + **102/102** 单测通过（含 M9-FE-01/02/03 helpers、隐私麦克风条款、M4/M5 累加 helpers）。
- `npm run integrate:m9-fe-01`：**7/7**。
- `npm run integrate:m9-fe-02`：**9/9**（AUDIO_REQUIRED / 时长越界 / MIME / 零绑定 / 绑书校验与合法提交）。
- `npm run integrate:m9-fe-03`：**10/10**（本人摘要与短期 URL、成员隐藏 audio、删除恢复 canPlay、旧图文 `audio:null`）。
- `npm run integrate:m5-fe-01`：**13/13**（完成日月历累加）。
- `npm run integrate:m5-fe-04`：首轮 Worker 未启时 `poll-download` **FAIL**；补启 Worker 后 **23/26**（3 soft：取消竞态、取消门控跳过、24h EXPIRED）。

### 本轮未修复代码

本卡仅汇合与证据记录；**未**改业务代码。P2 迁移回滚脚本问题记入缺陷表，建议 BE 另卡修 `verify:m9-be-01` 或文档化逆序回滚，不阻塞本机正向路径。

## 4. 验收矩阵对照（任务卡 M9-QA-01）

| 类型 | 本轮结论 |
| --- | --- |
| 历史条件：录音打卡主路径 | 本机 HTTP：合法 AUDIO+可选/必选 bookId → VALID；缺音频/越界/未绑书拒绝 — **通过（非真机）**；现行：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。 |
| 历史条件：绑书 / 书架 | FE-01 + BE 集成 — **通过（本机）**；现行：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。 |
| 历史播放 / 越权 | FE-03：本人可取短期字节；可见成员 `audio` 隐藏 + access 404 — **通过（本机 local）** |
| 幂等 | FE-02 零绑定提交幂等复用；M4-QA 打卡幂等 — **通过（本机）** |
| M4 打卡累加 | `integrate:m4-qa-01` 硬断言通过 — **通过（本机）** |
| M3 文件累加 | 上传/清理含于后端全量套件；真实 COS 未做 — **本机通过 / 云延期** |
| M5 日完成日 | `integrate:m5-fe-01` + 统计相关单测 — **通过（本机）** |
| 真机录音 | RecorderManager → 实产 MIME → 上传 → 提交 → 播放 — **缺失** |
| 决策冻结 | PM-01/PM-02 已落盘 — **满足** |
| P0/P1 | 本轮自动化范围内**未发现新增未关闭 P0/P1**；真机未测项不自动记 P0，但**阻断全量签收** |

## 5. 缺陷与定级

| 级别 | 项 | 状态 |
| --- | --- | --- |
| P2 | `verify:m9-be-01:migrations` 在后续 FK 存在时单卡回滚失败 | **待修**（正向迁移可用；需逆序回滚或改脚本） |
| P2 | 导出联调依赖 Worker；Worker 未启时 `poll-download` 超时 | **环境**（补启后通过）；非 M9 功能回归 |
| — | format/lint 历史告警、真实 COS、24h 导出过期 | 既有延期 / soft，非本轮新开 P0 |
| — | 本轮自动化范围内**无新增未关闭 P0/P1** | — |

## 6. 签收建议

**结论：不通过。**

不得声称：

- M9-QA-01 / M9 里程碑全量通过；
- 真机录音与播放已验收；
- 真实腾讯云 COS 音频链路已验收；
- 据此将全量 `M10-BE-01`（五维榜依赖 M9-QA）标为 Ready。

允许的下游状态：

- **可继续**：`M10-PM-01`（含完成日切片冻结）、`M10-SLICE-01`、`M11-SLICE-01`（图文）——按增量计划，不依赖本卡全量通过；
- **可继续本机完善**：修 P2 回滚脚本、开发者工具手工走查 M9-FE 清单；
- **不可**：宣称五维排行或圈主播放他人录音 Ready；不可把本文件当作 M9 Accepted。

建议下一动作优先：

1. 真机：RecorderManager 录音 → 上传 complete → 带/不带 bookId 提交 → 历史播放与拒绝麦克风；落 `m9-device-notes`；
2. （可选）按真机 MIME 修订 PM-01 §五白名单；
3. 修复 `verify:m9-be-01` 逆序回滚；
4. 补齐真机证据后重开一轮 M9-QA-01。

## 7. 签字栏（未签）

补充（2026-11-17）：M9-BE-01 已修复 `verify:m9-be-01:migrations` 的依赖顺序，隔离空 schema 中完整 35 条迁移按 BE-03→BE-02→BE-01 回滚并正序重建，外键恢复检查通过。上文 P2 回滚脚本缺陷已关闭；真机录音证据仍缺失，本文“不通过”结论不变。详见 [m9-be-01-local-acceptance-20261117.md](m9-be-01-local-acceptance-20261117.md)。

| 角色 | 签字 | 日期 |
| --- | --- | --- |
| PM | （待正式签收） | — |
| BE | 本机自动化与迁移正向证据已记录 | 2026-11-17 |
| FE | 本机 check + M9 FE 联调已记录 | 2026-11-17 |
| QA 汇合 | **不通过** | 2026-11-17 |

## 8. 2026-11-17 复验（最新结果）

本节更新前述 §3/§5 中已过时的测试数量与 M9-BE-01 回滚缺陷状态；原记录保留供追溯。结论仍为**不通过，阻断正式签收**。

- 后端 `npm test -- --silent`：62 套、225 项通过；`npm --ignore-scripts run lint`、`npx tsc -p tsconfig.build.json --noEmit`：通过。
- 前端 `npm run check`：TypeScript 与 102 项单测通过。
- `npm run db:migrate:status`：35 条迁移已部署；`verify:m9-be-01:migrations`、`verify:m9-be-02:migrations`、`verify:m9-be-03:migrations`：隔离空 schema 正向、回滚、重建均通过。前述 BE-01 回滚 P2 已关闭。
- 本机 HTTP：`integrate:m9-fe-01` 7/7、`integrate:m9-fe-02` 9/9、`integrate:m9-fe-03` 10/10；`integrate:m4-qa-01` 23/26（3 soft）；`integrate:m5-fe-01` 13/13；启动 Worker 后 `integrate:m5-fe-04` 26/27（1 soft：未等待 24 小时过期）。
- M9-BE-04 补验修复了活动发起人退出后仍可凭 fileId 申请 AUDIO 地址的越权边界；数据库集成用例已包含在 225 项中。详见 [M9-BE-04 验收记录](m9-be-04-local-acceptance-20261117.md)。
- `npm run format:check` 仍报 6 个本卡外既有文件的格式告警；上一轮 `npm run build` 在 Prisma generate 阶段因 Windows 查询引擎 DLL 占用报 EPERM，独立 TypeScript 检查已通过。本轮未重试完整 build。

**门禁与缺陷：**自动化覆盖范围内没有未关闭 P0/P1；真机 RecorderManager 产物、上传、打卡、历史播放和真实 COS 私有桶链路均无实测证据，属 M9-QA-01 验收阻塞，不计为“通过”。M4 的 WSS/真机 UI、M5 的 24 小时过期实时间路径为既有软门禁；全库格式告警与完整构建 EPERM 为工具链遗留问题。PM/QA 正式签收未取得。

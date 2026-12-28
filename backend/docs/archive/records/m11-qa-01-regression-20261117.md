# M11-QA-01 里程碑汇合与 M9–M11 总回归（2026-11-17）


当时状态（2026-11-17）：**不通过（不可全量签收）**。本轮已核对 M11 全卡交付物，并执行本机 M11 主路径联调、M9–M10 累加抽样与前端 `check`。按任务卡门禁，**真机录音/播放证据缺失**，且累加套件中 `integrate:m9-fe-02` 绑书路径失败，不得宣称 M11 里程碑 Accepted，也不得据此关闭增量需求 C 全量验收。

授权说明：用户指令「领取 M11-QA-01」。本文件为 QA 回归证据与签收建议，非正式“已签收”。

## 1. 环境与构建

| 项 | 值 |
| --- | --- |
| 日期 | 2026-11-17 |
| API | 本机已运行 `127.0.0.1:3000`；`health/ready` → postgres/redis **up** |
| 迁移 | `prisma migrate status` → **45/45** 已部署 |
| 存储 | `COS_MODE=local`；真实腾讯云 COS **未**联调 |
| 前端 | `wechat-miniprogram`：`npm run check` → typecheck + **112/112** 单测通过 |
| 产品口径 | [m11-pm-01-slice](m11-pm-01-slice-decisions-20261117.md)；[m11-pm-02](m11-pm-02-owner-audio-decisions-20261117.md)（用户批准建议稿，非里程碑 Accepted） |

## 2. M11 任务卡盘点

| 卡 | 代码/文档交付 | 本机联调/自动化 | 真机/正式签收 |
| --- | --- | --- | --- |
| M11-PM-01 | `m11-pm-01-slice-decisions-20261117.md` | 切片规则可对账 | 有条件冻结 |
| M11-PM-02 | `m11-pm-02-owner-audio-decisions-20261117.md` | 音频角色矩阵可对账 | 待产品正式签收 |
| M11-SLICE-01 | 列表/图文 + local-acceptance | `integrate:m11-slice-01` **7/7** | 开发者工具/真机未做 |
| M11-BE-01 | 成员打卡列表/详情 API + local-acceptance | 含于 slice / FE-01 | 待真机 |
| M11-BE-02 | 音频 access + 审计 + local-acceptance | 含于 `integrate:m11-fe-01` | 真机 MIME/播放未做 |
| M11-FE-01 | 成员记录/播放器 | `integrate:m11-fe-01` **9/9** | **真机播放未做** |
| M11-QA-01 | 本文件 | 本轮汇合 | **不通过** |

前置：`M9-QA-01` / `M10-QA-01` 仍为不通过或未正式 Accepted；`M10-QA-02` 仅本机跨作用域对账通过。增量允许有条件推进，**不**等同 M9/M10/M11 全量通过。

## 3. 本轮实际执行证据

### M11 主路径

| 命令 | 结果 |
| --- | --- |
| `npm run integrate:m11-slice-01` | **7/7**：health、建圈打卡、OWNER 列表/详情、MEMBER/outsider 拒绝 |
| `npm run integrate:m11-fe-01` | **9/9**：录音摘要、详情 `audios`、OWNER/ADMIN 短期预览字节、角色拒绝、`AUDIO_PREVIEW_GRANTED` 审计 |

### M9–M10 累加抽样（小程序脚本）

| 命令 | 结果 |
| --- | --- |
| `npm run check`（FE） | **112/112** |
| `integrate:m9-fe-01` | **8/8** |
| `integrate:m9-fe-02` | **7/9 FAIL**（见 §5） |
| `integrate:m9-fe-03` | **10/10** |
| `integrate:m9-fe-04` | **9/9** |
| `integrate:m10-slice-01` | **9/9** |
| `integrate:m10-fe-01` | **7/7** |
| `integrate:m10-fe-02` | **14/14** |

### 后端定向抽样

`npx jest --testPathPatterns="group-member-checkin|leaderboard|public-book"`：

- **通过**：`group-member-checkin`（含 api/e2e/integration）、`group-leaderboard`（含 projected）、`global-leaderboard`（api/integration）、`public-books.admin-api.e2e`
- **失败**：`public-books.integration` — 私有书按标题发现时期望 `total=0`，实得 `total=4`（库内历史同名/相似标题污染，见 §5）

本卡**未**改业务代码。

## 4. 验收矩阵对照（任务卡 M11-QA-01）

| 类型 | 本轮结论 |
| --- | --- |
| OWNER/ADMIN 成员列表与图文详情 | slice + FE-01 HTTP — **通过（本机）** |
| 录音短期播放 + 续签契约 | FE-01：access 取字节；审计无 URL — **通过（本机 local）** |
| 越权（MEMBER / outsider / 个人活动） | slice + FE-01 拒绝路径 — **通过（本机）** |
| `allowViewOthers=false` 仍可管理查看 | 契约/既有 BE-02 验收覆盖；本轮 FE-01 种子路径 — **本机可对账** |
| 排行联动抽样 | M10 slice / FE-01 / FE-02 — **通过（本机）** |
| M9 绑书+录音主路径 | FE-01/03/04 通过；**FE-02 绑书 7/9 失败** |
| 真机录音 / 圈主真机播放 | RecorderManager → 实产 MIME → 上传 → 提交 → 播放 — **缺失** |
| 真实 COS | 未联调 — **延期** |
| P0/P1=0 | **不满足**（见 §5：累加脚本失败 + 真机门禁） |

## 5. 缺陷与定级

| 级别 | 项 | 状态 |
| --- | --- | --- |
| P1 / 门禁 | 真机录音与圈主真机播放无证据 | **阻断**正式 Accepted |
| P2 | `integrate:m9-fe-02`：群活动 `POST /activities/:id/books` 返回 `RESOURCE_NOT_FOUND`；脚本创建私有书后未先 `POST /groups/:id/books` 上架，与当前 bind 规则（须在书架或公开已审书）不一致；连带无绑书时提交未触发 `BOOK_REQUIRED` | **待修脚本**（优先）；勿用 Mock 掩盖 |
| P2 / 环境 | `public-books.integration` discover 标题过滤被历史数据污染（期望 0 得 4） | 观察；HTTP `integrate:m9-fe-04` 仍 9/9 |
| — | 真实 COS、M4 WSS/真机 UI、M5 24h 导出等 | 既有延期 / soft，非本轮新开 P0 |

说明：`bound-activity` 失败根因是联调脚本未上架，**不是**本轮新发现的圈主音频 IDOR。但仍计入累加回归未全绿，不得写「P0/P1=0」。

## 6. 签收建议

**结论：不通过。**

不得声称：

- M11-QA-01 / M11 里程碑全量通过；
- 真机圈主播放他人录音已验收；
- 真实腾讯云 COS 音频链路已验收；
- M9–M11 总回归权限矩阵与绑书录音路径全绿；
- 据此关闭增量需求 C 或放开下一里程碑全量 Ready。

允许的下游状态：

- **可继续本机完善**：修复 `m9-fe-02` 上架步骤后重跑；开发者工具走查 M11-FE 清单；
- **可保留**：本机 M11 slice/FE-01、M10 圈榜/全站/个人脚本证据，供后续真机轮次对照；
- **不可**：把本文件当作 M11 Accepted；不可宣称增量需求 A/B/C 验收清单已全部勾选。

建议下一动作优先：

1. 真机：OWNER/ADMIN 成员列表 → 详情播放 aac/m4a 短期 URL → 过期续签；MEMBER 无入口；落 device notes；
2. 修 `integrate:m9-fe-02`：绑书前上架，恢复 9/9；
3. （可选）公开书集成测改用唯一标题前缀，避免库污染；
4. 真机 + 累加全绿后重开一轮 M11-QA-01。

## 7. 签字栏（未签）

| 角色 | 签字 | 日期 |
| --- | --- | --- |
| PM | （待正式签收） | — |
| BE | 本机 M11 access/审计与迁移 45 条证据已记录 | 2026-11-17 |
| FE | 本机 check + M11 FE / M9–M10 抽样已记录 | 2026-11-17 |
| QA 汇合 | **不通过** | 2026-11-17 |

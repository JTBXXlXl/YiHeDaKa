# M9-READ-QA-01 阅读器与边看边录汇合回归（2026-11-17）


历史验收原文：状态：**不通过（不可 Accepted）**。本轮已核对 `M9-READ-*` 交付物，并执行本机 BE/FE 联调与相关累加路径。按任务卡门禁，**真机同屏录音（尤其 PDF/DOC/DOCX）、真机麦克风/文件类型证据缺失**，不得宣称阅读器增量 Accepted。

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。


授权说明：用户指令「领取 M9-READ-QA-01」。本文件为 QA 回归证据与签收建议，非正式签收。

场景口径（任务卡 P/G/L/R）：

| 代号 | 含义 | 本轮本机结论 |
| --- | --- | --- |
| P | 个人书打开正文 / 空态 / 个人活动带书打卡 | 本机 HTTP **通过**；真机 UI **未测** |
| 历史条件：G | 圈书架成员可读；退出后拒绝 | BE-01 **通过**；现行：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。 |
| L | 活动绑书预填门禁（必选 / 非法书拒绝） | READ-FE-02、FE-02（修脚本后）**通过** |
| 历史条件：R | 边看边录：页内正文 + 录音提交；PDF 同屏 | 文本路径本机 **通过**；PDF 预览本机 **通过**；**真机同屏录音未测**；现行：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。 |

## 1. 环境

| 项 | 值 |
| --- | --- |
| 日期 | 2026-11-17 |
| API | `127.0.0.1:3000`；`health/ready` → postgres/redis **up** |
| 迁移 | `prisma migrate status` → **45/45** 已部署 |
| 存储 | `COS_MODE=local`；真实 COS **未**联调 |
| 产品口径 | [m9-read-pm-01](m9-read-pm-01-reader-decisions-20261117.md) 有条件冻结 |

## 2. 任务卡盘点

| 卡 | 交付 | 本机联调 | 真机/签收 |
| --- | --- | --- | --- |
| M9-READ-PM-01 | 规则冻结 md | 可对账 | 有条件冻结 |
| M9-READ-BE-01 | read + 60s access | `integrate:m9-read-be-01` **7/7**；Jest book **6/6** | ≠ Accepted |
| M9-READ-BE-02 | lastReadAt 生命周期 | `integrate:m9-read-be-02` **8/8** | ≠ Accepted |
| M9-READ-FE-01 | 入口/文本图 TXT/空态 | 依赖 FE-01 **8/8**；本卡仍标待真机 | 真机未齐 |
| 历史条件：M9-READ-FE-02 | 边看边录同页 | `integrate:m9-read-fe-02` **11/11** | 真机麦克风未做；现行：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。 |
| M9-READ-FE-03 | PDF/DOC 同屏预览图流 | `integrate:m9-read-fe-03` **8/8** | **真机同屏录音未做** |
| M9-READ-QA-01 | 本卡 | 本文件 | **不通过** |

## 3. 本轮实际执行证据

### 后端

- `npx jest test/book.integration.spec.ts --runInBand --forceExit`：**6/6 PASS**（鉴权、60s、lastReadAt 作废/删除回落）
- `npm run integrate:m9-read-be-01`：**7/7**
- `npm run integrate:m9-read-be-02`：**8/8**（打开不写 Outbox/日统计；作废回落；删除→null）
- `npm run db:migrate:status`：45 migrations up to date

本轮为恢复 Jest 编译，对 `book-preview.service.ts` 做最小类型修复（`pdfjs` 断言、`contentHashOf` 使用 `contentFileId`）；不改变预览业务口径。

### 前端 / HTTP

- `npm run check`（小程序）：typecheck + **113/113** 单测 PASS
- `npm run integrate:m9-fe-01`：**8/8**
历史验收原文：- `npm run integrate:m9-fe-02`：初轮 **7/9 FAIL**（脚本未先上架再绑书 → 404 级联）；补 `POST /groups/:id/books` 后 **9/9**

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。

- `npm run integrate:m9-fe-03`：**10/10**（本人播放、成员隐藏、删除恢复）
- `npm run integrate:m9-read-fe-02`：**11/11**
- `npm run integrate:m9-read-fe-03`：**8/8**（PDF preview 页、打开不改 lastReadAt、鉴权）
- `npm run integrate:m10-slice-01`：**9/9**（同日多条完成日=1；作废榜回落）
- `npm run integrate:m11-fe-01`：**9/9**（圈主可听；成员/局外人拒绝）

### 本轮未执行 / 证据不足

历史实现说明：- 真机 RecorderManager → 实产 MIME → 上传 → 页内边看边录

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。

- 真机 TXT / 图片页内阅读同时录音
- 真机 PDF/DOC/DOCX **同屏**录音不断（门禁禁止仅 openDocument）
- 短期地址真实等待 >60s 过期再拒绝（仅校验签发 TTL≤60s）
- 弱网上传失败中途重试的真机证据
- 真实腾讯云 COS

## 4. 验收矩阵

| 要求 | 结论 |
| --- | --- |
| P/G/L/R 主路径 | 本机 HTTP **通过**；真机 R/PDF **缺失** |
| 越权矩阵 | BE-01 + FE-03 + M11：**通过（本机）** |
| 短期地址 ≤60s | BE-01 TTL 断言 **通过**；过期后再取 **未等满 60s 实测** |
| 离开圈后拒绝 | BE-01 leave→404 **通过** |
| 录音上传失败分支 | FE-02：缺音频/时长/MIME **通过**；网络中断上传 **未测** |
| 重复提交幂等 | FE-02 零绑定幂等 **通过** |
| 同日多条 | M10-SLICE 完成日=1 **通过**；READ lastReadAt 取最新 VALID **通过** |
| 删除/作废统计回落 | BE-02 lastReadAt + M10 榜 **通过（本机）** |
| 打开正文不增榜/不改 lastReadAt | BE-02 **通过** |
| 本人历史可播 / 未授权不可取地址 | M9-FE-03 + M11-FE-01 **通过（本机 local）** |
| 真机 PDF/DOC/DOCX/TXT/图片/录音权限 | **缺失 → 阻断 Accepted** |
| P0/P1 | 自动化范围内**无未关闭产品 P0**；真机缺口阻断签收，不另记造假通过 |

## 5. 缺陷与定级

| 级别 | 项 | 状态 |
| --- | --- | --- |
| P1（工程） | `book-preview.service.ts` 类型错误导致 `book.integration.spec.ts` 无法编译 | **本轮已修** |
| P2 | `m9-fe-02-integration.cjs` 圈子活动绑书未先上架，与契约不一致 | **本轮已修脚本** |
| 历史条件：门禁缺口 | 真机同屏边看边录证据 | **开放** → Accepted 阻塞；现行：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。 |
| 延期 | 真实 COS、短期 URL 等满过期、弱网上传中断 | **延期** |

## 6. 签收建议

历史验收原文：- **阅读器增量（M9-READ）Accepted：不通过。**

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。

- 解除条件（须全部满足）：
  1. 真机设备 + 系统版本记录；
  2. TXT/图片/PDF（及可用时的 DOC/DOCX）页内可读且录音不中断的录屏或逐步证据；
  3. 不得以 `wx.openDocument`、分屏或两次独立提交替代同屏项；
  4. 本机自动化矩阵保持绿（含 BE-01/02、READ-FE-02/03、FE-02/03、M11 抽样）。
历史验收原文：- 允许下游：继续 FE 真机与 FE-03 稳定性打磨；**不得**因本卡宣称阅读器里程碑通过。

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。


## 7. 手工真机清单（待执行）

- [ ] 书主：无正文个人书 → 空态文案 → 仍可录音提交
- [ ] 圈成员：TXT 只浏览 → lastReadAt 不变
- [ ] 绑书活动：预填书提交；换非法书被拒
- [ ] 文本/图片/TXT：页内可见且录音持续
- [ ] PDF（及 DOC/DOCX）：页内预览图流 + 录音不同时中断
- [ ] 录音权限拒绝 / 系统禁用 / 重新授权
- [ ] 提交后本人历史可播；非授权角色取不到音频地址

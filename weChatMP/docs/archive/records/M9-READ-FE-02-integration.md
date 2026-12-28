# M9-READ-FE-02 边看边录（页内阅读 + 录音提交）


历史验收原文：状态：**本机 HTTP 联调通过**（`npm run integrate:m9-read-fe-02` → 11/11，2026-11-17）；**真机同屏边看边录主路径通过**（2026-11-19，用户口述确认）。已按 `m9-read-pm-01-reader-decisions-20261117.md`、`book-contract.md`、`checkin-audio-book-contract.md` 将阅读区与 Recorder 同页、书 ID 预填/绑书门禁、个人书可选可录音个人活动对齐。PDF/DOC/DOCX 同屏属 `M9-READ-FE-03`。`M9-READ-QA-01` 全量签收仍待。

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。


## 当时实现与现行差异

历史实现说明：- `pages/checkin-submit`：选书后同页展示正文（文本 / 图片 / TXT 内联）与 `audio-recorder`；`bookId` 查询预填；零绑定可选个人书、有绑定强制活动 ACTIVE 书

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。

历史实现说明：- `pages/book-detail`：开始朗读打卡 → 提交页（带 `activityId`/`bookId`）；无 `activityId` 时从可提交的个人录音活动中选择

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。

- `components/audio-recorder.interruptRecording`：录音中打开系统文档前可中断
- 过渡期：PDF/DOC/DOCX 旁注 + 录音中 `showModal` 确认后再 `openDocument`
- 空态：`本书暂无正文，仍可录音打卡。`；打开正文不冒充 `lastReadAt`

## 当时的本机联调命令（旧脚本先核对现行契约）

```bash
# 前置：backend npm run start:dev，Postgres/Redis 健康，COS_MODE=local，local 登录可用
cd wechat-miniprogram
npm run check
npm run integrate:m9-read-fe-02
```

| 项 | 期望 |
| --- | --- |
| health / local login | PASS |
| 创建含 `contentText` 书 + 空正文书 | PASS |
| 历史条件：`GET /books/:id/read` 后 `lastReadAt` 仍为 null | PASS；现行：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。 |
| 空正文 readable；伪造书 / access → 404 | PASS |
| 历史条件：个人录音活动 + bookId 提交 VALID → `lastReadAt` 更新 | PASS；现行：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。 |
| 空正文仍可带书录音提交 | PASS |
| 绑书活动：非法书 `BOOK_NOT_IN_ACTIVITY`；合法预填书提交 | PASS |

## 手工测试（真机 / 开发者工具）

- [ ] 当前验证：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。（原测试项已被现行范围替代，不沿用原勾选为本轮结果。） 原勾选仅属历史证据。
- [ ] 文本/图片/TXT：页内可见且可同时录音（录音不因滚动正文中断）— 细项仍可补测
- [ ] 无正文：见空态文案，仍可录音提交
- [ ] 个人书详情 → 选择个人录音活动 → 提交页预填书名
- [ ] 绑书活动：预填书可提交；换非法书被拒绝并提示
- [ ] PDF 过渡：未录音可 openDocument；录音中确认后中断再打开，取消则继续录
- [ ] 弱网重试复用幂等键；业务错误换新键
- [x] 真机 aac/m4a 上传与播放主路径（2026-11-19；`M9-READ-QA-01` 全量仍待）

## 自动化

- `npm run check`：含 `isSystemDocumentContent` / `readerCopy`
- `npm run integrate:m9-read-fe-02`：本机 HTTP 联调（需后端与 local 登录）

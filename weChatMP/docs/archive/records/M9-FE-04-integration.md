# M9-FE-04 三来源选书与公开申请


历史验收原文：状态：**本机 HTTP 联调通过**（`npm run integrate:m9-fe-04` → 9/9，2026-11-17）。已按 `backend/docs/m9-be-05-public-book-contract.md` 与 `m9-pm-03-public-book-decisions-20261117.md` 对齐「我的 / 系统 / 已审公开」发现与申请公开流程。真机选书 UI 与 `M9-QA-02` 签收仍待。

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。


## 依赖

- BE：`M9-BE-05`（公开目录、申请/撤回、后台审核、系统书）
- 口径：默认私有；审核前不可发现；批准后可被他人引用；撤回后他人不可新引用；系统书仅后台创建

## 命令

```bash
# 前置：backend API 已启动，Postgres 健康，local: 登录可用
cd wechat-miniprogram
npm run check
npm run integrate:m9-fe-04
```

脚本会临时写入后台账号完成审核与系统书硬路径，结束后删除该账号。

## 当时实现与现行差异

历史实现说明：- `services/books.ts`：`discoverPublic` / `requestPublication` / `withdrawPublication`、来源与审核态文案

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。

- `pages/book-select`：我的 / 系统 / 公开 Tab
- `pages/my-books`：申请公开 / 撤回入口
历史实现说明：- 圈子书架可引用已审公开书与系统书

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。


## 本机联调结果（2026-11-17）

| 项 | 结果 |
| --- | --- |
| health / local 登录 | PASS |
| 新建默认 PRIVATE + NONE | PASS |
| 申请 PENDING；他人 404；发现隐藏 | PASS |
| 撤回 WITHDRAWN 后可再申请 | PASS |
| 临时后台审核 APPROVE | PASS |
| 历史条件：公开发现可见且无正文/文件 ID；可加书架 | PASS；现行：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。 |
| 系统书 CATALOG 可发现 | PASS |
| 作者「我的书」仍可见 | PASS |

## 手工测试（未执行 / 需开发者工具）

- [ ] 当前验证：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。（原测试项已被现行范围替代，不沿用原勾选为本轮结果。）
- [ ] 我的书申请公开 / 撤回确认文案正确
- [ ] 审核通过后他人可读公开目录并引用打卡
- [ ] 系统书不可在小程序侧创建或归档

## 自动化

- `npm run check`：含 books 相关单测
- `npm run integrate:m9-fe-04`：本机 HTTP 联调

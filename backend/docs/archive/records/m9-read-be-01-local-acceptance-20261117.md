# M9-READ-BE-01 本机验收记录（2026-11-17）


当时状态（2026-11-17）：**本机鉴权集成与 HTTP 联调通过**。依据 `docx/EasyHe-任务卡.md`、`m9-read-pm-01-reader-decisions-20261117.md`、`book-contract.md`。**不**宣称 `M9-READ-QA-01` / 真机 / 里程碑 Accepted。

## 交付

历史实现说明：- `GET /books/:id/read`：每次按书主、ACTIVE 圈书架成员、已发布活动有效成员或已审核公开书重新鉴权；返回书本字段、`contentText`、`contentFile`（`{mimeType,originalName}` 或 `null`）及本人有效打卡 `lastReadAt`。打开正文不写统计。

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。

历史实现说明：- `POST /books/:id/content/access`：同一实时权限下，对可用内容文件签发最多 60 秒地址；无文件、非成员、退出成员、未审核公开书、伪造书 ID → `RESOURCE_NOT_FOUND`（404）。

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。

- 契约说明见 `book-contract.md`；无新增迁移 / Outbox / 环境变量。

## 测试证据

| 命令 | 结果 |
| --- | --- |
| `GET /api/v1/health/ready` | postgres/redis **up** |
| `npx jest test/book.integration.spec.ts --runInBand --forceExit` | **6/6 PASS**（含离圈后拒绝、伪造/未审核隐藏、公开撤回、60s 地址仅 ACTIVE 成员可发、lastReadAt 派生） |
| `npm run integrate:m9-read-be-01` | **7/7 PASS** |

HTTP 联调覆盖：

1. 书主读文本正文；无文件时 `content/access` → 404；打开不设 `lastReadAt`
2. 书主上传 DOCUMENT 建文件书；`/read` 返回文件元数据；`content/access` TTL ≤ 60s
3. 伪造书 ID、非成员读私有书 → 404（无地址泄露）
历史实现说明：4. 圈书架 ACTIVE 成员可读可取地址；`POST /groups/:id/leave` 后 read/access → 404

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。

5. `PENDING`/`WITHDRAWN` 对外 404；`PUBLIC`+`APPROVED` 可读

## 仍待

历史验收原文：- 前端真机阅读与边看边录：`M9-READ-FE-01/02/03`

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。

- `lastReadAt` 生命周期专项回归：`M9-READ-BE-02`
- 全量 QA：`M9-READ-QA-01`

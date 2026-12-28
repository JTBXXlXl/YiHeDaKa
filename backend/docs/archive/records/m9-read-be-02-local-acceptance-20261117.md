# M9-READ-BE-02 本机验收记录（2026-11-17）


当时状态（2026-11-17）：**本机生命周期回归与 HTTP 联调通过**。依据 `docx/EasyHe-任务卡.md`、`m9-read-pm-01-reader-decisions-20261117.md`、`book-contract.md`。**不**宣称 `M9-READ-QA-01` / 真机 / 里程碑 Accepted。

## 交付

`lastReadAt` 取本人当前版本、`VALID` 且未删除的书本 Checkin 的最大 `submittedAt`。`GET /books/:id/read`、普通 `GET /books`、`sort=RECENT_READ` 同一口径。打开正文不写 Checkin、Outbox 或每日统计。作废最新提交回落到次新有效提交；删除最后一条后回落为 `null`；他人提交不影响本人。

本卡无 schema、迁移、事件、队列或环境变量变化。前端继续只展示服务端 `lastReadAt`，不以打开正文时间替代。

## 测试证据

| 命令 | 结果 |
| --- | --- |
| `GET /api/v1/health/ready` | postgres/redis **up** |
| `npx jest test/book.integration.spec.ts --runInBand --forceExit` | **6/6 PASS**（含 `derives lastReadAt … void and delete`） |
| `npm run integrate:m9-read-be-02` | **8/8 PASS** |

HTTP 联调覆盖：

1. 连续两次 `/read`：`lastReadAt` 仍为 null；Outbox / `userActivityDailyStat` 计数不变
历史实现说明：2. 两次 VALID 带 `bookId` 提交后：`/read`、`GET /books`、`sort=RECENT_READ` 同值更新

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。

3. 他人对本自己的书打卡：不影响本人 `lastReadAt`
4. 作废最新提交：回落到次新 VALID
5. 删除最后一条：`/read` / mine / `RECENT_READ` 均为 `null`

## 仍待

- 前端真机：`M9-READ-FE-01/02/03`
- 全量 QA：`M9-READ-QA-01`（含删除/作废与榜/统计对账）

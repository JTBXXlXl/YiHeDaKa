# 个人读书打卡 / 推荐书验收用例


依据：`docs/reading-checkin-flow-design.md`、`backend/docs/book-contract.md`（个人阅读补充）、近期 WebM 上传修复与首页推荐书。

自动化入口：

```bash
# 前置：backend npm run start:api（或 start:dev），Postgres 健康，COS_MODE=local
cd wechat-miniprogram
npm run integrate:reading-checkin
```

历史实现说明：脚本会登录本地用户、写入个人书本与打卡记录，并走上传会话。

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。


## 自动化用例（本机 HTTP）

| ID | 场景 | 期望 |
| --- | --- | --- |
| RC-01 | 健康检查 + local 登录 | 200 / OK |
| 历史条件：RC-02 | 创建个人书（含 contentText） | 写入 Book，可 `GET /books/:id/read`；现行：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。 |
| 历史条件：RC-03 | `POST /books/:id/personal-reading/context` | 返回 activityId；同用户再次调用幂等；现行：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。 |
| RC-04 | 个人阅读内部活动不出现在活动列表 | `GET /activities` 不含该 activityId |
| RC-05 | 个人上下文上传合法 M4A 并 complete | 返回 fileId |
| RC-06 | 开发者工具 WebM（`audio/webm` + `durationTime=`）complete | 返回 fileId |
| RC-07 | WebM 字节却声明 `audio/aac` | session 或 complete 失败（类型不符） |
| 历史条件：RC-08 | 个人打卡：bookId + 录音 + 感想 | 创建成功；同幂等键复用同一 checkinId；现行：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。 |
| RC-09 | 打卡详情 | `personalReading=true`，标题含「个人读书/个人阅读」 |
| RC-10 | 仅感想、无录音 | 创建成功 |
| RC-11 | 无感想且无录音 | 业务失败 |
| 历史条件：RC-12 | 打卡后 `GET /books?sort=RECENT_READ` | 该书 `lastReadAt` 有值；现行：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。 |
| 历史条件：RC-13 | `GET /books/discover/public` | 返回分页 items（推荐书数据源）；现行：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。 |

## 手工 / 真机用例

| ID | 场景 | 期望 |
| --- | --- | --- |
| 历史条件：RM-01 | 首页「我的书籍」 | 最多 4 本；无「尚未阅读」占位；点进详情；现行：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。 |
| 历史条件：RM-02 | 首页「推荐书籍」 | 最多 4 本；点「查看全部」进推荐页可搜索；现行：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。 |
| RM-03 | 阅读页放大镜 / 双指缩放 | 比例变化，文本或页图变大 |
| RM-04 | 阅读页录音 3s–10min | 可试听、重录；未上传不可提交个人打卡 |
| RM-05 | 明确「上传录音」后再提交 | 成功进打卡详情；失败可保留录音重试 |
| RM-06 | Windows 开发者工具录音 | 按 WebM 识别上传成功（或提示真机） |
| RM-07 | 真机 aac/m4a 录音 | 上传 + 个人打卡成功 |
| RM-08 | 「提交到活动」 | 仅主动点击时出现；可带上本次录音进入活动打卡页 |

## 数据说明

- 自动化使用 `local:` 登录用户，书名形如 `联调个人书-…`，可留在开发库便于复查。
- 不清理历史联调数据；需要时可按书名/用户手工删除。

# M9-BE-03 打卡录音与书本契约

> 2026-12-21：书籍阅读及圈内独立任务已关闭；本文件的选书/绑书行为仅为历史记录，普通打卡和录音能力保留。见 [关闭契约](retired-features-contract.md)。

圈内独立任务（`groupId` 非空且 `planId=null`）按普通打卡提交：不要求或保存 `bookId`，即使存在历史活动绑书也不强制选书。标题必填；描述、图片及录音按活动 `contentRule` 开关与限制处理。

`POST /api/v1/checkins` 新增可选 `bookId`（UUID）；活动 `contentRule.audio` 新增可选 `{enabled, required, maxCount, minDurationMs, maxDurationMs}`。`maxCount` 默认 1、范围 **1–5**（见 [m9-pm-01-book-audio-decisions.md](m9-pm-01-book-audio-decisions.md) 2026-11-24 修订）；启用时默认时长范围为 3000–600000 ms，边界包含在内。旧活动缺少 `audio` 视为禁用。音频作为一种内容类型计入 `minimumContentTypes`；必填音频须至少绑定 1 个已完成且经服务端探测时长的 AUDIO 文件，总数不得超过活动 `maxCount`。服务端在事务中锁定文件并复核归属、批次、状态、对象大小、MIME、ETag 与签名。纯音频打卡仍受活动的其它内容规则约束。

活动绑定书本时，提交必须传当前绑定的 ACTIVE `bookId`。无绑定书本时可以不传；若传入，须为 ACTIVE、本人创建或当前群书架可访问的书本。版本保存 `bookId` 与提交时 `bookTitle` 快照，后续解绑、归档、编辑、删除、恢复、作废不改变原快照。详情和历史响应提供这两个可选字段；音频文件的普通历史元数据仅对本人和活动发起人显示，文件播放仍经独立授权。

错误码：`AUDIO_REQUIRED`（400）、`AUDIO_DURATION_OUT_OF_RANGE`（400）、`AUDIO_FILE_INVALID`（409）、`BOOK_REQUIRED`（400）、`BOOK_NOT_IN_ACTIVITY`（400）。提交时不存在、已归档、未绑定或无引用权的 `bookId` 均按冻结的 D1/D7 口径返回 `BOOK_NOT_IN_ACTIVITY`，不提供书本存在性信息；独立书本资源接口仍按自身权限返回 404。幂等请求摘要包含 `bookId`，同键异书冲突。

`Checkin.Submitted.v1` 保持事件名与版本，payload 在原字段之外可选带 `bookId`、`audioFileIds`、`audioDurationMs`；无录音/书本时省略。旧消费者忽略未知字段。事件、版本、绑定及每日事实在同一事务中提交。没有新增队列或环境变量。

数据库迁移 `20261117110000_m9_be_03_checkin_audio_book` 增加版本书本外键、书名快照、索引和双字段一致性约束。回滚仅允许快照列无数据时执行；有提交数据时应先恢复备份或制定数据迁移，不能静默丢弃书本快照。

M9-BE-04 历史音频摘要和播放权限见 [checkin-history-contract.md](checkin-history-contract.md)。

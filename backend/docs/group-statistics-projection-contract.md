# 圈子统计投影

## 当前来源和口径

仅同圈 CHECKIN 活动进入圈表。完成日以日事实的 required && completed 计算，跨活动按自然日去重。入榜有效次数按记录与保存的计榜快照判断。录音数和时长来自当前有效版本、已绑定且未审核拒绝的 AUDIO 与服务端持久化时长；历史版本不重复计入。书数只解释保留的 bookId 快照。

周以 ISO 周一 DATE、月以月初 DATE 为键，使用服务端 targetDate/statDate，metricVersion=1。删除、作废和恢复后按当前原始状态重算投影。

## 消费与恢复

Checkin.Submitted/VersionCreated/Deleted/Restored/Voided 和 Activity.Published/Ended/MemberJoined 进入统计投影链；同一消费事务重算相关用户与圈子的周/月行。ProcessedEvent 去重，用户行锁与唯一键 upsert 保证重复及乱序消费收敛。消费失败时投影和标记一起回滚。

```powershell
npm run statistics:group:rebuild -- --check-only
npm run statistics:group:rebuild -- --group-id <UUID> --user-id <UUID>
```

group-id/user-id 可选；check-only 在回滚事务中计算差异，不落库。写入式重建前备份、核对目标并选择低峰，之后再次检查。完成日排行保留即时读取，BOOK_COUNT/RECORDING_COUNT/RECORDING_DURATION 读取投影，时长以十进制毫秒字符串返回。参见 [排行接口](group-leaderboard-contract.md)。

# 圈子统计排行接口

`GET /api/v1/groups/:groupId/leaderboards` 为登录有效成员提供统计排行。当前小程序使用 completion-leaderboard 页面；此接口的独立旧榜页面未注册。

## 参数与响应

metric 支持 WEEKLY_CHECKIN、MONTHLY_CHECKIN、BOOK_COUNT、RECORDING_COUNT、RECORDING_DURATION。前两项分别接受 YYYY-Www 和 YYYY-MM；其余按 period 格式选择周或月。page 从 1 开始，pageSize 1–100。

响应包括 metric、metricVersion=1、periodType、period、periodLabel、items、total、page、pageSize。items 包含 rank、userId、nickname、avatarUrl、value、secondaryValue、tied。时长 value 为十进制毫秒字符串，其余为数字；投影指标 secondaryValue=null。空榜 items=[]、total=0。

## 口径与权限

完成日从有效 CHECKIN 的日事实及有效记录计算，跨活动按自然日去重；周使用 ISO 周，月使用自然月 UTC 日期键。录音数和时长从当前有效版本的合格 AUDIO 及服务端时长投影计算，书数仅解释保存的 bookId 快照。仅当前 ACTIVE 成员和正值行上榜。

主值降序，同值竞争排名并跳号，按 userId 稳定排序，同分 tied=true。圈不存在 404；非有效成员或圈解散 403；非法指标/周期 400。

完成日使用即时读取，其余指标读取周/月投影。修复漂移使用 `npm run statistics:group:rebuild -- --check-only`，核对后按 [投影契约](group-statistics-projection-contract.md) 重建并再次检查。

# M13-BE-02 本机联调证据（2026-11-19）


当时状态（2026-11-19）：**Integrated（本机有条件）**。不替代真机播放 / `M13-QA-01` / `M12-QA-01`。

依据：`m13-pm-01-diary-feed-decisions-20261118.md`；实现见 `m13-be-02-readiness-20261118.md`。

## 复跑结果

| 检查 | 结果 |
| --- | --- |
| `npx jest test/checkin-feed.integration.spec.ts --runInBand` | **1/1 通过**（首次提交自动入活动成员、今日/动态排序分页、互看开关、禁用成员 404、退圈过滤） |
| `npm run integrate:m13-fe-02` | **10/10 通过**（today 形状、`businessDate`、互看开/关、分页、局外人 404、播放详情） |

本轮顺带修了集成测 `afterAll`：统计 Worker 可能重写月/年投影，删除活动前对日/月/年统计加重试，并清理 `completion_facts` / 榜单与圈统计，避免 FK 误报失败。

## 覆盖场景

| 项 | 结果 |
| --- | --- |
| 群任务 ACTIVE 圈成员首次合法提交 → ACTIVE 活动成员 | PASS（jest） |
| `GET .../checkins/today` 任务时区业务日 | PASS（HTTP） |
| `GET .../checkins/feed` `submittedAt DESC,id DESC` 分页 | PASS（jest + HTTP） |
| `allowViewOthers=false` 普通成员只见自己；OWNER 可见更多 | PASS |
| 历史规则：`allowViewOthers=true` ACTIVE 圈成员互看；退圈作者不可见 | PASS；现行 ACTIVE 圈成员共享有效未屏蔽圈记录，不再受 allowViewOthers 限制；个人活动仍按其互看规则。 |
| 非授权者不可枚举（404） | PASS |
| 详情含录音标识，地址仍走 `files/:id/access` | PASS（HTTP detail-for-playback） |

## 残留

- 真机音频播放 / 跨日刷新待 `M13-QA-01`
- 不替代 `M12-QA-01` 签收

## 复现

```bash
# backend
npx jest test/checkin-feed.integration.spec.ts --runInBand

# wechat-miniprogram（API :3000）
npm run integrate:m13-fe-02
```

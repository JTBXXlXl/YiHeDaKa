# M6-FE-03 Phase B 开工（举报 + 站内信，2026-11-19）


承接卡：`M6-FE-03`。此前 Phase A（BE-04）已交付；本迭代对齐 **M6-BE-06 / M6-BE-07**。

## 前置

| 依赖 | 状态 |
| --- | --- |
| M6-BE-06 | Developing：`POST/GET content-reports`、审核、HIDE 占位 |
| M6-BE-07 | Review：`GET /inbox`、`PUT /inbox/:id/read`、赞聚合 |

## 交付

1. `services/content-reports.ts` + `pages/content-reports`（创建者/圈管审核）
2. `services/inbox.ts` + `pages/inbox`（列表/已读/深链）
3. `checkin-detail`：举报打卡/评论/点评；屏蔽占位样式
4. 入口：我的 → 站内消息；提醒页 → 站内消息；任务详情 → 举报审核

## 不做

- 平台角色审核台（M7）
- 打卡 `DELETE_SOFT`（BE 暂拒，审核用 HIDE）
- 微信互动订阅推送

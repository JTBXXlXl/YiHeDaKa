# M10-FE-01 圈子五维排行


当时状态（对应开发阶段）：**本机 HTTP 联调通过**（`npm run integrate:m10-fe-01` → 7/7，2026-11-17 复验）。承接 `M10-SLICE-01` 完成日简版，按 `backend/docs/group-leaderboard-contract.md`（M10-BE-03）开放五维：完成日 / 书本 / 录音数 / 时长；周/月切换始终取当前最新周期，无日期翻页。真机与 `M10-QA-01` 签收仍待；五维次级排序口径待 PM 正式冻结。

## 依赖

- BE：`M10-BE-03`（五维 API 兼容扩展）
- 切片：`M10-SLICE-01` 完成日路径保持不变
- 口径：圈子 CHECKIN 投影；`RECORDING_DURATION.value` 为毫秒十进制字符串

## 命令

```bash
# 前置：backend API 已启动，Postgres/Redis 健康，local: 登录可用
cd wechat-miniprogram
npm run check
npm run integrate:m10-fe-01
```

## 当时实现与现行差异

- `services/leaderboard.ts`：五维 metric、Tab 映射、时长字符串格式化、空态文案
历史验收原文：- `pages/group-leaderboard`：完成日/书本/录音数/时长 Tab + 周/月榜；防串数据；失败重试

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。

- `pages/group-detail`：成员可见「圈子排行」入口（解散圈隐藏）

## 本机联调结果（2026-11-17）

| 项 | 结果 |
| --- | --- |
| health / local 登录 | PASS |
| 圈子 + 活动种子 | PASS |
| 周/月完成日榜 | PASS |
| BOOK_COUNT / RECORDING_COUNT / RECORDING_DURATION 周月可读 | PASS |
| 非成员拒绝 + 非法 metric | PASS |
| 空周期不报错 | PASS |

## 手工测试（未执行 / 需开发者工具）

- [ ] 圈子详情「圈子排行」仅成员可见；解散后隐藏
- [ ] 五维 Tab 切换不串数据；周/月切换显示当前周期文案
- [ ] 无上一周/下一月翻页；时长展示可读
- [ ] 空态与仅自己上榜提示正确；加载失败可重试
- [ ] 与全站榜入口作用域文案可区分

## 自动化

- `npm run check`：含 `tests/leaderboard.spec.cjs`（五维）
- `npm run integrate:m10-fe-01`：本机 HTTP 联调

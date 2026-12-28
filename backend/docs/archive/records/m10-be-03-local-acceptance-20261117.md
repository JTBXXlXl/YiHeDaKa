# M10-BE-03 圈子五维排行本机验收


当时状态（2026-11-17）：**本机 FE 联调通过**（`npm run integrate:m10-fe-01` → 7/7）；**待口径正式签收与真机**。M10-PM-01 只冻结完成日切片，五维次级排序尚未正式签收；M9-QA-01 未通过。按任务计划 §13 允许先编码与本机联调，不表示 M10 Ready/Accepted。

## 交付与兼容

- 既有 `GET /api/v1/groups/:id/leaderboards` 增加 `BOOK_COUNT`、`RECORDING_COUNT`、`RECORDING_DURATION`，可按 ISO 周或自然月查询；`WEEKLY_CHECKIN`、`MONTHLY_CHECKIN` 参数、数字 `value` 和即时读取保持不变。
- 新三项只读 M10-BE-02 周／月投影；仅 ACTIVE 群成员与正值行上榜。SQL `RANK()` 以主值降序并列跳号，`userId` 稳定排序，先排名再分页。时长 `value` 以十进制毫秒字符串返回，防止 BIGINT 精度丢失。
- 不新增数据库迁移、Outbox 事件、队列或环境变量。新增指标部署前须先执行 `statistics:group:rebuild` 并以 `--check-only` 确认历史投影无漂移。前端需区分时长字符串；次级排序待 PM 冻结后通过版本化契约调整。

## 验证

- PostgreSQL 定向用例：五维读取的新增三项、周／月、同分 `1、1、3`、跨页名次、退出成员隐藏、解散群拒绝、非法周期、超 JS 安全整数时长均通过。完成日切片的即时路径由小程序本机 HTTP 联调验证。
- 小程序 `npm run integrate:m10-slice-01`：9/9 通过；原脚本的“BOOK_COUNT 尚未交付”断言按新增契约更新为开放指标检查。
- `npm test -- --silent`：64 套、227 项通过；`npm --ignore-scripts run lint`、`npx tsc -p tsconfig.build.json --noEmit`、`npm run build`：通过；`npm run db:migrate:status`：36 条迁移已部署。
- `npm run format:check`：本卡文件格式化后仍有 5 个本卡外既有文件告警，故全库格式门禁未通过。

未执行正式云环境、真机 UI 或 M10-QA-01 投影与原始记录全量抽样对账。详见 [group-leaderboard-contract.md](../snapshots/group-leaderboard-contract.md)。

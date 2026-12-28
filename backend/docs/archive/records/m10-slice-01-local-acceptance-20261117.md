# M10-SLICE-01 完成日单维排行：本地验收（2026-11-17）


当时状态（2026-11-17）：**切片口径已批准，待真机联调**。已实现 `GET /api/v1/groups/:groupId/leaderboards`（仅 `WEEKLY_CHECKIN` / `MONTHLY_CHECKIN`），按圈子 CHECKIN 活动日事实跨活动去重聚合完成日；同分占用名次后跳号；非成员 403；解散群 403。无新增迁移、Outbox 事件或环境变量。

## 交付

- 服务：`group-leaderboard.service.ts` / DTO / `GroupController` 路由
- 契约：[group-leaderboard-contract.md](../snapshots/group-leaderboard-contract.md)
- FE 已有简版页；本卡补齐 BE 半段

## 未覆盖

- 真机排行 UI、`M10-PM-01` 五维正式冻结、圈子周/月投影表（全量 M10-BE）
- `M9-QA-01` / `M10-QA-01` 里程碑签收

## 2026-11-17 补充验收

历史实现说明：- 用户已批准切片完成日公式、补卡、排名和空态口径，记录见 [m10-pm-01-slice-decisions-20261117.md](m10-pm-01-slice-decisions-20261117.md)。五维其余口径尚未冻结。

现行对应行为：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。

- `npm run integrate:m10-slice-01`：真实本机 API + PostgreSQL，9/9 通过；每日上限设为 2 后同日两次均提交成功，周/月榜均只计 1 天，随后作废两条记录，榜单回落；另覆盖空周期、未交付 metric 和非成员拒绝。
- `npm test -- --silent`：60 套 / 217 项通过，含新增排行榜单元测试和 Group API E2E 测试模块修复。
- `npm run check`（小程序）：102/102 通过；`npm run db:migrate:status`：35 条迁移已部署，无本卡新增迁移。
- `npx eslint "{apps,src,test}/**/*.ts"`、`npx tsc -p tsconfig.build.json --noEmit`：通过；本卡修改的 TypeScript 文件 Prettier 检查通过。
- `npm run lint` / `npm run build` 的 Prisma generate 被本机 Windows 查询引擎 DLL 占用导致 EPERM；直接 ESLint/TypeScript 检查已通过。全仓 `npm run format:check` 仍有 7 个既有/并行修改文件不合规，本卡修改文件无格式告警。
- 真机排行榜页面目视、弱网操作与 M10 PM 抽验未执行；M5-QA-01 仍未全量签收。因此本卡交付为本机验收通过，最终状态保留“待联调”。

## 建议联调

```bash
# API 已启动时，在 wechat-miniprogram：
npm run integrate:m10-slice-01
```

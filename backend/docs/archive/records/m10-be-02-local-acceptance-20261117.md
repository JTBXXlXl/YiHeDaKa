# M10-BE-02 本机验收


当时状态（2026-11-17）：**待联调**。圈子投影、重建与只读校准已实现；M10-PM-01 五维口径未正式签收，M9-QA-01 未通过，M10-BE-03 尚未切换读取。

本地 public schema 的 `statistics:group:rebuild -- --check-only` 初次检查 76 个群／用户组合，发现 54 个缺失或不一致；执行重建后 54 个被修复，再次 check-only 为 **76 checked / 0 drift**。这为既有本地历史数据补齐新投影，但不代表生产回填完成。

PostgreSQL 定向用例覆盖同日跨群活动去重、个人活动排除、书与录音指标、重复重算、作废回落、恢复及全空后旧周期删除。Outbox 仍使用既有队列、幂等键、重试与死信；`Checkin.VersionCreated.v1` 从空处理器改为统计投影处理，旧事件契约不变。完整说明见 [group-statistics-projection-contract.md](../snapshots/group-statistics-projection-contract.md)。

验证：`npm test -- --silent` **63 套、226 项通过**；`npm --ignore-scripts run lint`、`npx tsc -p tsconfig.build.json --noEmit`、`npx tsc -p tsconfig.build.json`、本卡文件 Prettier 检查通过。`npm run build` 的 Prisma generate 阶段仍因运行中的本机 API 占用 Windows 查询引擎 DLL 报 EPERM；独立 TypeScript 产物编译通过。未执行真实云或生产回填。

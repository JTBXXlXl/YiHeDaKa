# M12-QA-01 后端与本机回归记录（2026-11-18）

状态：**部分完成，待 M12-FE-03/04、真机与 PM 签收**。本记录只覆盖本地可执行的 M12 汇合证据，不代表里程碑 Accepted。

## 本轮结果

- 后端 `npm test`：75 套、255 项全部通过；覆盖活动/圈子旧接口、计划生命周期、草稿权限、跨圈绑定、目标天数规则版本、打卡音频与文件访问、Outbox 等。
- 后端 `npx tsc -p tsconfig.build.json --noEmit`：通过；`npx prisma migrate status`：53 条迁移，数据库为最新状态。
- M12-BE-02/03/04 的结构迁移在随机临时 PostgreSQL schema 中按依赖逆序回滚并重新应用，通过；验证脚本为 `npm run verify:m12:migrations`。迁移前历史数据无法从新快照反推的边界见 M12-BE-04 自测记录。
- 小程序 `npm run check`：类型检查通过，31 套、123 项单测通过。
- `npm run integrate:m12-fe-01`：10/10；`npm run integrate:m12-fe-02`：9/9，均为本机 HTTP 联调。

## 本轮修正

首轮后端全量回归为 72/75 套。三个失败均来自测试夹具：公开书籍测试复用固定标题，受到本地已有书籍影响；两项文件测试把待审核上传当作可被其他用户访问。已改为唯一测试标题、明确 `auditStatus=PASSED`，三套单独复测后全量复测为 75/75。小程序首轮 `npm run check` 有一项图书预览降级文案测试失败；`PREVIEW_UNAVAILABLE` 现统一显示“预览暂不可用”，复测 123/123。

## 尚待汇合

- M12-FE-03/04 仍在 Backlog（已认领），计划页与任务目标表单尚无联调结果。
- 圈子/计划/任务及资料上传的真机测试、设备与版本证据尚待执行。
- 回滚演练覆盖结构与空库重建；含历史业务数据的恢复演练尚未执行。
- `npm run build` 的 Prisma generate 偶发 Windows query engine DLL `EPERM`；独立 TypeScript 编译通过。需在无占用环境验证完整构建。
- PM 尚未签收；P0/P1 清零结论需在上述联调与真机结束后给出。

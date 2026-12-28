# M9-BE-03 本机验收记录（2026-11-17）


历史验收原文：状态：**本机 HTTP 联调通过**（2026-11-17 复验）。录音 contentRule、书本归属/绑定校验、时长与文件复核、版本书本快照、提交事件可选字段已实现。真机录音与真实 COS **仍未**执行；≠ M9-QA-01。

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。


交付：独立迁移 `20261117110000_m9_be_03_checkin_audio_book`，空数据回滚与重建脚本，`docs/checkin-audio-book-contract.md`。无新增队列和环境变量。历史版本保留书本快照，编辑、删除、恢复、作废沿用版本语义。提交事务内处理每日事实、文件绑定、版本、审计和 Outbox；幂等摘要包含书本 ID。

测试证据：

- `npm run db:migrate:deploy`、`npm run db:migrate:status`：35/35 迁移已部署。
- `npm run verify:m9-be-03:migrations`：隔离空 schema 全量迁移、本卡回滚和重建通过。
历史验收原文：- `npm test -- --runInBand --silent`：59 套、213 项通过，包含 PostgreSQL/Redis 集成、API、音频时长、书本绑定、幂等、生命周期及 Outbox。

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。

- `npm --ignore-scripts run lint`、`npm run build`：通过。
历史实现说明：- `npm run format:check`：仅四个既有告警：`signin-qr.service.ts`、`signin-scene.store.ts`、`export.worker.ts`、`activity.api.e2e.spec.ts`；本卡改动已格式化。

现行对应行为：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。


前端按 `docs/checkin-audio-book-contract.md` 处理可选字段与错误码；旧事件消费者可忽略新字段。真机/COS 阻塞里程碑签收，不阻塞本机联调结论。

## 2026-11-17 本机联调复验

- `npx jest test/checkin-audio.integration.spec.ts test/checkin-audio.policy.spec.ts --runInBand --forceExit`：2 套 / 9 项通过。
- 小程序 `npm run integrate:m9-fe-02`：**9/9**（`AUDIO_REQUIRED`、时长越界、MIME、零绑定提交、绑书 `BOOK_REQUIRED`/`BOOK_NOT_IN_ACTIVITY`/成功）。
- 结论：本卡「本机已联调」；≠ M9-QA-01。

## 2026-11-17 补充验证

- 修正契约冲突：`m9-pm-01-book-audio-decisions.md` D1/D7 与既有服务/测试规定无权引用、未绑定、归档或不存在的提交 `bookId` 返回 `BOOK_NOT_IN_ACTIVITY`（400）；旧 `checkin-audio-book-contract.md` 的“不可访问书本返回 404”与其冲突，已按冻结产品规则修订。独立书本资源接口仍使用 404 隐藏。
- `assertCheckinBook` 改为校验 UUID 的 8-4-4-4-12 结构，畸形 ID 在进入 PostgreSQL UUID 强制转换前返回稳定业务错误。
- 补充同幂等键换书返回 `CONFLICT`、不重复事件/完成日的集成断言，并补畸形 ID 单元用例；`npx jest test/checkin-audio.policy.spec.ts test/checkin-audio.integration.spec.ts --runInBand --silent`：2 套 / 8 项通过。
- `npm run verify:m9-be-03:migrations`：完整 35 条迁移隔离部署、BE-03 回滚和重建通过。小程序 `npm run integrate:m9-fe-02` 首轮 `audio-required` 网络 `fetch failed`，立即复跑 9/9 通过；本机联调有一次瞬态不稳定，需继续观察。
- `npm test -- --silent`：62 套 / 224 项通过；`npm --ignore-scripts run lint` 与 `npx tsc -p tsconfig.build.json --noEmit` 通过。
- `npm run build` 在 Windows Prisma DLL 重命名时报 EPERM；`npm run format:check` 因 6 个非本卡文件告警失败。本卡修改文件已单独格式化。
- 真实 COS 凭证及微信 RecorderManager 实产音频样本仍未提供；本卡只能标记待联调，M9-QA-01 不因此通过。

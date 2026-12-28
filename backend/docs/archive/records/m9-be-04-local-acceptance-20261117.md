# M9-BE-04 本机验收记录（2026-11-17）


当时状态（2026-11-17）：**本机 HTTP 联调通过**（2026-11-17 复验）。历史日列表、当前详情、版本列表和指定版本返回可空的录音摘要 `{fileId,durationMs,canPlay}`。旧图文 `audio:null`。摘要仅本人与有效活动发起人可见；短期 URL 经 `POST /files/:id/access`。无新迁移。真机播放器 ≠ 本机联调；≠ M9-QA-01。

契约：`docs/checkin-history-contract.md` 已同步。`canPlay` 是展示提示：记录 VALID、文件 BOUND 且未被审核拒绝时为 true；删除后 false，恢复后重新计算。历史响应不含永久或短期 URL、objectKey、凭证。

测试证据：

- `npm test -- --runInBand --silent`：59 套、213 项通过；最终日列表脱敏断言修改后又运行录音与历史 2 套、8 项通过。
- PostgreSQL 集成测试覆盖本人摘要和短期访问、可见成员摘要隐藏及文件访问 404、版本读取、日列表、删除和恢复。
- `npm --ignore-scripts run lint`、`npm run build`、`npx tsc -p tsconfig.build.json --noEmit`：通过。
- `npm run db:migrate:status`：35/35 迁移已部署，本卡无迁移。
- `npm run format:check`：已有四文件告警；本卡测试追加断言前发现第五处格式告警，随后已格式化本卡文件并通过单文件 Prettier 检查。

前端 M9-FE-03 可展示时长并续签短期地址。真机播放与 COS 另办。

## 2026-11-17 本机联调复验

- 历史音频权限含于 `checkin-audio.integration.spec.ts`（本人摘要 / 成员隐藏 / 删恢 canPlay）。
- 小程序 `npm run integrate:m9-fe-03`：**10/10**（日列表摘要、详情版本、preview bytes、成员隐藏、删恢、旧图文 `audio:null`）。
- 结论：本卡「本机已联调」；≠ M9-QA-01。

## 2026-11-17 访问边界补验

- 修复直接文件访问路径与历史摘要权限不一致：对他人 AUDIO，活动发起人申请短期地址时也必须仍为 ACTIVE 活动成员；群活动还须有效群与有效群成员。本人历史访问语义不变。
- 新增 PostgreSQL 集成用例：活动发起人在有效成员身份下可取他人录音地址，退出活动后同一 fileId 返回 404；`checkin-audio.integration.spec.ts` 与 `checkin-history.integration.spec.ts` 合跑 2 套 / 9 项通过。
- 小程序 `npm run integrate:m9-fe-03`：本机 HTTP 10/10，通过本人摘要、版本、短期播放、成员隐藏、删除恢复和旧图文兼容；`npm run db:migrate:status`：35 条迁移正常，本卡无新迁移。
- 全量 `npm test -- --silent`：62 套、225 项通过；`npm --ignore-scripts run lint` 与 `npx tsc -p tsconfig.build.json --noEmit` 通过。
- `npm run build` 在 Prisma generate 阶段因 Windows 查询引擎 DLL 被占用而报 EPERM；独立 TypeScript 编译已通过。`npm run format:check` 报 6 个本卡外已有格式告警，本卡改动文件已格式化。

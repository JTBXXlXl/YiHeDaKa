# M9-BE-02 本机验收记录（2026-11-17）


当时状态（2026-11-17）：**本机 HTTP 联调通过**（2026-11-17 复验，合成 M4A / local 存储）。`UploadCategory.AUDIO`、MIME 白名单、10 MiB、单批次 1 音频、时长硬上限、短期播放与 BOUND 清理保护已落地。真实微信 RecorderManager 样本与腾讯云 COS **仍未**执行。M9-BE-03 打卡规则不属本卡。

交付：`20261117100000_m9_be_02_audio` 独立迁移及空数据回滚；`File.audioDurationMs` 检查约束；复用 M3 上传会话、HEAD/MIME/大小/ETag/签名复核和短期访问；音频访问审计 `AUDIO_ACCESS_GRANTED`。无新增 Outbox 事件或队列。兼容契约见 `audio-upload-contract.md`。

测试证据：

- `npm run db:migrate:deploy`、`npm run db:migrate:status`：主库 34/34 迁移已部署。
- `npm run verify:m9-be-02:migrations`：隔离空 schema 全量迁移、本卡回滚及重建通过。
- `npm test -- --runInBand`：在最后一轮审计/配置测试补充前运行，57 套、203 项通过；此后复跑 `test/upload.api.e2e.spec.ts`、`test/checkin.integration.spec.ts`，2 套、13 项通过；最终新增配置测试与音频专项再跑 3 套、17 项通过。未将这几轮结果误写为最终全量重跑。
- 音频专项：M4A/MP3/AAC 服务端时长、损坏/截断拒绝；HTTP 测试覆盖非法 MIME、超 10 MiB、越界文件名、超过 600000 ms、单批次第二音频、重复完成、非所有者访问、短期 URL 过期；文件清理集成测试覆盖 BOUND 音频保留。
- `npm --ignore-scripts run lint` 与 `npx tsc -p tsconfig.build.json --noEmit`：通过；最终改动的专项 ESLint 与 `npx tsc -p tsconfig.build.json`：通过；`npx prisma validate`：通过。
- `npm run format:check`：仅既有四文件告警（签到 QR/scene、导出 Worker、活动 API 测试）；本卡文件单独格式化。
- `npm run build`：Prisma Windows query engine DLL 仍被本机运行进程占用，`prisma generate` 报 EPERM；独立 TypeScript 编译通过。

残留（不阻断本机联调结论）：真机 RecorderManager MIME；真实 COS 私有桶 / STS / 签名 URL。≠ M9-QA-01。

## 2026-11-17 本机联调复验

- `npx jest test/audio-metadata.spec.ts test/audio-access-audit.spec.ts --runInBand --forceExit`：2 套 / 4 项通过。
- `npx jest test/upload.api.e2e.spec.ts -t "AUDIO|audio" --runInBand --forceExit`：2 项通过（时长确认、非法 MIME/大小/时长拒绝）。
- 小程序 `npm run integrate:m9-fe-02`：**9/9**（含合成 M4A 上传与错误码路径）。
- 结论：本卡「本机已联调」；真机/COS 另办。

## 2026-11-17 音频访问审计补验

- 修复 `FileService.access` 审计顺序：签名地址生成成功后才写 `AUDIO_ACCESS_GRANTED`；签名失败不留下“已授权”假记录。审计仍只含 actorId、fileId、requestId，不含地址。
- 新增 `test/audio-access-audit.spec.ts`，覆盖签名失败不审计和成功后审计；与上传 API E2E 合跑 2 套 / 10 项通过。
- `npm run verify:m9-be-02:migrations`：35 条迁移隔离空库部署、BE-02 回滚及重建通过；`npm run db:migrate:status`：主库 35 条迁移正常。
- 小程序 `npm run integrate:m9-fe-02`：9/9 本机 HTTP 联调通过，使用合成 M4A，不等同真机 RecorderManager 验收。
- 本机 `.env` 未配置 `COS_SECRET_ID` / `COS_SECRET_KEY`；真实腾讯云 COS 联调无法执行。真机 MIME/播放样本也未提供，本卡保持待联调。
- `npm test -- --silent`：62 套 / 223 项通过；`npm --ignore-scripts run lint`、`npx tsc -p tsconfig.build.json --noEmit`、本卡文件 Prettier 检查通过。
- `npm run build` 在 Windows Prisma query engine DLL 重命名时再次报 EPERM；全仓 `npm run format:check` 因 6 个非本卡文件告警失败。

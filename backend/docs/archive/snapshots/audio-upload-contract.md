# M9-BE-02 音频上传与访问契约


状态：本机实现，待微信真机 m4a 与真实 COS 联调。依据 `m9-pm-01-book-audio-decisions.md` §五；沿用 M3 上传会话、私有对象和短期 access API，不新增并行上传链路。

- `POST /api/v1/uploads/sessions`：`category=AUDIO`，扩展名/MIME 接受 `.m4a`/`audio/mp4`、`.mp3`/`audio/mpeg`、`.aac`/`audio/aac`、`.webm`/`audio/webm`（MIME 大小写不敏感；允许 `audio/webm;codecs=opus` 等形式，服务端归一化为裸 MIME）。`UPLOAD_MAX_AUDIO_MB` 默认 10、只允许配置 1–10；**单个上传会话**仍仅 1 个 AUDIO 文件；同一 `batchId` 下 AUDIO 会话合计最多 **5** 个（再受活动 `contentRule.audio.maxCount` 约束，见 M9-PM-01 2026-11-24 修订），总大小仍受 `UPLOAD_MAX_TOTAL_MB` 约束。会话及 STS 凭证 10 分钟内有效，objectKey 仍为 `uploads/{ownerId}/{activityId}/{sessionId}.{extension}`。
- `POST /api/v1/uploads/sessions/:id/complete`：服务端 HEAD 核对 MIME（参数归一化后比较）、大小、ETag，检查文件头，并从私有对象解析时长：M4A 容器时间基、MP3/AAC 帧、WebM Segment/Info/Duration，或缺少 Duration 时从有效 Opus SimpleBlock 时间戳与帧长推算（须含音频轨、拒绝含视频轨）。无法解析、长度不完整、时长超过 600000 ms 返回 `CONFLICT`，不生成 File。成功后 `File.audioDurationMs` 持久化；客户端上报时长不作为真相。重复完成返回同一 fileId。真机样本如有其他合法封装，需先修订白名单及探测器。
- `GET /api/v1/files/:id`：返回 `audioDurationMs`，不返回 objectKey 或签名 URL。`POST /api/v1/files/:id/access` 传 `{mode:"PREVIEW"}` 获取最多 60 秒的私有音频播放 URL；到期重新申请。成功生成地址后写入 `AUDIO_ACCESS_GRANTED` 审计（fileId、actorId、requestId，不含 URL）；签名失败不记录“已授权”。未绑定上传音频限文件所有者且须有效活动成员；当前 ACTIVE 圈成员可按有效未屏蔽记录访问已放行的圈内绑定音频，不再仅限提交者/发起人；个人活动按自身授权策略。圈主/管理员的专用成员录音接口另有管理权和审计要求。无权或对象不存在返回 `RESOURCE_NOT_FOUND`。
- `FileService.assertBindable` 按同批 AUDIO 个数 ≤ 硬顶 5、已上传且服务端时长有效复核；M9-BE-03 再按活动 contentRule（含 `maxCount` 1–5、必填、时长）判断业务提交成功。`BOUND` 音频按既有清理规则排除孤儿清理；合规删除流程仍可显式处置。

迁移 `20261117100000_m9_be_02_audio` 增加枚举值与 `audio_duration_ms`（1–600000 检查）。回滚脚本仅在 AUDIO 会话/文件均为空时运行，重建原四值枚举并移除列；生产有数据时备份并前向修复。本卡不新增 Outbox 事件或队列；沿用 `Upload.SessionCreated.v1`、`Upload.SessionCompleted.v1` 和既有审计。旧图文/视频 API 字段保持兼容，`audioDurationMs` 为可空增量字段。

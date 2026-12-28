# M11-SLICE-01 圈主查看成员打卡（图文）契约


状态：**M11-BE-02 后端实现，待 FE 与正式 QA**。列表与详情保留 M11-BE-01 的录音数量及总毫秒时长；详情兼容增加当前有效版本 AUDIO 的 fileId/durationMs/canPlay，短期播放地址由独立鉴权接口申请。图文 D5/D6 见 [m11-pm-01-slice-decisions-20261117.md](../records/m11-pm-01-slice-decisions-20261117.md)，音频权限见 [m11-pm-02-owner-audio-decisions-20261117.md](../records/m11-pm-02-owner-audio-decisions-20261117.md)。

## API

```
GET /api/v1/groups/:groupId/members/:userId/checkins
  ?from=&to=&activityId=&bookId=&status=&page=&pageSize=

GET /api/v1/groups/:groupId/checkins/:submissionId
```

### 列表项

`submissionId, activityId, activityTitle, bookId?, bookTitle?, targetDate, submittedAt, status, recordingCount, totalAudioDurationMs, hasText, hasImages, summaryText, audioAvailable=false`。录音数与时长仅计算**当前版本**中 `BOUND` 且审核未拒绝的 AUDIO 文件；不返回音频文件 ID 或链接。`bookId` 过滤也只匹配当前版本；编辑前旧版本所选书不命中。

响应另含 `notice`（播放需逐项申请短期地址）。`status` 仅接受 `VALID|DELETED|REJECTED|VOIDED`；`from/to` 为有效 `YYYY-MM-DD` 且范围不超过 366 天；分页默认 1/20、最大 50。

### 详情

正文、非 AUDIO 附件元数据、地点名、`recordingCount`、`totalAudioDurationMs`、`audios: [{fileId,durationMs,canPlay}]`；通用 `files` 仍过滤 AUDIO；有可用录音时 `audioAvailable=true`。不含签名 URL / objectKey。播放见 [m11-be-02-audio-access-contract.md](m11-be-02-audio-access-contract.md)。

## 鉴权

| 规则 | 说明 |
| --- | --- |
| 调用者 | 群 `ACTIVE` 且 `role ∈ {OWNER, ADMIN}`（D5） |
| 解散群 | `403` |
| 普通 MEMBER | `403` |
| 目标用户 | 须有本群成员行；记录提交时间须落在当前保留的 `joinedAt` 至 `leftAt` 区间内（D6） |
| 活动范围 | 仅 `Activity.groupId = groupId`；个人活动不可经此接口泄露 |
| 与 allowViewOthers | **无关**；即使 false，OWNER/ADMIN 仍可看本群提交 |

## 扩展点

音频 access + 审计 → `M11-BE-02`；FE 播放器 → `M11-FE-01`。路径可复用详情，追加 audios access 子资源。

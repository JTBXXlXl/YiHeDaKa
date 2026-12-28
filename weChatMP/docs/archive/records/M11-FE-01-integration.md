# M11-FE-01 圈主查看成员录音播放


当时状态（对应开发阶段）：**本机 HTTP 联调通过**（`npm run integrate:m11-fe-01` → 9/9，2026-11-17）。已承接 `M11-SLICE-01` 列表/图文详情，按 `M11-BE-02` / `m11-pm-02-owner-audio-decisions` 开通 OWNER/ADMIN 有效录音短期播放与过期续签；无录音记录兼容；普通成员无入口。真机播放与 `M11-QA-01` 签收仍待。

## 当时实现与现行差异

- `services/group-member-checkins.ts`：详情 `audios`、`accessAudio`、徽章文案、附件过滤；错误映射
- `components/audio-player`：可选 `groupId` + `submissionId` 走群录音 access（否则仍用本人 `files/:id/access`）
- `pages/member-checkins`：列表展示录音徽标，去掉「录音能力未开通」
- `pages/member-checkin-detail`：内嵌播放器；图文附件区不含 AUDIO

## 当时的本机联调命令（旧脚本先核对现行契约）

```bash
# 前置：backend npm run start:dev，Postgres/Redis 健康，COS_MODE=local，local 登录可用
cd wechat-miniprogram
npm run check
npm run integrate:m11-fe-01
```

| 项 | 结果 |
| --- | --- |
| health / local login / 建圈活动与成员提交 | PASS |
| OWNER 列表含录音摘要；图文行 `audioAvailable=false` | PASS |
| OWNER 详情 `audios[].canPlay`；`files` 无 AUDIO；无永久 URL | PASS |
| OWNER/ADMIN `POST .../audio/:fileId/access` 取短期 URL 并可拉取字节 | PASS |
| MEMBER/outsider 列表或 access 403/404 | PASS |
| `GroupManagementLog` 出现 `AUDIO_PREVIEW_GRANTED` 且无 URL/密钥 | PASS |

## 按当前范围修订的手工验证项

- [ ] OWNER/ADMIN 点成员 → 列表有录音徽标 → 详情可播放；URL 过期后续签可重播
- [ ] 无录音图文详情无播放区，布局正常
- [ ] MEMBER 无「查看打卡」入口；直链 403
- [ ] `allowViewOthers=false` 仍可管理播放
- [ ] 播放失败文案清晰可重试；审计可在群管理日志查到
- [ ] 真机 aac/m4a 短期 URL（`M11-QA-01`）

## 自动化

- `npm run check`：角色门禁、附件过滤、徽章与 audios 归一化
- `npm run integrate:m11-fe-01`：本机 HTTP 联调（需后端与 local 登录）

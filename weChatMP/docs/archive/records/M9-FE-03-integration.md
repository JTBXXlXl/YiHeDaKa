# M9-FE-03 历史/详情录音播放


当时状态（对应开发阶段）：**本机 HTTP 联调通过**（`npm run integrate:m9-fe-03` → 10/10，2026-11-17）；**真机播放主路径通过**（2026-11-19，用户口述确认）。已按 M9-BE-04 / `checkin-history-contract.md` 展示书名摘要、录音徽标与详情播放器；短期 URL 仅通过 `POST /files/:id/access` 获取，过期自动续签；旧图文记录 `audio:null` 时布局与现网一致。`M9-QA-01` 全量签收仍待（权限/过期续签等分支）。

## 当时实现与现行差异

历史实现说明：- `services/checkin-history.ts`：`HistoryAudio`、`bookId/bookTitle`、徽章文案、非音频附件过滤、过期判定与播放错误映射

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。

- `components/audio-player`：idle / loading_url / playing / paused / ended / error；失败可重试；不落永久 URL
- `pages/history`：列表展示书名与「录音 m:ss」徽标
- `pages/checkin-detail`、`pages/checkin-versions`：录音播放区；附件列表排除 AUDIO

## 本机联调证据

```bash
# 前置：backend npm run start:dev，Postgres/Redis 健康，COS_MODE=local，local: 登录可用
cd wechat-miniprogram
npm run check
npm run integrate:m9-fe-03
```

| 项 | 结果 |
| --- | --- |
| health / local login / 活动邀请成员 | PASS |
| 历史条件：录音+书本提交种子 | PASS；现行：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。 |
| 本人日列表 `audio` + `bookTitle`，无 objectKey/凭证泄露 | PASS |
| 本人详情/版本 `canPlay=true` | PASS |
| 本人 `PREVIEW` access 可取短期 URL 并拉取字节 | PASS |
| 可见成员：`audio:null`、files 无 AUDIO、access 404 | PASS |
| 删除 `canPlay=false` → 恢复 `canPlay=true` | PASS |
| 旧图文记录 `audio:null` | PASS |

## 手工测试（部分执行 / 需真机）

- [x] 本人详情可见播放器，播放成功（2026-11-19 口述确认）
- [ ] URL 过期后续签可重播
- [ ] 其他可见成员：无播放入口（`audio` 为空），图文布局正常
- [ ] 旧无音频记录：无播放区、无录音徽标
- [ ] 删除后 `canPlay=false`：显示不可播放；恢复后可再播
- [ ] 越权 access：文案为「暂无权播放或资源不可用」，不暗示是否存在录音
- [x] 真机播放 aac/m4a 短期 URL 主路径（2026-11-19；M9-QA 全量仍待）

## 自动化

- `npm run check`：含徽章、过滤、过期判定与错误映射
- `npm run integrate:m9-fe-03`：本机 HTTP 联调（需后端与 local 登录）

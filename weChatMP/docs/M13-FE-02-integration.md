# M13-FE-02 任务今日/动态与受控播放

状态：**本机 HTTP 联调通过**（`npm run integrate:m13-fe-02` → 10/10，2026-11-18）。承接 `M13-PM-01` R2/R3/R6/R7 / `M13-BE-02`：任务详情下「今日｜动态」、模糊时间、分页、互看提示、音视频受控播放。真机播放与 `M13-QA-01` 仍待。

## 依赖

- BE：`GET /activities/:id/checkins/today|feed`；详情含录音摘要；`POST /files/:id/access`
- PM：`m13-pm-01-diary-feed-decisions-20261118.md`

## 实现要点

- `services/checkin-feed.ts`：列表契约、空态/互看文案、媒体标签、错误映射
- `pages/activity-detail`：资料区下 Tab；跨日/onShow 重拉；离页暂停；赞评数只读
- 播放：按需 `checkinHistoryService.detail` 取 AUDIO/VIDEO → `audio-player` / `video`；同时仅一条

## 本机联调

```bash
cd wechat-miniprogram
npm run check
npm run integrate:m13-fe-02
```

## 手工测试（未执行 / 需真机）

- [ ] 今日仅业务日记录；跨日回前台刷新
- [ ] 互看关闭：普通成员只见自己；OWNER/创建者可见
- [ ] 互看开启：ACTIVE 圈成员可见；待审/退圈不可见
- [ ] 音频切换/离页暂停；无权限「暂时无法播放」
- [ ] 分页加载更多稳定

# M11-SLICE-01 圈主查看成员图文打卡


当时状态（对应开发阶段）：**本机 HTTP 联调通过**（`npm run integrate:m11-slice-01` → 7/7，2026-11-17）。已交付成员打卡列表/详情页与圈详情入口；仅 OWNER/ADMIN。切片阶段无音频播放；录音播放升级见 `M11-FE-01` / `docs/M11-FE-01-integration.md`。契约对齐 `backend/docs/group-member-checkin-contract.md`。

## 当时实现与现行差异

- `services/group-member-checkins.ts`
- `pages/member-checkins`、`pages/member-checkin-detail`
- `pages/group-detail`：可管理角色点成员行 → 查看打卡

## 手工测试（未执行）

- [ ] OWNER/ADMIN 点成员进入列表；MEMBER 无「查看打卡」提示且直链 403
- [ ] 列表仅本圈活动；个人活动不出现
- [ ] 详情有正文/图文附件；无录音播放入口；见「录音能力未开通」
- [ ] `allowViewOthers=false` 的活动仍可查看
- [ ] 弱网失败可重试

## 自动化

- `npm run integrate:m11-slice-01`

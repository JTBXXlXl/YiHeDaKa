# M13-FE-03 赞 / 评 / 点评


当时状态（对应开发阶段）：**本机 HTTP 联调通过**（`npm run integrate:m13-fe-03` → 10/10，2026-11-18）。承接 `M13-PM-01` R4/R5/R7 / `M13-BE-03`：详情互动读写、失败回滚、动态快捷点赞。真机与 `M13-QA-01` 仍待。

## 依赖

- BE：`GET/PUT/DELETE /checkins/:id/like|comments|reviews|interactions`
- PM：`m13-pm-01-diary-feed-decisions-20261118.md`

## 当时实现与现行差异

- `services/checkin-interactions.ts`：契约、1–500 字校验、圈主门禁、错误映射
- `pages/checkin-detail`：赞（乐观回滚）、评论、圈主点评独立区
- `pages/activity-detail` 动态：快捷点赞（先读 likedByMe 再切换）+ 进详情评论

## 当时的本机联调命令（旧脚本先核对现行契约）

```bash
cd wechat-miniprogram
npm run check
npm run integrate:m13-fe-03
```

## 按当前范围修订的手工验证项

- [ ] 点赞/取消；失败计数回滚
- [ ] 空/超长评论拒绝；删除后计数下降
- [ ] 普通成员不可点评；OWNER 点评不进打卡正文
- [ ] 删除/作废后不可互动

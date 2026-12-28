# M5-FE-05 首页数据看板联调与手工验收


当时状态（对应开发阶段）：**本机 HTTP 联调通过**（`npm run integrate:m5-fe-05` → 11/11，2026-11-17）。已交付首页看板：今日待完成/已完成、最长连续、本月打卡、进行中活动，以及创建活动/创建圈子/模板中心/邀请码加入入口。

## 契约与口径

- 使用已批准 `GET /statistics/calendar/month`（跨活动 + 按活动）与 `GET /activities?status=PUBLISHED`。
- **无独立 `user_global_stats` 读接口**。最长连续取跨活动月历 `summary.maxStreak`（契约：各活动事实连续值最大值）；本月打卡取 `summary.completedDays`。
- 今日待办/已完成：对进行中 CHECKIN 活动分别查询当月历，读取当日 `INCOMPLETE`/`COMPLETED`（最多 20 个活动）。
- 若后续开放 `GET /statistics/global`（含 `currentStreak`），应替换“最长连续”数据源并保持 UI 字段不变。

## 命令

```bash
# 前置：backend 已启动，Postgres/Redis 健康，local: 登录可用
cd wechat-miniprogram
npm run check
npm run integrate:m5-fe-05
```

## 当时实现与现行差异

- `services/home-dashboard.ts`：看板组装、今日分类、指标卡片、错误映射。
- `pages/home`：登录门禁、快捷入口、邀请码加入、待办/已完成/进行中列表与空状态直达创建。

## 本机联调结果（2026-11-17）

| 项 | 结果 |
| --- | --- |
| health / local 登录 | PASS |
| 空用户看板 empty + 四卡为 0 | PASS |
| 历史条件：发布 CHECKIN×2 + SIGNIN | PASS；现行：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |
| 历史条件：打卡前：待办含 2 个 CHECKIN；SIGNIN 不进今日分类 | PASS；现行：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |
| 提交后：1 待办 / 1 已完成；本月打卡=1、最长连续=1 | PASS |
| 单活动当日 COMPLETED / INCOMPLETE | PASS |
| PUBLISHED 列表无泄漏 | PASS |
| 未登录统计/活动列表 401 | PASS |

自动化：`npm run check` 覆盖今日分类、指标组装与错误映射；`npm run integrate:m5-fe-05` 覆盖本机 HTTP 组装路径。

## 手工测试（未执行 / 需开发者工具或真机）

- [ ] 未登录：展示登录引导，不请求统计。
- [ ] 有进行中打卡：今日待完成可进提交页；完成后进入已完成列表。
- [ ] 指标四卡数值与月历/活动当日状态一致。
- [ ] 无活动空状态可直达创建；邀请码可跳转加入页。
- [ ] 弱网失败可重试；切换活动后回首页刷新。

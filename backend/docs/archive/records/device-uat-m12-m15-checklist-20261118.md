# M12–M15 真机实测清单（2026-11-18）


- 证据类型：微信小程序**真机** / 开发者工具真机调试 / 模拟器自动化；本机会话已修阻塞并完成可自动部分。
- 前置本机门禁：API `live/ready` 正常；Worker 已起；开发环境 API 指向局域网 `http://172.20.10.7:3000/api/v1`（`wechat-miniprogram/config/local-api.override.ts`），手机才能打到本机。

## A. 启动（本机已完成）

| 项 | 状态 | 证据 |
| --- | --- | --- |
| API ready | 通过 | `/api/v1/health/ready` → postgres/redis up |
| Worker | 通过 | `npm run start:worker` 进程在跑 |
| 开发者工具打开项目 | 通过 | `cli open --project wechat-miniprogram` |
| 预览二维码 | 通过 | `wechat-miniprogram/docs/device-uat-20261118/preview-qr.png` |
| 自动预览推送手机 | 已调用 | `cli auto-preview --auto-preview-type mobile` |
| 真机调试二维码 | 已生成 | `wechat-miniprogram/docs/device-uat-20261118/remote-debug-qr.jpg` |

## B. 用例结果

| # | 用例 | 自动/代理结果 | 真机点选（待手机确认） |
| --- | --- | --- | --- |
| 1 | 微信登录 | 登录页可打开（Automator） | |
| 2 | 搜索可发现圈 / 我的圈子 | circles + group-search 路由 OK | |
| 3 | 创建/编辑圈封面与标签 | group-create 路由 OK | |
| 4 | 圈子多任务列表与进入任务 | activity-entry / profile OK | |
| 5 | 创建计划并挂任务 | plan-list OK；M12 FE 联调全绿 | |
| 6 | 任务目标天数与规则版本提示 | M12/M13 FE 联调覆盖 | |
| 7 | 提交带标题日记 | checkin-submit OK；M13 FE 全绿 | |
| 8 | 今日/动态列表与录音播放 | activity-history 可进（未登录会回登录） | |
| 9 | 点赞/评论/圈主点评 | 依赖登录态真机；HTTP 侧历史联调已过 | |
| 10 | 任务/计划完成态 | **M14-FE-01 8/8×8 连续通过**（已修死锁重试） | |
| 11 | 圈主管理 | group-manage 路由 OK | |
| 12 | 新榜指标切换 | completion-leaderboard OK；M14-FE-03 8/8 | |
| 13 | 圈主统计与 Excel 导出 | stats/export 路由 OK；Worker 已验证 xlsx | |
| 14 | 提醒开关与订阅授权 | notifications 路由 OK；模板未配可延期 | |

Automator 汇总：`wechat-miniprogram/docs/device-uat-20261118/automator-sim.json`（14/14 页面冒烟）。

M12–M15 FE HTTP 联调：`wechat-miniprogram/docs/device-uat-20261118/m12-m15-integrate.json`（除修复前偶发 M14 外现已绿）。

## C. 已知延期（不算本轮阻断）

- ~~URL Link（需正式版小程序）~~ → **2026-11-19 真机复测通过**（见 `device-uat-checklist-20261116.md`）
- 真实 COS 云联调（若仍走本地存储）
- M15 真实微信订阅模板未配置时的推送发送
- Windows 防火墙入站 3000 需管理员权限时，若手机仍连不上 API，请手动放行或继续用同一热点

## D. 本轮代码修复（支撑真机）

- 历史/文件：互看成员不再拿到他人 AUDIO（对齐 M9-PM）
历史实现说明：- 补卡 / 日记 `title` 联调补齐

现行对应行为：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。

- 导出依赖 Worker
- 开发环境可覆盖局域网 API（`local-api.override.ts`）
- Postgres 死锁（打卡/完成态/`completion-rule`）：`withDeadlockRetry`，并修正 Prisma `P2010` 包装下的 `40P01` 识别
- 500 日志补充 message/stack（`api-exception.filter`）

## E. 手机扫码入口

1. **预览**：微信扫 `preview-qr.png`（或看开发者工具自动预览推送）
2. **真机调试**：扫 `remote-debug-qr.jpg`（开发者工具已 enable remote debug）
3. 确认详情里请求打到 `172.20.10.7:3000`，不要再用 `127.0.0.1`

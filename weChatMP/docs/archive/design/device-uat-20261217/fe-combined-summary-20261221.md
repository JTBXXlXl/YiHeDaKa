# FE Automator 联调汇总（2026-12-21）


## 环境

- 小程序 Automator：`ws://127.0.0.1:9420`
- 本机 API：`http://127.0.0.1:3000/api/v1`
- 内容安全：本轮为可写造数，将本机 API 以 `WECHAT_CONTENT_SAFETY_MODE=sandbox` 重启（live 下微信审核返回 `CONTENT_CHECK_UNAVAILABLE`，无法 POST 建圈/活动）
- 登录：开发者工具 `wx.login`（非 `local:`）

## 结果一览

| 套件 | PASS | FAIL | BLOCKED | SKIP / REDIRECTED | 报告 |
| --- | ---: | ---: | ---: | ---: | --- |
| P0 Automator smoke（首轮） | 16 | 0 | 2 | — | `p0-fe-smoke-20261221.json` |
| P0 seed BLOCKED 复测 | 2 | 0 | 0 | — | `p0-fe-seed-blocked-20261221.json` |
| 可视入口 UAT | 39 | 3* | 2 | 8 SKIP | `visible-features-uat-20261221.json` |
| 三页 FAIL 定向复测 | 2 PASS + 1 预期跳转 | — | — | — | `visible-features-retry-fails-20261221.json` |

\* 首轮 FAIL：服务协议、圈子编辑、圈子任务。定向复测后服务协议/圈子编辑均 PASS；圈子任务为兼容旧入口，`redirectTo` 计划列表（已把 UAT `expectAny` 改为接受该跳转）。

## 原 BLOCKED 页

| 页 | 原因（首轮） | 复测 |
| --- | --- | --- |
| 打卡编辑 | 路径误用 `/pages/checkin-edit`，且缺 `id` | `/feature-pages/checkin-edit/index?id=…` → **PASS** |
| 历史条件：补卡请求列表 | 工作区 `app.json` 曾去掉 makeup 四页注册 | 恢复注册后带 `activityId` → **PASS**；现行：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。 |

## 定向复测（同日）

历史验收原文：`visible-features-focus-retest-20261221.json`：去掉 `frequencyType` 后 SIGNIN 造数成功；圈子任务 → 计划列表、打卡编辑、补卡列表、签到加入均为 **PASS**。

现行对应行为：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。 签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。


## 仍 BLOCKED / 范围外

1. **帮助文章**：库内无文章数据（`helpArticleId=null`）
历史实现说明：2. **书籍 / 孤儿 / 平台页**：按范围 SKIP

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。


## 本轮代码/配置修正

- 恢复 `app.json` 中 `makeup-rule/apply/requests/submit` 四页
- `p0-fe-automator-smoke.cjs` / `p0-fe-seed-blocked.cjs`：打卡编辑改为 `feature-pages` 路径；seed 打开页改用 `wx.reLaunch`
历史实现说明：- `visible-features-uat.cjs`：圈子任务接受跳到计划列表；SIGNIN 造数去掉 `frequencyType`

现行对应行为：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。


## 当时建议（当前按正文修订后的范围执行）

1. 内容安全若需继续测 live，单独起探测账号；日常造数保持 sandbox
2. 可选：补帮助文章种子数据后再测帮助文章页
3. 可选：整包再跑 `visible-features-uat.cjs --connect` 刷新总计数

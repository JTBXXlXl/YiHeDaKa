# 本机可验收内容联调扫收（2026-11-18）


执行方式：仓库内自动化（Jest / `npm run check` / `integrate:*` HTTP 联调）。Cursor IDE Browser MCP 工具描述目录为空，**未**做浏览器页面验收；微信真机/开发者工具未执行。

## 总判

| 层级 | 结论 |
| --- | --- |
| 后端单元+集成 | **通过** 83 suites / 277 tests |
| 小程序 typecheck+单测 | **通过** 40 suites / 171 tests |
| 迁移状态（当前库） | **up to date**（65 migrations） |
| `verify:m12:migrations` | **失败**：空 schema 回放时 `m14_completion_facts` 依赖缺失的 `plan_rule_versions`（迁移顺序/依赖问题，不影响当前已部署库） |
| FE HTTP 联调（限速重跑后） | **31/34 脚本硬通过**；3 个失败见下 |
| BE HTTP 联调 | M4-QA-01 **23/26（3 soft）**；M5-BE-05 **19/19**；M10-QA-02 **13/15（2 soft）**；M10-BE-04 **16/16** |
| 里程碑 Accepted | **不可宣称**：真机、部分 Worker/导出、迁移隔离回放、P0/P1 全清仍缺 |

签收建议：**有条件通过本机可自动化门禁**；允许继续 M15-BE 本机/stub 开发；**不得**将本报告当作 M12/M13/M14/M15 QA Accepted。

## 本轮硬失败（仍可定位）

历史实现说明：1. **`integrate:m4-fe-05`**：补卡 submit 路径未带 `title`（非 `/checkins` 创建，公共注入未覆盖 makeup submit）。

现行对应行为：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。

2. **`integrate:m5-fe-04`**：导出任务长期 `PENDING`（本机 **Export Worker 未跑或未消费**）。  
3. **`integrate:m9-fe-03`**：`member-audio-hidden` 期望成员日列表 audio 为 null，实际仍见 `fileId`（互看/脱敏与 M9/M11 口径需对账）。  
4. **`verify:m12:migrations`**：隔离 schema 中 M14 完成事实迁移引用尚未创建的 `plan_rule_versions`。

## 已通过的代表性联调（节选）

- M2：`m2-fe-01` 16/16；`m2-fe-02-to-06` suite 通过  
- M3：`m3-fe-01` 9/9  
历史验收原文：- M4：`m4-fe-01` 10/10；`m4-fe-04` 9/10 soft；BE `m4-qa-01` 核心打卡/签到/补卡通过（WSS/真机 soft）

现行对应行为：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。

- M5：月历/年览/汇总/首页 FE 通过；导出下载依赖 Worker  
- M9–M11：读书/音频/榜/圈主查看多数脚本通过  
- M12：FE-01～04 本机通过（FE-04 重跑 9/9）  
- M13：FE-01～03 全部通过  
- M14：FE-01～04 全部通过（含统计导出任务创建；完成态/管理台/新榜）

## 环境与修正

- API：`http://127.0.0.1:3000` health/live OK；Postgres/Redis ready。  
- 批量联调曾触发登录 **429**；重跑时脚本间隔 3s。  
- M13 标题必填导致旧脚本失败：在 `wechat-miniprogram/scripts/lib/m2-integration-common.cjs` 与 backend `_inject-checkin-title.cjs` 对 `POST /checkins` 自动补 `title`（负例用 `omitTitle`）。  

## 明确未验收

- 微信真机：授权、订阅消息、录音播放、相册、WSS  
- 真实 COS / 公网 URL Link  
- M6 完整订阅发送与 M15 真推送  
- Mx-QA-01 PM 正式签收文书  
- 含历史数据的迁移回滚演练  

## 当时建议（当前按正文修订后的范围执行）

1. 启动 `start:worker` 后重跑 `integrate:m5-fe-04`。  
2. 给 m4-fe-05 makeup submit 补 `title`。  
3. 核对 m9-fe-03 成员音频脱敏是否与当前 feed/history DTO 一致。  
4. 修复 M12/M14 迁移对 `plan_rule_versions` 的依赖顺序后重跑 `verify:m12:migrations`。

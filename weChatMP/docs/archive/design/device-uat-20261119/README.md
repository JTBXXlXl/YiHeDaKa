# 设备实测记录（2026-11-19，第二轮）


## 环境

- 微信开发者工具：`cli open` 已打开项目
- Automator：`auto --auto-port 9442`
- API：已重启 `npm run start:api`；`/api/v1/health/live` OK
- 真机 API：`config/local-api.override.ts` → `http://192.168.1.30:3000/api/v1`
- 预览包：`preview-qr.png`（约 1.9 MB）

## A. 核心业务链路（HTTP）— **13/13 PASS**

脚本：`node scripts/device-uat-core-flow.cjs`  
证据：`core-flow.json`

| 步骤 | 结果 |
| --- | --- |
| 创建圈子 | PASS |
| 加入圈子 | PASS |
| 创建/发布计划 | PASS |
| 配置规则（草稿 update：目标天数 14、内容规则） | PASS |
| 创建/发布计划任务 | PASS |
| 创建/发布独立任务（无 planId） | PASS |
| 计划任务打卡 | PASS |
| 独立任务打卡 | PASS |
| 评论 + 互动可见 | PASS |

## B. 模拟器页面冒烟 — **14/14 PASS**

脚本：`EASYHE_AUTO_PORT=9442 node scripts/device-uat-automator.cjs --connect`  
证据：`automator-sim.json`

## C. 真机预览

1. 手机与电脑同一 WLAN（`192.168.1.30`）
2. 微信扫 `preview-qr.png`
3. 手测：创建圈 → 计划 → 规则 → 计划任务 / 独立任务 → 加入 → 打卡 → 评论

## 说明

无独立「微信开发者工具」MCP 插件；使用本机 `cli.bat` + `miniprogram-automator`。业务正确性以 HTTP 证据为准；真机 UI 手势需扫码完成。

# M14-FE-01 任务 / 计划 / 圈子今日完成态


当时状态（对应开发阶段）：**本机 HTTP 联调**（`npm run integrate:m14-fe-01`）。承接 `M14-PM-01` / `M14-BE-01`：四态完成展示、计划进度、圈子未配置隐藏总态。**本项目不再定义圈内完成规则**（无圈主配置必做集合入口）。

## 依赖

- BE：`GET /activities|plans|groups/:id/completion`
- PM：`m14-pm-01-completion-ranking-decisions-20261118.md`

## 当时实现与现行差异

- `services/completion.ts`：契约、文案、错误映射（只读；无 `completion-rule` 写入）
- `activity-detail` / `plan-detail`：今日完成横幅与进度
- `group-detail`：未配置隐藏已完成/未完成；不提供规则配置入口

## 当时的本机联调命令（旧脚本先核对现行契约）

```bash
cd wechat-miniprogram
npm run check
npm run integrate:m14-fe-01
```

## 按当前范围修订的手工验证项

- [ ] 无要求日显示「今日无打卡要求」，不显示未完成
- [ ] 圈子未配置不展示圈完成总态
- [ ] 页面无「配置规则 / 必做任务」入口

2026-12-16 用户变更：圈子必做配置入口及其编辑/保存逻辑已删除，计划不再显示必做进度。当天起计划无必做要求、圈子不配置必做集合，历史日按原规则保留。
2026-12-21：再次确认删除圈内规则定义能力（前端 `configureGroup` / 校验与文案清理）。

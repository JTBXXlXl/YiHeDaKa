# M14-FE-01 任务 / 计划 / 圈子今日完成态

状态：**本机 HTTP 联调通过**（`npm run integrate:m14-fe-01` → 8/8，2026-11-18）。承接 `M14-PM-01` / `M14-BE-01`：四态完成展示、计划必做进度、圈子未配置隐藏总态、圈主轻量规则配置。真机与 `M14-QA-01` 仍待。

## 依赖

- BE：`GET /activities|plans|groups/:id/completion`；`PUT /groups/:id/completion-rule`
- PM：`m14-pm-01-completion-ranking-decisions-20261118.md`

## 实现要点

- `services/completion.ts`：契约、文案、门禁校验、错误映射
- `activity-detail` / `plan-detail`：今日完成横幅与进度
- `group-detail`：未配置隐藏已完成/未完成；OWNER 可配置规则（次日生效）

## 本机联调

```bash
cd wechat-miniprogram
npm run check
npm run integrate:m14-fe-01
```

## 手工测试（未执行 / 需真机）

- [ ] 仅完成计划内一个必做：任务完成、计划未完成
- [ ] 无要求日显示「今日无打卡要求」，不显示未完成
- [ ] 圈子未配置不展示圈完成总态
- [ ] 圈主配置规则提示次日生效；成员不可配置

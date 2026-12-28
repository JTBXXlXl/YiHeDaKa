# M14-FE-03 完成榜（metricVersion=2）


当时状态（对应开发阶段）：**本机 HTTP 联调通过**（`npm run integrate:m14-fe-03` → 8/8，2026-11-18）。承接 `M14-BE-03` / `M14-PM-01`：指标、范围、周期切换与个人定位。不改写 M10 旧榜。真机与 `M14-QA-01` 仍待。

## 依赖

- BE：`GET /groups/:id/completion-leaderboard`
- 入口：圈子详情「完成榜」；旧「圈子排行」仍指向 M10

## 当时实现与现行差异

- `services/completion-leaderboard.ts`：契约、文案、错误映射、查询校验
- `pages/completion-leaderboard`：圈子/计划/任务 × 次数/累计/连续 × 周/月/累计；「我」高亮

## 当时的本机联调命令（旧脚本先核对现行契约）

```bash
cd wechat-miniprogram
npm run check
npm run integrate:m14-fe-03
```

## 按当前范围修订的手工验证项

- [ ] 默认圈子+有效次数+周榜可打开；零值成员可见
- [ ] 圈子累计/连续暂无数据时提示不可用
- [ ] 任务/计划切换不串数据；累计 ALL 无 period
- [ ] 「圈子排行」仍为旧五维榜

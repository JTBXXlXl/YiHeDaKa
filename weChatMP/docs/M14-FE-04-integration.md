# M14-FE-04 完成统计

状态：圈主完成统计（范围/周期/成员/分组筛选）。本项目不再提供数据导出。真机与 `M14-QA-01` 仍待。

## 依赖

- BE：`GET /groups/:id/completion-statistics`

## 实现要点

- `services/completion-statistics.ts` + `pages/completion-stats`
- 圈子详情「完成统计」入口（OWNER/ADMIN）

## 本机联调

```bash
cd wechat-miniprogram
npm run check
npm run integrate:m14-fe-04
```

## 手工测试（未执行 / 需真机）

- [ ] 圈主可按范围/周期/成员/分组查询；成员不可见
- [ ] 未配置圈规则时完成率显示「—」，次数仍可见

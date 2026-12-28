# M14-FE-04 完成统计


当时状态（对应开发阶段）：圈主完成统计（范围/周期/成员/分组筛选）。本项目不再提供数据导出。真机与 `M14-QA-01` 仍待。

## 依赖

- BE：`GET /groups/:id/completion-statistics`

## 当时实现与现行差异

- `services/completion-statistics.ts` + `pages/completion-stats`
- 圈子详情「完成统计」入口（OWNER/ADMIN）

## 当时的本机联调命令（旧脚本先核对现行契约）

```bash
cd wechat-miniprogram
npm run check
npm run integrate:m14-fe-04
```

## 按当前范围修订的手工验证项

- [ ] 圈主可按范围/周期/成员/分组查询；成员不可见
- [ ] 未配置圈规则时完成率显示「—」，次数仍可见

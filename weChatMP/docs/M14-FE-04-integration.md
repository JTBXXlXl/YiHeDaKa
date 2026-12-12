# M14-FE-04 完成统计与导出

状态：**本机 HTTP 联调通过**（`npm run integrate:m14-fe-04` → 8/8，2026-11-18）。承接 `M14-BE-04`：圈主完成统计筛选与 `GROUP_COMPLETION` 异步导出。真机与 `M14-QA-01` 仍待。

## 依赖

- BE：`GET /groups/:id/completion-statistics`；`POST /export-jobs`（`GROUP_COMPLETION`）
- 复用现有导出任务轮询/取消/下载

## 实现要点

- `services/completion-statistics.ts` + `pages/completion-stats`
- `services/export.ts` / `pages/export` 扩展 `GROUP_COMPLETION`
- 圈子详情「完成统计」入口（OWNER/ADMIN）

## 本机联调

```bash
cd wechat-miniprogram
npm run check
npm run integrate:m14-fe-04
```

说明：本机若 Export Worker 未常驻，导出任务可能停留在 `PENDING`；联调已验证创建与权限门禁。下载路径复用既有导出页，Worker 可用后即可完成。

## 手工测试（未执行 / 需真机）

- [ ] 圈主可按范围/周期/成员/分组查询；成员不可见
- [ ] 未配置圈规则时完成率显示「—」，次数仍可见
- [ ] 统计页导出跳转预填；Worker 跑通后可下载

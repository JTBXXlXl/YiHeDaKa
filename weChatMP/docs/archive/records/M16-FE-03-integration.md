# M16-FE-03 联调记录


历史验收原文：状态：**本机 HTTP Integrated（2026-11-19 `integrate:m16-fe-03` → 6/6）**；真机 / M16-QA ≠ Accepted。补充卡：承接 `M16-BE-02` 列表/计划任务摘要中的 `openToMembers`，在计划详情、圈独立任务、活动列表展示关模式短标签「仅受邀」。开模式不堆标签；不做计划默认值开关（PM R7）。

现行对应行为：圈内新活动必须关联计划；任务全部可选，requiredInPlan 固定 false，解绑与圈完成规则写入返回 404；历史查询/合法迁入保留。


## 交付

- `services/activities.ts`：`participationListHint`
- `services/plans.ts`：`PlanTask.openToMembers`
- `pages/plan-detail` / `group-detail` / `activities`：关模式标签
- 联调：`npm run integrate:m16-fe-03`

## 本机验收清单

- [x] 单测：`participationListHint`（`tests/m16-open-to-members.spec.cjs`）
- [x] `npm run integrate:m16-fe-03` → **6/6**
- [x] 活动列表：关模式 `openToMembers=false` → 短标签「仅受邀」；开模式 / 个人无标签
- [x] 圈内任务列表字段可用（group-detail 同源）
- [x] 计划详情任务摘要含 `openToMembers`，关模式可映射「仅受邀」
- [ ] 开发者工具：三页 UI 标签可见性抽验
- [ ] 真机主路径

## 参考

- 开工：`docs/m16-fe-03-kickoff-20261119.md`
- BE-02：`backend/docs/m16-be-02-reminder-candidates-20261119.md`
- 领取：`docs/m16-fe-claim-20261119.md`

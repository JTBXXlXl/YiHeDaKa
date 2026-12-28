# M12-FE-03 打卡计划 UI


历史验收原文：状态：**本机 HTTP 联调通过**（`npm run integrate:m12-fe-03` → 9/9，2026-11-18）。承接 `M12-PM-01` / `M12-BE-03`：计划列表/创建/详情、圈内独立任务与计划分区、创建任务可选 `planId`/`requiredInPlan`。真机与 `M12-QA-01` 仍待。

现行对应行为：圈内新活动必须关联计划；任务全部可选，requiredInPlan 固定 false，解绑与圈完成规则写入返回 404；历史查询/合法迁入保留。


## 依赖

- BE：`backend/docs/plan-contract.md`
- PM：`backend/docs/m12-pm-01-plan-task-decisions-20261118.md`

## 当时实现与现行差异

- `services/plans.ts`：列表/创建/更新/生命周期、bind/required/unbind、校验与错误映射
历史实现说明：- 页面：`plan-list` / `plan-create` / `plan-detail`；`group-detail` 打卡计划 + 独立任务分区

现行对应行为：圈内新活动必须关联计划；任务全部可选，requiredInPlan 固定 false，解绑与圈完成规则写入返回 404；历史查询/合法迁入保留。

历史实现说明：- `activity-create`：归属选择（独立 / 本圈计划）与「计划内必做」；文案明确单次打卡 ≠ 计划完成

现行对应行为：圈内新活动必须关联计划；任务全部可选，requiredInPlan 固定 false，解绑与圈完成规则写入返回 404；历史查询/合法迁入保留。

- 路由：`ROUTES.planList|planCreate|planDetail`，已登记 `app.json`

## 当时的本机联调命令（旧脚本先核对现行契约）

```bash
cd wechat-miniprogram
npm run check
npm run integrate:m12-fe-03
```

历史实现说明：覆盖：草稿对成员不可见、创建独立/计划内任务、发布计划不发布任务、bind/required/unbind、圈外 404、独立任务过滤兼容。

现行对应行为：圈内新活动必须关联计划；任务全部可选，requiredInPlan 固定 false，解绑与圈完成规则写入返回 404；历史查询/合法迁入保留。


## 按当前范围修订的手工验证项

- [ ] 当前验证：圈内新活动必须关联计划；任务全部可选，requiredInPlan 固定 false，解绑与圈完成规则写入返回 404；历史查询/合法迁入保留。（原测试项已被现行范围替代，不沿用原勾选为本轮结果。）
- [ ] 创建草稿 → 成员不可见 → 发布后成员可见；下属任务仍为草稿
- [ ] 当前验证：圈内新活动必须关联计划；任务全部可选，requiredInPlan 固定 false，解绑与圈完成规则写入返回 404；历史查询/合法迁入保留。（原测试项已被现行范围替代，不沿用原勾选为本轮结果。）
- [ ] 当前验证：圈内新活动必须关联计划；任务全部可选，requiredInPlan 固定 false，解绑与圈完成规则写入返回 404；历史查询/合法迁入保留。（原测试项已被现行范围替代，不沿用原勾选为本轮结果。）
- [ ] 任何成功打卡文案不得写成「计划/圈子已完成」
2026-12-16 用户变更：创建任务“计划内必做”、任务必做/选做标签及切换已删除，所有任务自愿参与；旧字段与路由仅做兼容且不能启用必做。typecheck/test:compile、plans/completion 相关 9 项测试通过；下文 2026-11-18 的必做界面与检查项仅为历史验收记录。本轮后端及本机证据见 `../backend/docs/m12-optional-tasks-20261216.md`，未做真机签收。

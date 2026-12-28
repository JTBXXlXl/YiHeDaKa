# M12-FE-04 目标天数与规则版本


当时状态（对应开发阶段）：**本机 HTTP 联调通过**（`npm run integrate:m12-fe-04` → 9/9，2026-11-18）。承接 `M12-BE-04` / `M12-PM-02` R3：任务目标打卡天数、详情进度文案、规则版本提示、已发布活动资料/目标可编辑且不误改冻结规则。真机与 `M12-QA-01` 仍待。

## 依赖

- BE：`activity-contract.md` M12-BE-04；`plan-contract.md` 版本字段
- PM：`m12-pm-02-group-profile-visibility-decisions-20261118.md` R3

## 当时实现与现行差异

- `services/activities.ts`：`targetCheckinDays` / `targetCheckinCompletedDays` / `ruleVersion` / `ruleEffectiveAt`；校验与文案助手
- `activity-create`：目标天数开关；已发布编辑模式仅提交标题/描述/封面/概述/目标
- `activity-detail`：进度文案 + 版本提示 +「编辑资料与目标」
- `plan-detail`：展示 `ruleVersion` + `ruleEffectiveAt`（无目标天数）

## 当时的本机联调命令（旧脚本先核对现行契约）

```bash
cd wechat-miniprogram
npm run check
npm run integrate:m12-fe-04
```

## 按当前范围修订的手工验证项

- [ ] 创建打卡任务设定/不设定目标天数
- [ ] 详情：未达成 / 已达成文案；达目标后仍可打卡
- [ ] 发布后改目标天数 → 规则版本递增；改时区/频率被拒
- [ ] 清除目标后进度不再展示

# M5-BE-01 日统计事实表实施边界（待联调）

## 依赖证据

任务计划规定 M5-BE-01 依赖 M5-PM-01 和 M4-BE-01；M5-PM-01 又依赖 M4-QA-01。截至 2026-11-16，代码库未发现 M4-QA-01 签收记录或 M5-PM-01 指标公式、边界例子和口径版本。M4-BE-01 已实现日计数事务。当前文档与实现的差异如下。

- 设计方案 8.12 要求日事实表保存 `required/completed/valid_submission_count/first_submitted_at/last_submitted_at/on_time/current_streak`；这些字段已在 `user_activity_daily_stats` 中，但只有计数和首末时间随提交及生命周期操作维护。
- `CheckinService.create` 将发生提交的日期 `required=true`，即使“应完成日”尚未按活动时区、频率和有效参与区间核算。未发生提交的应完成日没有事实行，不能直接从现有表计算应完成天数或完成率。
- `CheckinLifecycleService.changeStatus` 在删除、恢复、作废时重算计数与首末时间，但不重算 `on_time/current_streak`。M4-BE-08 补卡也会更新目标日计数，却未形成可直接供统计使用的 `completion_source` 标记。
- 补卡目标日若为周频率，现有 `CheckinService.create` 使用实际提交当天的星期做二次校验；申请阶段则使用目标日星期。两者可能冲突，M5 统计接入前应按目标业务日校正。

## 口径状态（已由 M5-PM-01 有条件冻结）

正式条目见 [m5-pm-01-statistics-metric-decisions.md](m5-pm-01-statistics-metric-decisions.md)。下列仅为索引，冲突时以该冻结文件为准：

1. `required`：自最新 `joined_at` 业务日起，按活动时区/频率；起止与入退日含边界；多段入退 v1 不并集。
2. `completed`：有效提交数>0；同日多次只计一个完成日。
3. `on_time`：首条有效普通提交落在当日时段窗；无窗则全日；补卡不计按时。
4. `current_streak`：只跨应完成日；非要求日不打断；默认补卡不恢复连续。
5. `completion_source` / `makeup_completed_days` / `metric_version=1`：普通优先于补卡；排行预留默认不计补卡。

## 待实施边界

统计口径签收后，在本卡独立迁移新增必要字段/约束及受保护回滚；将日事实重算收敛为 Statistics 领域服务，在普通打卡、补卡及状态变更事务内调用；使用按活动时区、频率、业务日期的纯函数测试和真实 PostgreSQL 并发/回滚测试。月、年和全局聚合留给 M5-BE-02。当前不对外开放未冻结统计 API，避免前端依赖错误口径。

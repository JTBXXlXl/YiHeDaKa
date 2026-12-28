# 圈子计划与任务关联契约

核对日期：2026-12-26。实现：[PlanController](../../../src/modules/plan/plan.controller.ts)、[DTO](../../../src/modules/plan/plan.dto.ts)、[PlanService](../../../src/modules/plan/plan.service.ts)。

## 计划字段与生命周期

创建字段为 name（2–60 字）、goal（可选，最多 500 字）、timezone（可选，默认 Asia/Shanghai）、startDate（YYYY-MM-DD，必填）、endDate（可选，不早于开始日）。计划使用日历日期；活动使用 targetCheckinDays 推导瞬时窗口，两个 DTO 不可混用。

生命周期 DRAFT → PUBLISHED → ENDED → ARCHIVED。计划发布/结束不自动发布或结束任务。草稿更新版本 1 快照；发布后的规则变更保留旧快照并推进版本。圈子解散时同事务结束已发布计划，解散后的草稿不能发布。

## 当前接口

所有路径以 /api/v1 为前缀，要求 Bearer；写入还须满足当前圈管理权。

- POST /groups/:groupId/plans：创建草稿，必须携带 Idempotency-Key，同键同参返回原计划，异参 409。
- GET /groups/:groupId/plans：分页；普通成员不见草稿，管理者按当前读取策略可见。
- GET /plans/:id：读取计划和 tasks；非管理者不见草稿任务。
- POST /plans/:id/update：编辑 DTO 允许的名称、目标、时区和日期，须符合当前状态与任务窗口。
- POST /plans/:id/publish、/end、/archive：执行对应生命周期操作。
- POST /plans/:id/tasks/:activityId/bind：将本圈 CHECKIN 任务绑定计划，必须有日期窗口交集。历史独立任务可经此路径迁入计划。
- POST /plans/:id/tasks/:activityId/required：只作旧客户端兼容；传 true、false 或省略的最终必做语义均为 false，不能恢复必做。
- POST /plans/:id/tasks/:activityId/unbind：已由 RetiredFeatureGuard 关闭，返回 404，不执行迁出写入。

## 自愿参与与历史统计

当前所有计划任务可选。requiredInPlan 在创建、绑定、读取与新规则快照中固定 false；无计划的个人活动为 null。圈内新任务必须关联 planId，不能再创建独立任务，也不能通过解绑产生独立任务。跨圈、个人活动和 SIGNIN 不能绑定计划。

业务日 2026-12-16 起计划必做完成口径为 NOT_REQUIRED，必做/完成任务数为 0，任务本身打卡和有效次数保留；此前业务日继续按历史规则版本计算。圈子完成规则写入也已关闭，历史完成查询仍保留。

## 审核、权限与事务

名称和目标文字先经内容审核。失败时保存本人 PLAN_EDIT 加密创建/编辑稿，计划不变；Controller 的创建稿和既有计划稿 update/retry 路径重新鉴权、审核，按版本在计划事务内消费。草稿箱流程见 [修改稿契约](content-safety-draft-contract.md)。

绑定、规则版本和 PlanTaskChange 记录按事务保存。无读取权/不存在 404，有读无管理权 403，非法状态或窗口冲突 409。本文不将源码存在、历史迁移记录或历史测试结果记作当前环境验收。

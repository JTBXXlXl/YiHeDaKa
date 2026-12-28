# M16-BE-01 实施记录


依据：`m16-pm-01-open-to-members-decisions-20261119.md`。状态：**Integrated（本机有条件）**。联调证据见 [m16-be-01-integration-20261119.md](m16-be-01-integration-20261119.md)。

- `activities.open_to_members` 为非空布尔列，默认 true，存量行自动获得 true。个人活动创建及更新忽略请求值并存 false；响应也显示 false。
- 群组任务创建默认 true；创建者可在草稿及已发布状态修改，立即生效，修改记录审计。已归档及已结束保持现有更新限制。
- CHECKIN、SIGNIN、补卡申请：开启时 ACTIVE 圈成员可直接参与，首次合法动作幂等创建或恢复 ACTIVE 活动成员（含 LEFT→ACTIVE）；关闭时仅 ACTIVE 活动成员可参与，圈内非活动成员返回 `ACTIVITY_MEMBERSHIP_REQUIRED` 403。圈外仍返回 404。
- 详情及列表 `canSubmit` 按参与门槛和发布时间窗计算。摘要及列表包含 `openToMembers`。
- 回滚脚本：`prisma/rollbacks/20261119020000_m16_be_01_open_to_members.down.sql`；回滚前须部署忽略该字段的旧版服务，回滚后仅可恢复原有统一直提语义。

## 验证

- 专项集成：`npx jest test/open-to-members.integration.spec.ts --runInBand --forceExit` **5/5 通过**。
- 2026-11-19 联调：同上 **5/5** + `integrate:m16-fe-01` **10/10** → Integrated（有条件）。
- M16 真机 UAT / 全量回归仍归 **M16-QA-01**，本卡不宣称 Accepted。

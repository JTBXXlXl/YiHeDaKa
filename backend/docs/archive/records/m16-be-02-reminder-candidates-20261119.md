# M16-BE-02 实施记录


依据 `m16-pm-01-open-to-members-decisions-20261119.md` R5/R8。

- 详情、摘要和列表已返回 `openToMembers`，`canSubmit` 与参与门槛一致。邀请提示使用活动详情字段，契约见 `activity-contract.md`。
- 未打卡提醒：群组任务开启时扫描 ACTIVE 圈成员；关闭时扫描同时为 ACTIVE 圈成员与 ACTIVE 活动成员的人。个人任务扫描 ACTIVE 活动成员。
- 创建意图前再次读取当前开关及成员资格；发送前再次复核，切换为关闭或退出活动后跳过待发意图并释放订阅预留。
- 验证：TypeScript 编译检查通过；`notification.worker.integration.spec.ts` 3 个用例通过，含关闭模式候选与发送前复核。数据库已执行 M16-BE-01 迁移。M16 真机 UAT 待汇合。

## 2026-11-19 复核补充

- 计划详情中的任务摘要也返回 `openToMembers`，供计划页直接展示参与模式。圈外仍只能按原有计划鉴权读取，未新增按 ID 查询入口。
- 已解散圈子的活动详情/列表 `canSubmit=false`，与实际提交入口一致。
- 通知集成补测：开启时仅圈成员可产生提醒意图；切换关闭且仍非活动成员时，发送前跳过并释放预留。
- 验证：`tsc -p tsconfig.build.json --noEmit` 通过；`notification.worker.integration.spec.ts` 3 例通过。`plan.api.e2e.spec.ts` 1 例通过。`plan.integration.spec.ts` 目前因既有 `GroupService` 构造参数过时无法编译，未计入本卡通过证据。

## 2026-11-19 再领

曾为 **Review（有条件）**。联调后见下节。

## 2026-11-19 联调

当时状态（2026-11-19）：**Integrated（本机有条件）**。证据见 `m16-be-02-integration-20261119.md`。

| 检查 | 结果 |
| --- | --- |
| `open-to-members.integration` | **5/5** |
| `notification.worker.integration` | **7/7**（含关模式候选；退圈 `MEMBERSHIP_INACTIVE`） |
| `integrate:m16-fe-02` | **10/10** |
| `integrate:m16-fe-03` | **6/6** |

补强：关模式提醒用例自包含；`deliver` 成员失效优先于窗口/硬过期，避免误记 `WINDOW_EXPIRED`。真机/`M16-QA` 仍待。

# M16-BE-01 本机联调记录（2026-11-19）


当时状态（2026-11-19）：**Integrated（本机有条件）**。不替代真机 UAT / `M16-QA-01` Accepted。

依据：`m16-pm-01-open-to-members-decisions-20261119.md`；实现见 `m16-be-01-open-to-members-implementation-20261119.md`。

## 复跑结果

| 层 | 命令 | 结果 |
| --- | --- | --- |
| DB/服务集成 | `npx jest test/open-to-members.integration.spec.ts --runInBand --forceExit` | **5/5 PASS** |
| HTTP 消费面 | `cd wechat-miniprogram && npm run integrate:m16-fe-01` | **10/10 PASS** |

本轮 API `health/live` 正常。

## 覆盖场景

| 项 | 结果 |
| --- | --- |
| 个人活动强制 `openToMembers=false`；非成员 404 | PASS（jest） |
| 开模式圈成员直提 + LEFT→ACTIVE 恢复 | PASS（jest） |
| 关模式圈内非活动成员 `ACTIVITY_MEMBERSHIP_REQUIRED` | PASS（jest + HTTP） |
| 历史条件：SIGNIN / 补卡同闸 | PASS（jest）；现行：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。 签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |
| 发布后切换开关 + `canSubmit` 即时生效 + 审计 | PASS（jest + HTTP） |
| 创建默认开 / 显式关 / 详情回显 | PASS（HTTP） |
| 关模式邀请后可提交 | PASS（HTTP） |

## 残留

- 真机主路径与 `M16-QA-01` 仍待。
- 不替代 M12–M15 QA 门禁。

## 复现

```bash
# backend
npx jest test/open-to-members.integration.spec.ts --runInBand --forceExit

# wechat-miniprogram（API :3000 就绪）
npm run integrate:m16-fe-01
```

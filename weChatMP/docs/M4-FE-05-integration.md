# M4-FE-05 补卡联调与手工验收

状态：**本机 HTTP 联调通过**（`npm run integrate:m4-fe-05` → 9/9，2026-11-17）。已交付补卡规则配置、申请/状态查询、待审批列表、审批/驳回与补交入口。契约对齐后端 `docs/makeup-contract.md`（M4-BE-08）。

## 入口

- 活动详情（CHECKIN + PUBLISHED/ENDED）：申请补卡；发起人：补卡规则、补卡审批
- 我的 → 我的补卡申请
- 待补交申请 → 补交页（复用打卡内容规则与上传组件）

页面：`pages/makeup-rule`、`pages/makeup-apply`、`pages/makeup-requests`、`pages/makeup-submit`。

## 依赖与风险

- 依赖 `M4-BE-08`：规则/申请/审批/补交 API + `MAKEUP_WINDOW_EXPIRED` / `MAKEUP_QUOTA_EXCEEDED`。
- `M4-PM-02` 尚未正式签收；前端按契约默认口径（需审批、月额 1、不恢复连续、不计榜）。
- 补交内容校验与普通打卡一致；ENDED 活动允许补交内容就绪（服务端仍做最终校验）。
- 申请与补交均使用 `Idempotency-Key`；弱网超时保留原键重试。

## 实现要点

- `services/makeup.ts`：类型、校验、权限门控、错误映射、API 客户端。
- 超窗口/超额度/已处理申请：前端按状态禁用操作，并以服务端错误码展示明确文案。
- 驳回必须填写原因；通过可选意见。

## 本机联调证据

```bash
# 前置：backend npm run start:dev，Postgres/Redis 健康，local: 登录可用
cd wechat-miniprogram
npm run check
npm run integrate:m4-fe-05
```

| 项 | 结果 |
| --- | --- |
| CHECKIN 活动发布 + 邀请成员 | PASS |
| 发起人开启补卡并同值再保存；成员不可改规则 | PASS |
| 成员申请过去目标日 + 幂等；我的列表 / 发起人待审批可见 | PASS |
| 审批前不可补交；非发起人不可审批；通过后补交 + 幂等 | PASS |
| 完成后不可再审批；驳回必填原因；驳回后不可补交/改判 | PASS |
| 超窗口 → `MAKEUP_WINDOW_EXPIRED` | PASS |
| 超月额度 → `MAKEUP_QUOTA_EXCEEDED` | PASS |

## 手工测试（未执行）

- [ ] 发起人开启补卡并保存规则；再次保存同值不报错。
- [ ] 成员申请过去目标日：成功后出现在「我的补卡申请」；待审批列表对发起人可见。
- [ ] 发起人通过后成员可补交；驳回后不可补交且显示原因。
- [ ] 超窗口申请/补交：提示「补卡窗口已结束」。
- [ ] 超额度：提示「补卡额度已用尽」。
- [ ] 已处理（通过/驳回/完成/过期）不可再审批。
- [ ] 弱网超时后重试申请/补交：复用同一幂等键，不重复创建。
- [ ] 补交成功后进入记录详情；实际提交时间与目标业务日均可见（详情页以服务端为准）。

自动化：`npm run check` 覆盖规则/申请校验、权限门控与错误映射；`npm run integrate:m4-fe-05` 覆盖本机 HTTP 主路径。

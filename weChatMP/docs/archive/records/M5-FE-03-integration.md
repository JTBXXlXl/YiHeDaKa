# M5-FE-03 发起人汇总页联调与手工验收


当时状态（对应开发阶段）：**本机 HTTP 联调通过**（`npm run integrate:m5-fe-03` → 28/28，2026-11-17）。已交付活动汇总（概览/成员/日期/文本复制/预设）与圈子活动横向汇总。契约对齐后端 `docs/summary-contract.md`（M5-BE-05）。真机视觉与里程碑签收仍待。

## 入口

- 活动详情（发起人 + CHECKIN + PUBLISHED/ENDED）→ 数据汇总
- 圈子详情（OWNER/ADMIN）→ 活动汇总

页面：`pages/summary/index`（`activityId` 或 `groupId`）。

## 当时实现与现行差异

- `services/summary.ts`：七类 API、区间校验、脱敏手机号门控、剪贴板复制。
- 成员/日期大列表分页；`includeMaskedPhone` 默认 false，无权限时关闭开关并提示。
- 文本名单由服务端生成，前端 `wx.setClipboardData` 复制，不本地长期保存。

## 本机联调证据

```bash
npm run integrate:m5-fe-03
```

| 项 | 结果 |
| --- | --- |
| FE 区间校验 + 手机号默认关闭 | PASS |
| 发起人 overview 七项指标与区间一致 | PASS |
| 成员列表默认无 `phoneMasked`；分页；`NAME_ASC`；`incompleteOnly` | PASS |
| 圈主 `includeMaskedPhone=true` 可读；成员请求 → `RESOURCE_NOT_FOUND` | PASS |
| 日期汇总与文本名单（含 incomplete）；`maxNames>30` → `VALIDATION_FAILED` | PASS |
| 圈管 `by-activity` 横向汇总；普通成员 → `RESOURCE_NOT_FOUND` | PASS |
| 预设保存 / 幂等 / 同名异内容 409 / 列表恢复区间与 incompleteOnly | PASS |
| 非发起人/局外人 overview → `RESOURCE_NOT_FOUND`；非法区间 400；未登录 `SESSION_INVALID` | PASS |

辅助：`npm run check` 覆盖区间、手机号门控与错误映射（M5-FE-03 helpers）。

## 手工测试（真机，未执行）

- [ ] 发起人打开活动汇总：概览七项与区间一致。
- [ ] 成员列表分页；仅未完成筛选；排序切换生效。
- [ ] 打开脱敏手机号：有权显示，无权提示且不残留字段。
- [ ] 日期汇总与文本名单生成/复制成功。
- [ ] 保存预设后可应用并恢复区间/维度。
- [ ] 圈管查看圈内活动横向汇总并可点进活动详情。
- [ ] 非发起人/非圈管入口不可见或接口 404。

## 签收边界

- 本卡：**本机 HTTP 联调通过**；不宣称 `M5-QA-01` 通过。
- 口径真源：后端 `docs/summary-contract.md` / `m5-pm-01-statistics-metric-decisions.md`。

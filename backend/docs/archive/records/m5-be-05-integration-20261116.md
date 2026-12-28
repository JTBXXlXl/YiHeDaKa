# M5-BE-05 本机接口联调记录（2026-11-16）


当时状态（2026-11-16）：**本机 HTTP 联调通过**（`npm run integrate:m5-be-05` → 19/19）。自动化回归：`summary.integration.spec.ts` + `summary.api.e2e.spec.ts` → 8/8。正式里程碑签收与 M5-FE-03 页面联调仍待完成。

## 命令

```bash
# API 已启动前提下
cd backend
npm run integrate:m5-be-05
```

## 覆盖场景

| 项 | 结果 |
| --- | --- |
| 建群 + 发布群 CHECKIN + DIRECT 邀请成员 | PASS |
| 发起人/成员打卡写入日事实 | PASS |
| overview / by-member / by-date / by-activity | PASS |
| 纯文本汇总 text | PASS |
| 非发起人/局外人 404 | PASS |
| 非法日期范围 400 | PASS |
| includeMaskedPhone 群活动可读路径 | PASS（本环境 200） |
| 预设保存 / 幂等 / 同名异内容 409 / 列表 | PASS |

## 联调中修复

HTTP 保存预设时，class-transformer 可能在 `filters` 上留下 `undefined` 可选字段，导致与库内 JSON 深度比较误判为冲突。`summary.service.ts` 的 `savePreset` 在比较与入库前将 filters/fields/sort 规范化为纯 JSON。

## 残留

- M5-FE-03 发起人汇总页手工/真机未执行
- M4-QA-01 / M5-PM-01 / M5-QA-01 正式签收未做
- 大群跨活动聚合性能未压测

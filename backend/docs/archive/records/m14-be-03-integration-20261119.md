# M14-BE-03 本机联调证据（2026-11-19）


当时状态（2026-11-19）：**Integrated（本机有条件）**。不替代 `M14-QA-01` / 真机；不宣称里程碑 Accepted。不改写 M10 `metricVersion=1`。

依据：`m14-be-03-design-20261118.md`；API `GET /groups/:id/completion-leaderboard`。

## 复跑结果

| 层 | 命令 | 结果 |
| --- | --- | --- |
| DB 集成 | `npx jest test/completion-leaderboard.spec.ts test/completion-fact.integration.spec.ts --runInBand` | **7/7 PASS**（零值成员与竞赛名次；双必做/删恢复投影；人为漂移修复；次数与事实一致） |
| HTTP 消费面 | `cd wechat-miniprogram && npm run integrate:m14-fe-03` | **8/8 PASS**（GROUP 周榜、未配规则的完成日校验、TASK/PLAN 范围、M10 旧榜 `metricVersion=1` 未动、圈外 404） |

本轮 API：`health/ready` 正常。

## 覆盖场景（对照验收要点）

| 验收要点 | 证据 |
| --- | --- |
| 同日多次仅增次数 | jest + FE：有效提交计数与投影一致 |
| 与完成事实一致 | jest：漂移回填后投影归零；删/恢复回落 |
| 任务/计划/圈 + 周/月等 | HTTP：GROUP 周榜；TASK/PLAN scope |
| 不碰 M10 旧榜 | HTTP：`metricVersion=1` untouched |

## 范围边界

- 本卡：v2 榜查询、日投影、回填/漂移校准。
- 非本卡：圈主统计/Excel（BE-04）；真机性能与跨时区归 `M14-QA-01`。

## 复现

```bash
npx jest test/completion-leaderboard.spec.ts test/completion-fact.integration.spec.ts --runInBand
cd ../wechat-miniprogram && npm run integrate:m14-fe-03
```

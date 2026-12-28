# M13-BE-03 本机联调证据（2026-11-19）


当时状态（2026-11-19）：**Integrated（本机有条件）**。不替代 `M12-QA-01` / 真机 / `M13-QA-01`。

依据：`m13-pm-01-diary-feed-decisions-20261118.md` R4/R5/R7；契约见 `api-contract.md`「M13-BE-03」；实现边界见 `m13-be-03-readiness-20261118.md`。

## 复跑结果

| 检查 | 结果 |
| --- | --- |
| `npx jest test/checkin-interaction.integration.spec.ts --runInBand` | **9/9 PASS**（点赞幂等/并发、评论幂等与软删、点评权限、互看开关、退圈只读、举报屏蔽、站内信去重） |
| `cd wechat-miniprogram && npm run integrate:m13-fe-03` | **10/10 PASS**（空评论拒、赞取消幂等、评论幂等、OWNER 点评、删评计数、撤回点评、外人 404） |
| API `health/live` + `ready` | postgres/redis up（本轮联调时） |

## 覆盖场景

| 项 | 层 | 结果 |
| --- | --- | --- |
| PUT/DELETE like 幂等；并发重试仍一赞；与 feed/详情计数一致 | jest + HTTP | PASS |
| 评论 Idempotency-Key；空内容拒；软删后计数下降 | jest + HTTP | PASS |
| OWNER/ADMIN 点评与撤回；普通成员不可点评 | jest + HTTP | PASS |
| 非可见/外人 → 404；退圈后互动只读 | jest + HTTP | PASS |
| 互看开关与两级回复边界 | jest | PASS |
| 举报屏蔽评论/打卡；不改写原打卡版本 | jest | PASS |
| 站内信去重与 inbox 归属 | jest | PASS |

## 范围边界

- 本卡：赞/评/点评模型与 API、软删、审计、幂等、权限重验；动态实时计数。
- 非本卡：今日/动态列表主体（BE-02）、真机播放与 `M13-QA-01`。

## 复现

```bash
# backend
npx jest test/checkin-interaction.integration.spec.ts --runInBand

# wechat-miniprogram（API 需在 :3000 就绪）
npm run integrate:m13-fe-03
```

# M6-BE-05 点赞一致性联调（2026-11-19）


任务依据：`docx/EasyHe-任务卡.md` M6-BE-05；设计说明见 `m6-be-05-like-consistency-20261119.md`。  
当时状态（2026-11-19）：**Integrated（本机有条件）**。真机与 `M6-QA-01`（不通过）未签收；**非 Accepted**。

## 本机证据

| 命令 | 结果 |
| --- | --- |
| `npx jest test/checkin-interaction.integration.spec.ts --runInBand --testTimeout=30000` | **9/9 PASS**（含六路并发赞、取消幂等、详情/动态计数一致） |
| `npm run integrate:m6-be-05`（`wechat-miniprogram`） | **7/7 PASS** |

HTTP 专卡覆盖：`health` / 登录 / fixture → 同用户六路并发 `PUT /like` 仍 `likeCount=1` → `GET .../interactions` 计数一致 → `DELETE /like` 幂等归零 → 两用户各赞一次 `likeCount=2`。

## 边界

- 计数源仍为 `checkin_likes` 实时 `count(*)`，无冗余计数列需校准迁移。
- 本机联调 ≠ Accepted；真机点赞与里程碑回归留给 `M6-QA-01`。

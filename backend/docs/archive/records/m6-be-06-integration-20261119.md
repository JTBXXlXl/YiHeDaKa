# M6-BE-06 本机联调证据（2026-11-19）


当时状态（2026-11-19）：**Integrated（本机有条件）**。不替代真机 / `M6-QA-01`。

依据：`m6-pm-02-nudge-interaction-decisions-20261119.md` R7；契约见 `api-contract.md`「举报与审核」；实现见 `m6-be-06-content-reports-20261119.md`。

## 复跑结果

| 检查 | 结果 |
| --- | --- |
| `npx jest test/checkin-interaction.integration.spec.ts --runInBand` | **9/9 通过**（含举报相关 3 例） |
| `npm run integrate:m6-fe-03`（小程序 HTTP） | **7/7 通过**（含 `report-hide`：自报拒绝、创建、审核 HIDE、占位） |

### 集成测覆盖（本卡）

| 用例 | 验收点 |
| --- | --- |
| reports a comment… | 创建、重复 409、非管 404、HIDE 占位「已屏蔽」、重复审核 409、`mine` |
| screens a reported submission… | 打卡 HIDE：动态/历史/互动对他人过滤，作者见占位 |
| soft-deletes a reported checkin… | `DELETE_SOFT` → `DELETED`、日统计归零、`Checkin.Deleted` Outbox（`source=CONTENT_REPORT`）、状态审计 |

## 范围边界

- 本卡：举报 CRUD/审核、HIDE 过滤、打卡 `DELETE_SOFT` 生命周期。
- 非本卡：平台 staff 队列（M7）、举报结果站内通知细节（M6-BE-07 已接线部分）、真机 UI（M6-FE-03/QA）。

## 复现

```bash
# backend
npx jest test/checkin-interaction.integration.spec.ts --runInBand

# wechat-miniprogram（API :3000）
npm run integrate:m6-fe-03
```

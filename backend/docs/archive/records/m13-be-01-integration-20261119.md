# M13-BE-01 本机联调证据（2026-11-19）


当时状态（2026-11-19）：**Integrated（本机有条件）**。不替代 `M12-QA-01` / 真机 / `M13-QA-01`。

依据：`m13-pm-01-diary-feed-decisions-20261118.md` R1；契约见 `api-contract.md`「M13-BE-01」；实现边界见 `m13-be-01-readiness-20261118.md`。

## 复跑结果

| 检查 | 结果 |
| --- | --- |
| `npx jest test/checkin.integration.spec.ts test/checkin-history.integration.spec.ts test/checkin.api.e2e.spec.ts --runInBand` | **12/12 通过**（含同键异标题 409、版本 title、历史/详情返回） |
| `npx jest test/export.integration.spec.ts -t "exports current record version…"` | **1/1 通过**（`ExportField.TITLE` 列 =「导出标题」） |
| `npm run integrate:m13-fe-01`（小程序 HTTP，API `:3000`） | **9/9 通过**（缺标题/超长拒、提交/详情/编辑新版本/历史标题） |
| teardown 修复 | `checkin`/`checkin-history` afterAll 补删 `userWeekly/MonthlyReadingStat`（Worker 投影残留 FK） |

## 范围边界

- 本卡：CHECKIN `title` 必填 1–40、版本写入、历史/详情、导出 `TITLE`、幂等摘要含标题、旧 `null` 可读。
- 非本卡：今日/动态列表（BE-02）、互动（BE-03）、真机录音/播放（QA）。

## 复现

```bash
# backend
npx jest test/checkin.integration.spec.ts test/checkin-history.integration.spec.ts test/checkin.api.e2e.spec.ts --runInBand
npx jest test/export.integration.spec.ts -t "exports current record version as a bounded text summary" --runInBand

# wechat-miniprogram（API 需在 :3000 就绪）
npm run integrate:m13-fe-01
```

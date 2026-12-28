# M7-BE-01 再领与本机联调（2026-11-19）


当时状态（2026-11-19）：**Integrated（本机有条件）**。不替代 `M6-QA-01` / 真机 / `M7-QA-01`。

依据：`m7-pm-01-help-guide-decisions-20261119.md`；写权限对齐 `m7-pm-02` 的 `PLATFORM_SUPER`；实现见 `m7-be-01-help-center-20261119.md`。

## 领卡结论

用户指定领取本卡。核对实现已齐（帮助六类 + A1–A12/FAQ 种子、用户查询/搜索、`PLATFORM_SUPER` 维护、引导 `guide_version=1`）。本轮复跑后升 **Integrated（本机有条件）**。

## 复跑结果

| 检查 | 结果 |
| --- | --- |
| `npm run db:migrate:status` | **PASS**（75 migrations，含 `20261119080000_m7_be_01_help_center`，schema up to date） |
| `npx jest test/help.integration.spec.ts --runInBand` | **3/3 PASS**（六类/17 文、搜索、草稿与隐藏类 404、普通用户写 403、超管发布审计、引导完成/跳过） |
| `npm run integrate:m7-fe-01` | **7/7 PASS**（分类、搜索、详情、引导、普通用户 manage 403） |

## 覆盖与边界

| 项 | 结果 |
| --- | --- |
| 用户只见已发布；隐藏分类下文章不可枚举 | PASS |
| 关键词搜索；空 `q` 空列表（契约） | PASS（jest/HTTP） |
| 维护 API 仅微信 `PLATFORM_SUPER` | PASS |
| 引导 `shouldShow` / COMPLETED / DISMISSED | PASS |
| 平台角色授予回收、跨运营 RBAC | 非本卡（M7-BE-03） |
| 真机帮助页 / `M7-QA-01` | 仍开放 |

## 复现

```bash
# backend
npm run db:migrate:status
npx jest test/help.integration.spec.ts --runInBand

# wechat-miniprogram（API :3000）
npm run integrate:m7-fe-01
```

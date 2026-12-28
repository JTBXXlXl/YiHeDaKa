# M5-BE-06 异步导出 HTTP 联调记录（2026-11-17）


当时状态（2026-11-17）：**本机联调通过（有 soft）**。对照 [export-contract.md](../snapshots/export-contract.md) 与 [本地验收](m5-be-06-local-acceptance-20261116.md)：导出创建/幂等/敏感确认、Worker 生成 XLSX、进度轮询、短期下载、取消与越权已在运行中的 API + Worker 上复跑。
真实腾讯云 COS、24h 过期等待与生产规模压测**未**执行，不得宣称 M5 里程碑 Accepted。

授权说明：用户指令「联调 M5-BE-06」。

## 环境

| 项 | 值 |
| --- | --- |
| API | `127.0.0.1:3000`，`health/ready` → postgres/redis **up** |
| Worker | `start:worker:dev`（`exports` 队列；本机存在并行 worker 进程） |
| 存储 | `COS_MODE=local`；真实 COS **未**联调 |
| 迁移 | 主库 **35/35** up to date |

## 证据

### 后端专项

```text
npx jest test/export.integration.spec.ts test/export.api.e2e.spec.ts --runInBand
→ 2 suites / 15 tests passed
```

### 迁移隔离校验

```text
npm run verify:m5-be-06:migrations
→ empty schema 35 migrations + export rollback/reapply verified (exit 0)
```

### 前端同路径联调

```text
cd wechat-miniprogram && node scripts/m5-fe-04-integration.cjs
→ 26/27 passed (1 soft)
```

| 项 | 结果 |
| --- | --- |
| MEMBER / DATE / RECORD / ACTIVITY 创建 | PASS |
| 敏感字段未确认 `FORBIDDEN` / 确认后可建 | PASS |
| 幂等复用 / 同键异参 `CONFLICT` | PASS |
| 取消活跃任务 / 取消幂等 | PASS |
| 轮询至 `SUCCEEDED` + 下载 XLSX（6030 bytes） | PASS |
| 成员/局外人创建拒绝；已成功不可取消；已取消不可下载 | PASS |
| 24h `EXPIRED` 门控 | **SOFT**：本机不实等 24h；单测 + FE `canDownloadExport` 覆盖 |

## Soft / 残留

| 项 | 说明 |
| --- | --- |
| 24h 过期实等 | 契约 soft；不阻断本机联调 |
| 真实 COS 私有桶 / STS / 签名 URL | 延期 |
| 大群组导出压测 | 未做；不得宣称生产性能已验 |

## 结论

M5-BE-06 **本机 HTTP + Worker 联调通过**。卡片可从「待联调」记为「本机已联调」；最终 Accepted 仍待真实 COS、过期实机证据与 M5-QA。

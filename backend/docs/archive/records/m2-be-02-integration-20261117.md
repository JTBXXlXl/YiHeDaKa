# M2-BE-02 群组管理 HTTP 联调记录（2026-11-17）


当时状态（2026-11-17）：**本机 HTTP 联调通过**。对照 [group-management-contract.md](../snapshots/group-management-contract.md) 与 [本地验收](m2-be-02-local-acceptance-20261114.md)，在运行中的 API（`127.0.0.1:3000`）复跑管理集成套件，并用 `integrate:m2-fe-02` 按 FE 同路径覆盖提升/降级、禁用恢复、退出、转让、解散。
**不得**宣称 M2 里程碑 Accepted 或真机 UAT 完成。

授权说明：用户指令「联调 M2-BE-02」。

## 环境

| 项 | 值 |
| --- | --- |
| API | `health/ready` → postgres/redis **up** |
| 登录 | `local:` 开发登录 |
| 契约 | `/api/v1/groups/:id/*` 管理写；转让/解散需 `confirm: true` |

## 证据

### 后端专项

```text
npx jest test/group-management.integration.spec.ts test/group.api.e2e.spec.ts --runInBand
→ 2 suites / 8 tests passed
```

### 前端同路径联调

```text
cd wechat-miniprogram && npm run integrate:m2-fe-02
→ 16/16 passed
```

| 项 | 结果 |
| --- | --- |
| health / local-login / create-group / seed-members | PASS |
| promote-admin / promote-idempotent / demote-admin | PASS |
| disable-member / members-active-only / management-logs / enable-member | PASS |
| forbid-disable-owner | PASS |
| member-leave | PASS |
| transfer-owner | PASS |
| dissolve / dissolve-idempotent | PASS |

## 已知产品边界（非本轮失败）

- `GET .../members` 仍仅 ACTIVE；禁用成员恢复入口依赖管理日志重建（见 FE `M2-FE-02-integration.md`）。
- 真机与开发者工具手工项未在本轮执行。

## 结论

M2-BE-02 **本机 HTTP 联调通过**；可从「待联调」记为「本机已联调」。最终 Ready/Accepted 仍待真机与 M2-QA。

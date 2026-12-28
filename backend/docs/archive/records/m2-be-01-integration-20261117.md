# M2-BE-01 群组 HTTP 联调记录（2026-11-17）


当时状态（2026-11-17）：**本机 HTTP 联调通过**。对照 [group-contract.md](../snapshots/group-contract.md) 与既有 [本地验收](m2-be-01-local-acceptance-20261114.md)，本轮在真实运行中的 API（`127.0.0.1:3000`）上复跑后端群组套件，并用前端同路径脚本 `integrate:m2-fe-01` 打通创建/幂等/可见性/申请审核。
**不得**据此宣称 M2 里程碑 Accepted 或真机 UAT 完成；私有邀请仍属 M2-BE-04，管理写操作属 M2-BE-02。

授权说明：用户指令「联调 M2-BE-01」。

## 环境

| 项 | 值 |
| --- | --- |
| API | `health/ready` → postgres/redis **up** |
| 登录 | `local:` 开发登录 |
| 契约 | `/api/v1/groups*`，`Idempotency-Key` 8–80 |

## 证据

### 后端专项

```text
npx jest test/group.integration.spec.ts test/group.api.e2e.spec.ts --runInBand
→ 2 suites / 8 tests passed
```

### 前端同路径联调

```text
cd wechat-miniprogram && npm run integrate:m2-fe-01
→ 16/16 passed
```

| 项 | 结果 |
| --- | --- |
| health / local-login | PASS |
| 空名称校验 `VALIDATION_FAILED` | PASS |
| 创建群 + 同键同参幂等 + 同键异参 `CONFLICT` | PASS |
| OWNER 详情 / 可发现群公开摘要 | PASS |
| 私有群 ID 猜测 `RESOURCE_NOT_FOUND` | PASS |
| 申请 PENDING → 申请列表分页 → 非成员不可读申请 | PASS |
| 批准 / 重复批准 `CONFLICT` | PASS |
| 成员分页；开启目录后 MEMBER 可读 | PASS |

## 范围外 / 残留

- 真机微信登录与页面手工 UAT（见 FE `M2-FE-01-manual-test.md`）未在本轮执行。
- 退出/移除/禁用/转让/解散：M2-BE-02。
- 私有群邀请码加入：M2-BE-04。
- 里程碑门禁仍依赖 M2-QA 汇合与既有真机缺口。

## 结论

M2-BE-01 **本机 HTTP 联调通过**；本地实现 + FE 契约路径证据齐全。卡片可从「仅本地验收 / 待联调」推进为「本机已联调」；最终 Ready/Accepted 仍待真机与 M2-QA。

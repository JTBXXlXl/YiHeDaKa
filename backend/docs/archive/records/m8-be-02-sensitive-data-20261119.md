# M8-BE-02 敏感数据安全检查（2026-11-19）


依据：`docx/EasyHe-任务卡.md` M8-BE-02。前置 `M7-QA-01` **未通过**；用户「领取下一个任务」按 M8 链有条件开工。状态：**Self Test（有条件）**。不宣称 Accepted。

## 验收对照

| 要求 | 结论 | 证据 |
| --- | --- | --- |
| 手机号存储加密、接口脱敏、ACTIVE hash 唯一 | 已有；烟雾复跑 | `phone-binding.integration`；契约 `phone-binding-contract.md` |
| 位置：非本人/非发起人无精确坐标 | 已有 | `location.policy` + `sensitive-data` 烟雾；`location-contract.md` |
| 文件短期 URL，过期可证明 | 已有 | `storage.gateway` 60s 过期；`sensitive-data` 复证 |
| 导出敏感字段需确认 + 权限 | 已有 | `export.integration`（`PHONE_MASKED` + `sensitiveConfirmed`） |
| 日志/审计无明文 token/手机号/坐标键 | 已有 | `redaction` + `AuditService` 写入脱敏；`sensitive-data` 落库断言 |
| 密钥轮换 | **本机已交付（有条件）** | 双钥解密 + previous pepper 查重 + `npm run phone:reencrypt`；见 `m8-be-02-key-rotation-20261120.md`；≠ KMS/生产 Accepted |

## 交付

- `test/sensitive-data.integration.spec.ts`：位置展示、审计落库脱敏、日志脱敏、本地短链 60s 过期
- `npm run integrate:m8-be-02`：上述 + redaction / location.policy / storage.gateway / phone-binding / export

## 验证

```text
npm run integrate:m8-be-02
```

**42/42 PASS**（2026-11-19：`sensitive-data` + redaction + location.policy + storage.gateway + phone-binding + export）。

## 未做

- 云 KMS / 生产实跑轮换（Runbook 与工具已有，生产执行另授权）
- COS 真链签名在公网过期探测（本机 local/COS mock 已覆盖 TTL 语义）
- M7-QA / M8-QA 真机与累加签收

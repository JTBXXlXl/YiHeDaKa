# M8-BE-03 账号注销 — 本机验收（有条件）


依据：`docx/EasyHe-任务卡.md` M8-BE-03；[m8-pm-01-account-deletion-decisions-20261119.md](m8-pm-01-account-deletion-decisions-20261119.md)（2026-11-20 用户确认，有条件冻结）；契约 [account-deletion-contract.md](../snapshots/account-deletion-contract.md)。

当时状态（2026-11-19）：**Self Test（有条件）**。不宣称 Accepted / 里程碑通过。条件：M7/M8 QA 与 FE 注销页／帮助文案另计。

---

## 一、交付摘要

| 项 | 结果 |
| --- | --- |
| PM 规则 | R1–R5 有条件冻结，写路径按此实现 |
| 迁移 | `20261120090000_m8_be_03_account_deletion` + rollback |
| API | `GET /api/v1/me/account-deletion/preflight`；`POST /api/v1/me/account-deletion` `{ confirm: true }` |
| 同步 | `DELETED` + 匿名化 + 撤会话 + 手机 scrub + 位置擦除 + 取消导出 + 删提醒/授权/收件箱 + 入队 `ACCOUNT_DELETION` 文件清理 |
| Worker | 既有 `file-cleanup` 处理 `ACCOUNT_DELETION`；物理删对象时不把 upload_session 标 EXPIRED（与 COMPLIANCE 同，元数据保留） |
| 测试 | `npm run integrate:m8-be-03` |

## 二、验收对照

| 验收点 | 预期 | 证据 |
| --- | --- | --- |
| A1 阻断 OWNER/平台角色 | preflight `canDelete=false`；confirm 409 + blockers | `account-deletion.integration.spec.ts` |
| A2 注销后 token/会话失效 | 会话 `revokedAt` 非空 | 同上 |
| A3 匿名化与 openid 释放 | nickname=已注销用户；openid=`deleted:{id}`；可同 openid 新建用户 | 同上 |
| A4 手机密文清除 | ciphertext/hash/mask 占位；status UNBOUND | 同上 |
| A5 文件入队 | `FileDeletionReason.ACCOUNT_DELETION`；file→DELETING | 同上 |
| A6 审计无 PII | `AUTH_ACCOUNT_DELETED` metadata 无手机号 | 同上 |
| A7 幂等 | 再 confirm 200 且不重复审计 | 同上 |

## 三、明确未做 / 条件

- FE 注销页、帮助中心 PRIVACY_ACCOUNT 文案、微信审核素材：不在本卡。
- 冷静期、自动解散/转让圈子、活动 OWNER 转让 API：首期不做（PM R5/§五）。
- Accepted 须 QA/PM 签收。

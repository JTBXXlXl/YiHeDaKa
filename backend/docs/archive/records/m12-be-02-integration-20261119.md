# M12-BE-02 本机联调记录（2026-11-19）


当时状态（2026-11-19）：**Integrated（本机有条件）**。不替代真机 UAT / `M12-QA-01` Accepted。

依据：`m12-pm-02-group-profile-visibility-decisions-20261118.md`；契约见 `group-contract.md` / `activity-contract.md` / `file-contract.md` M12-BE-02 增量。

## 复跑结果

| 层 | 命令 | 结果 |
| --- | --- | --- |
| 历史条件：DB/服务集成 | `npx jest test/activity.integration.spec.ts -t "binds profile media" --runInBand --forceExit` | **1/1 PASS**（封面/标签、私有封面鉴权、概述媒体绑定/解绑、`checkinUserCount`、search/mine）；现行：圈内新活动必须关联计划；任务全部可选，requiredInPlan 固定 false，解绑与圈完成规则写入返回 404；历史查询/合法迁入保留。 |
| HTTP 消费面 | `cd wechat-miniprogram && npm run integrate:m12-fe-02` | **9/9 PASS** |
| 主库迁移 | `npx prisma migrate status` | **up to date**（75） |
| 类型 | `npx tsc -p tsconfig.build.json --noEmit` | **PASS** |

本轮 API `health/live` 正常。

## HTTP 覆盖（FE-02）

| 项 | 结果 |
| --- | --- |
| 创建可发现圈带 `tags`；PATCH 标签 | PASS |
| `GET /groups/search` 仅可发现；私有不泄露 | PASS |
| `GET /groups/mine` 含 ACTIVE 成员圈 | PASS |
| 详情 `tags` / `memberCount` | PASS |
| 私有圈非成员详情 404 | PASS |
| 圈内任务 `checkinUserCount` / `overviewMediaFileIds` | PASS |
| 搜索空态 | PASS |

## 残留

- 同文件另有用例 `enforces group creation and activity object permissions` 因 `canSubmit` 期望与 M16 `openToMembers` 默认行为不一致失败，**非本卡范围**，未计入本卡通过证据。
- `npm run verify:m12:migrations` 在隔离 schema 全量 deploy 时于 `20261118110000_m14_completion_facts` 缺 `plan_rule_versions` 失败；主库 `migrate status` 已齐，结构回滚演练不作为本卡阻塞。
- 真机封面上传/预览与 `M12-QA-01` 仍待。

## 复现

```bash
# backend
npx jest test/activity.integration.spec.ts -t "binds profile media" --runInBand --forceExit
npx prisma migrate status
npx tsc -p tsconfig.build.json --noEmit

# wechat-miniprogram（API :3000 就绪）
npm run integrate:m12-fe-02
```

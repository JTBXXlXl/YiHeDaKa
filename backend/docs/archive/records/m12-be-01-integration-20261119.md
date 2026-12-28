# M12-BE-01 本机联调记录（2026-11-19）


范围：`GET /api/v1/activities?groupId=` 分页筛选、成员/草稿鉴权、跨圈与退圈 404。承接既有本地自测 `m12-be-01-local-acceptance-20261118.md`。**≠ M12-QA / Accepted。**

## 结果

| 项 | 结果 |
| --- | --- |
| `npm test -- --runTestsByPath test/activity.integration.spec.ts` | **7/7 通过** |
| `npm run integrate:m12-fe-01`（小程序 HTTP，覆盖本卡契约） | **10/10 通过** |
| API `health/ready` | postgres / redis up |

## 本轮修复（支撑联调）

1. `test/activity.integration.spec.ts`：`GroupService` 补 `AvatarUrlPresenter` 桩（与 `plan.integration.spec.ts` 一致），消除 TS2554 导致套件无法启动。
2. 同文件权限用例：`canSubmit` 期望改为 `true`，对齐 **M16** 默认 `openToMembers=true`（有效圈成员可提交）。

## 契约核对（FE 脚本）

- 同圈多任务 `pageSize=1` 分页、`total` 正确
- 草稿仅创建者可见；成员只见已发布
- 非成员 / 跨圈 / 退圈后 → `RESOURCE_NOT_FOUND`
- 带 `groupId` 创建后列表可回查

## 状态

本机联调通过 → 任务卡可升 **Review / Integrated（本机）**；真机与 `M12-QA-01` 仍待（部分真机证据见 `device-uat-m12-m14-partial-20261119.md`）。

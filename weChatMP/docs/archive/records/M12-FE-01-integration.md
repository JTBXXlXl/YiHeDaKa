# M12-FE-01 圈子详情多任务列表


当时状态（对应开发阶段）：**本机 HTTP 联调通过**（`npm run integrate:m12-fe-01` → 10/10，2026-11-18）。承接 `M12-BE-01`：`GET /activities?groupId=` 分页筛选与成员/草稿鉴权。圈子详情展示多任务、分页、进入任务、圈主/管理员圈内创建、回页刷新。真机与 `M12-QA-01` 签收仍待。

## 依赖

- BE：`M12-BE-01`（`activity-contract.md` `groupId` 筛选）
- 页面：`pages/group-detail`、`pages/activity-create?groupId=`
- 服务：`services/activities.ts` `activityListQuery` / `list(..., groupId)`

## 当时实现与现行差异

- 有效圈成员可见「圈内任务」；`OWNER/ADMIN` 显示「创建任务」并带上 `groupId`
- 任务分页 `pageSize=20`，「加载更多」追加；`onShow` 在已有角色时重拉第一页（创建后回页刷新）
- 空态：暂无任务；失败可重试；非成员/解散圈不展示任务区
- 草稿可见性、跨圈/退圈拒绝均由服务端保证；FE 不枚举无权列表

## 当时的本机联调命令（旧脚本先核对现行契约）

```bash
# 前置：backend npm run start:dev，Postgres/Redis 健康，local 登录可用
cd wechat-miniprogram
npm run check
npm run integrate:m12-fe-01
```

| 项 | 结果 |
| --- | --- |
| health / local login / 建圈与两已发布+一草稿 | PASS |
| 成员 `pageSize=1` 两页拿到两任务且不含外圈 | PASS |
| 成员列表含已发布、不含他人草稿与外圈任务 | PASS |
| 创建者列表含本人草稿 | PASS |
| 非成员 / 跨圈 `groupId` → `RESOURCE_NOT_FOUND` | PASS |
| 成员退圈后再查 → `RESOURCE_NOT_FOUND` | PASS |
| 圈内带 `groupId` 创建后列表可见 | PASS |

## 手工测试（未执行 / 需真机或开发者工具）

- [ ] 0 任务空态；创建 1 个后回圈详情可见；再创建多个可分页「加载更多」
- [ ] 点任务进入详情；普通成员无「创建任务」；非成员公开摘要无任务区
- [ ] 断网/失败显示错误与重试；退圈后无权再看圈内任务
- [ ] 草稿仅创建者在圈列表可见（另一成员不可见）

## 自动化

- `npm run check`：含 `activityListQuery` 的 `groupId` 拼装单测
- `npm run integrate:m12-fe-01`：本机 HTTP 联调（需后端与 local 登录）

# M14-FE-02 圈主管理台


当时状态（对应开发阶段）：**本机 HTTP 联调通过**（`npm run integrate:m14-fe-02` → 9/9，2026-11-18）。承接 `M14-BE-02` / `M13-FE-03`：管理台枢纽、成员检索、分组、细粒度授权、点评入口。真机与 `M14-QA-01` 仍待。

## 依赖

- BE：`GET /groups/:id/members?q&role&categoryId`；`/member-categories*`；`/members/:userId/capabilities*`
- 点评：M13 `POST /checkins/:id/reviews`（OWNER/ADMIN；成员侧 404）

## 当时实现与现行差异

- `services/group-member-categories.ts` / `group-member-capabilities.ts`
- `group-management-policy.ts`：`MANAGE_MEMBERS` / `MANAGE_CATEGORIES` 门禁
- `pages/group-manage`：资料/邀请/计划、申请、分组、搜索筛选、授权、查看打卡

## 当时的本机联调命令（旧脚本先核对现行契约）

```bash
cd wechat-miniprogram
npm run check
npm run integrate:m14-fe-02
```

## 按当前范围修订的手工验证项

- [ ] 圈主：创建分组、分配成员、按分组筛选
- [ ] 圈主：向普通成员授予/回收两项能力；ADMIN 不可被授
- [ ] 授权成员可禁用/恢复普通成员；不可设管/转让
- [ ] 管理台进入成员打卡详情可点评；普通成员不可点评

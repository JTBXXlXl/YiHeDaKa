# M12-BE-01 本地自测记录（2026-11-18）


范围：`GET /api/v1/activities` 的 `groupId` 分页筛选、圈成员权限、草稿可见性和接口契约。

- 同圈两个已发布任务在 `pageSize=1` 时分两页返回，`total=2`；其他圈任务不混入。
- 圈内草稿仅创建者可见；非成员和跨圈请求返回 `RESOURCE_NOT_FOUND`。
- 成员退圈后再次查询返回 `RESOURCE_NOT_FOUND`。
- `npm test -- --runTestsByPath test/activity.integration.spec.ts`：6 项通过。
- `npx tsc -p tsconfig.build.json --noEmit`：通过。

`npm run build` 的 Prisma generate 在 Windows 重命名 query engine DLL 时遇到 `EPERM`；随后直接运行 TypeScript 构建检查通过。圈子详情的真机联调属于 M12-FE-01，尚待执行。

---

**2026-11-19 联调续测：** 见 `m12-be-01-integration-20261119.md`（专项 7/7 + FE HTTP 10/10；已修测试桩与 M16 `canSubmit` 期望）。

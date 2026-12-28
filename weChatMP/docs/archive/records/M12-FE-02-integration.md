# M12-FE-02 圈子发现与资料


当时状态（对应开发阶段）：**本机 HTTP 联调通过**（`npm run integrate:m12-fe-02` → 9/9，2026-11-18；2026-11-19 与 BE-02 联调复跑仍 9/9）。承接 `M12-PM-02` / `M12-BE-02`：搜索可发现圈、我的圈子、圈封面/标签/圈主资料、任务封面与概述媒体、打卡人数。BE 侧见 `backend/docs/m12-be-02-integration-20261119.md`。真机与 `M12-QA-01` 仍待。

## 依赖

- BE：`group-contract.md` / `activity-contract.md` M12-BE-02 增量
- PM：`m12-pm-02-group-profile-visibility-decisions-20261118.md`

## 当时实现与现行差异

- `services/groups.ts`：`search` / `mine` / `update(PATCH)`、标签校验、成员操作文案；`withdrawPending` 经幂等 apply 取申请 id
- `services/activities.ts`：`coverFileId` / `overviewMediaFileIds` / `checkinUserCount`
- `services/profile-media.ts`：资料图上传与短期 PREVIEW（失败占位）
- 页面：`circles` 我的列表 + 搜索入口；`group-search`；`group-edit`；`group-create` / `group-detail` 封面标签；`activity-create` / `activity-detail` 封面与概述图

## 当时的本机联调命令（旧脚本先核对现行契约）

```bash
cd wechat-miniprogram
npm run check
npm run integrate:m12-fe-02
```

## 按当前范围修订的手工验证项

- [ ] 搜索仅可发现圈；私有圈不出现；空态「未找到相关圈子」
- [ ] 我的圈子含 ACTIVE 与 PENDING；分页与封面占位
- [ ] 圈主编辑封面/标签；封面失败仍可看详情
- [ ] 任务封面与概述图预览；打卡人数展示
- [ ] 非成员不可读圈内任务媒体

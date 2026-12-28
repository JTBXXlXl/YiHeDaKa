# M2-FE-01 联调与手工验收


当时状态（对应开发阶段）：**接口联调已通过；微信开发者工具核心手工项已通过（2026-11-14）**。剩余扩展手工项与真机验收**暂缓**。

## 接口联调证据（2026-11-14）

- 后端：本机 `http://127.0.0.1:3000/api/v1`（Postgres + Redis 已起，`npm run start:dev`）
- 前端适配：`config/env.ts` 开发环境指向上述地址；开发态提供本地联调登录
- 后端配合：无 `WECHAT_APP_ID/SECRET` 时接受 `local:<id>.<nonce>`（非 production）
- 命令：`node scripts/m2-fe-01-integration.cjs` → **16/16 passed**

已覆盖：

- [x] 空白名称创建 → `VALIDATION_FAILED`
- [x] 创建可发现圈；创建者 `myRole=OWNER`
- [x] 同 `Idempotency-Key` 同参复用同一圈；同键异参 → `CONFLICT`
- [x] OWNER 详情完整；非成员可发现圈公开摘要（无 `myRole`）
- [x] 私有圈 ID 猜测 → `RESOURCE_NOT_FOUND`
- [x] 申请加入 → `PENDING`；OWNER 分页申请；非成员查申请被拒绝
- [x] 批准后成员增加；重复批准 → `CONFLICT`
- [x] 成员分页 `pageSize=20`；开启目录后 MEMBER 可看成员

## 微信开发者工具手工验收（2026-11-14）

- [x] 本地联调登录 OWNER 成功进入首页。
- [x] 从“活动”创建圈子：空名称校验、可发现 + 申请审核 + 成员目录开；创建后进入详情且角色为 OWNER。
- [x] 申请人申请加入 → OWNER 可见待审并批准；成员列表更新；重复批准按冲突处理。
- [x] 私有圈 ID 猜测：非成员看到无权限/不存在。

## 暂缓（待恢复时执行）

清单与预置数据：`docs/M2-FE-01-remaining-checklist.md`，`npm run setup:m2-fe-01-remaining`。

- [ ] 弱网超时后重试创建，确认同一输入复用 `Idempotency-Key`，不会重复创建。
- [ ] 重启后通过“最近查看的圈子”再次打开。
- [ ] 成员和申请各以 20 条分页；空列表、加载失败、重试均正常。
- [ ] DIRECT 加入策略、边界长度名称、关闭成员目录时 MEMBER 不可见目录。
- [ ] iOS/Android 真机检查小屏、弱网、前后台切换与长名称。

开发者工具联调步骤：

1. 确认后端 `npm run start:dev` 已监听 `3000`。
2. 导入本仓库，勾选不校验合法域名（或保持 `urlCheck: false`）。
3. 登录页点 **OWNER / MEMBER / 申请人** 本地联调登录（无需真实 AppID）。
4. 按上表手工项走一遍创建、详情、申请与审核。

## 阻塞项与决策

1. 后端圈子编辑接口使用 `PATCH /api/v1/groups/:id`；微信原生 `wx.request` 的方法集合不含 PATCH。影响编辑圈子页面。建议后端提供语义等价的 `PUT` 接口或经批准的 method override；前端当前未暴露不可用按钮。
2. 当前契约没有“我的圈子列表”接口，也没有查询本人对某圈的申请状态接口。影响圈子重新发现，以及重新打开详情时区分待审、被拒绝、已过期。当前只保存最近查看的成员圈子 ID，未伪造列表或申请状态。需后端明确接口及权限。
3. M1-QA-01 尚无全量签收；真机与 PM 签收未完成前，不得将 M2-FE-01 标为最终完成。

# M7-FE-04 联调记录（平台运营壳）


日期：2026-11-19  
当时状态（对应开发阶段）：**本机 HTTP Integrated（`integrate:m7-fe-04` → 9/9；公开书列表自动化暂时停用）**；帮助维护/公开书列表真机已过；M7-QA ≠ Accepted

## 交付

| 项 | 说明 |
| --- | --- |
| `services/platform.ts` | 角色归一化、菜单矩阵、`/me/platform-roles`、staff API（对齐 BE-03 路径） |
| `pages/platform-ops` | 运营壳；无角色 toast「无权限」并返回；圈子主题 hub |
| 历史条件：`pages/platform-tickets` / `platform-ticket-detail` | 工单队列与处理（claim / reply / notes / wait-user / resolve / close / reopen / priority）；现行：反馈工单 API 未挂载、工单页未注册；当前求助为本地帮助与小程序客服，平台举报/帮助管理保留。 |
| `pages/platform-reports` | 平台举报队列；审核走既有 `POST /content-reports/:id/review` |
| `pages/platform-books` | 公开书审核写接口已对齐；**公开书列表真实实测已通过**（2026-11-19 用户确认；见 `backend/docs/device-uat-m12-m14-partial-20261119.md`） |
| `pages/platform-help` | 帮助维护（`/help/manage/articles`，SUPER） |
| `pages/platform-exports` | `GET /staff/export-jobs`；retry 暂隐藏（BE-03 无） |
| 「我的」 | 仅有平台角色时显示「平台运营」独立入口 |
| 单测 | `tests/platform-m7.spec.cjs` |
| 联调 | `npm run integrate:m7-fe-04` |

## 本机验收清单

- [x] 运营壳与各子页视觉与圈子、帮助同系（hero、mood、浅粉模块、胶囊 chip）
- [x] 无角色：`/me/platform-roles` 空；staff 工单 403
- [x] SUPPORT：工单可写；举报/导出/帮助 403
- [x] MODERATOR：举报列表可读；工单 403
- [x] SUPER：帮助 manage + 平台导出可读
- [x] 工单生命周期：claim → reply/notes → priority → wait-user → resolve → close → reopen
- [x] 内部备注用户端不可见；客服详情可见明文电话
- [x] 公开书列表真实实测通过（2026-11-19 用户确认）
- [ ] 开发者工具：运营壳角色菜单目视
- [ ] 其余运营真机路径记入 M7-QA-01（客服/工单壳等）

## 联调中修掉的对接点

| FE 原路径 | BE-03 实际 | 处理 |
| --- | --- | --- |
| `.../messages` + `internal` | `.../reply` / `.../notes` | 拆分为 `reply` / `note`；写完再拉详情 |
| `.../waiting-user` | `.../wait-user` | 已改 |
| `/staff/exports` | `/staff/export-jobs` | 已改；retry 暂隐藏 |
| `/staff/content-reports/:id/review` | `/content-reports/:id/review` | 已改 |
| 书审核 `APPROVED/REJECTED` | `APPROVE/REJECT` | 服务层映射 |

## 参考

- Kickoff：`docs/m7-fe-04-kickoff-20261119.md`
- 领取：`docs/m7-fe-claim-20261119.md` / `docs/m7-fe-04-integration-claim-20261119.md`
- PM：`backend/docs/m7-pm-02-feedback-platform-roles-decisions-20261119.md`
- BE：`backend/docs/m7-be-03-staff-platform-20261119.md`

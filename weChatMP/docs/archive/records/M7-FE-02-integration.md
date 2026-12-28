# M7-FE-02 联调记录（意见反馈 / 我的工单）


日期：2026-11-19  
当时状态（对应开发阶段）：**本机 HTTP Integrated（`integrate:m7-fe-02` → 9/9）**；真机 / M7-QA ≠ Accepted

## 交付

| 项 | 说明 |
| --- | --- |
| `services/feedback.ts` | 6 类、状态门禁、脱敏展示、校验、上传截图（无 activityId）、`clientContext` 对齐 BE 白名单、CRUD API |
| 历史条件：`pages/feedback-create` | 表单 + 0–3 截图 + 可选白名单上下文；圈子主题 hero / mood / 模块卡；现行：反馈工单 API 未挂载、工单页未注册；当前求助为本地帮助与小程序客服，平台举报/帮助管理保留。 |
| 历史条件：`pages/feedback-list` | 我的工单分页列表；行式列表 + 胶囊入口；现行：反馈工单 API 未挂载、工单页未注册；当前求助为本地帮助与小程序客服，平台举报/帮助管理保留。 |
| 历史条件：`pages/feedback-detail` | 详情会话；补充 / OPEN 取消 / RESOLVED·CLOSED 重开；不渲染 `STAFF_INTERNAL`；现行：反馈工单 API 未挂载、工单页未注册；当前求助为本地帮助与小程序客服，平台举报/帮助管理保留。 |
| 历史条件：入口 | 帮助中心「意见反馈」「我的工单」；现行：反馈工单 API 未挂载、工单页未注册；当前求助为本地帮助与小程序客服，平台举报/帮助管理保留。 |
| 单测 | `tests/feedback-m7.spec.cjs` |
| 联调 | `npm run integrate:m7-fe-02` |

## 本机验收清单

- [x] 创建 / 列表 / 详情视觉与圈子、帮助同系（hero、mood、浅粉模块、胶囊 chip）
- [x] 创建 BUG → 列表可见；详情脱敏电话；`clientContext` 保留 pagePath，丢弃 token/坐标
- [x] 非本人详情 → 404
- [x] OPEN 可取消 → CLOSED(`USER_CANCELLED`)；用户取消不可重开
- [x] IN_PROGRESS 无取消（借 M7-BE-03 claim）
- [x] WAITING_USER 可补充 → IN_PROGRESS；RESOLVED 可重开且须原因
- [x] 内部备注用户端不可见；客服详情可见
- [x] 反馈附件 `purpose=FEEDBACK_ATTACHMENT`；不可经打卡提交绑定
- [ ] 开发者工具：创建/列表/详情目视
- [ ] 真机记入 M7-QA-01

## 联调中修掉的对接点

- `clientContext`：FE 原发 `path`/`sdk`/`topic`，BE 白名单为 `pagePath`/`libVersion` 等 → 已映射
- 截图上传：不向 `/uploads/sessions` 传 `purpose`（DTO 无该字段）；绑定工单时由 BE 写入 `FEEDBACK_ATTACHMENT`

## 参考

- Kickoff：`docs/m7-fe-02-kickoff-20261119.md`
- 领取：`docs/m7-fe-claim-20261119.md` / `docs/m7-fe-02-integration-claim-20261119.md`
- PM：`backend/docs/m7-pm-02-feedback-platform-roles-decisions-20261119.md`
- 契约：`backend/docs/feedback-contract.md`

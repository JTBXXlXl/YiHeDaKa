# M7-BE-03 本机联调证据（2026-11-19）


当时状态（2026-11-19）：**Integrated（本机有条件）**。不替代 `M6-QA-01` / `M7-QA-01` / 真机；禁止宣称 Vue/Web 后台交付；不宣称里程碑 Accepted。

依据：`m7-pm-02-feedback-platform-roles-decisions-20261119.md` R6–R11；实现见 `m7-be-03-staff-platform-20261119.md`。

## 复跑结果

| 层 | 命令 | 结果 |
| --- | --- | --- |
| DB 集成 | `npx jest test/staff-platform.integration.spec.ts test/help.integration.spec.ts test/feedback.integration.spec.ts --runInBand` | **9/9 PASS**（角色授予回收、SUPPORT 工单写/MODERATOR 不可写反馈、SUPER 优先级含 P0；帮助/用户工单回归） |
| 历史条件：HTTP 消费面 | `cd wechat-miniprogram && npm run integrate:m7-fe-04` | **8/9 PASS（1 soft）**：角色矩阵、工单生命周期、举报列表、导出列表、帮助 manage；公开书 **列表** soft（BE 仅 `POST /staff/books/:id/review`）；现行：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。 |

本轮 API：`health/ready`（postgres/redis up）正常。

## 覆盖场景（对照验收要点）

| 验收要点 | 证据 |
| --- | --- |
| 客服/审核/运营权限分离 | HTTP：plain 无角色；SUPPORT 工单可写、举报/导出/帮助 403；MODERATOR 举报可读、工单 403；SUPER 帮助+导出 |
| 无平台角色 403 | HTTP：`staff-tickets-forbidden` plain+moderator |
| 历史条件：工单状态机可追溯 | jest + HTTP：claim → reply/notes → priority → wait-user → resolve → close → reopen；现行：反馈工单 API 未挂载、工单页未注册；当前求助为本地帮助与小程序客服，平台举报/帮助管理保留。 |
| 帮助写仍 SUPER | jest help + HTTP `help-manage-super` |
| admin 迁出 | **2026-11-19 正式停用并删除** `/api/admin/v1` 密码登录代码；目录书/合规改走 staff |

## 已知边界（soft）

- 公开书：自动化仍可能 soft 探测 list；**2026-11-19 用户确认公开书列表真实实测已通过**（`device-uat-m12-m14-partial-20261119.md`）。不阻断本卡 Integrated（有条件）。

## 复现

```bash
# backend
npx jest test/staff-platform.integration.spec.ts test/help.integration.spec.ts test/feedback.integration.spec.ts --runInBand

# wechat-miniprogram（API :3000 就绪）
npm run integrate:m7-fe-04
```

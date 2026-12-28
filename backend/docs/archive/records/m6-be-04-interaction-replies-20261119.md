# M6-BE-04 活动互动开关与二级回复（2026-11-19）


依据 `m6-pm-02-nudge-interaction-decisions-20261119.md` R5/R6；延续 M13 `checkin_comments`、`checkin_likes`、`checkin_reviews`，不新建平行互动实体。

- `activities.interaction_enabled` 非空、默认 true；存量维持 M13 可互动语义。创建/更新 DTO、活动详情/摘要/列表均返回 `interactionEnabled`；草稿和已发布活动可由创建者修改，变更立即生效并写审计。
- 关闭后不新增点赞或评论/回复；已点过赞的幂等重放可返回既有结果，取消赞与删除评论仍可执行。圈主/管理员点评不受开关影响。历史互动仍按现有对象级鉴权读取。
- `checkin_comments` 增加 `parent_id/root_id`；顶级评论两列为空。回复统一挂顶级评论，回复回复也扁平展示为第二级。删除顶级评论后，普通详情、动态计数及分页列表均隐藏其回复，数据库与审计保留。
- 新增 `POST /api/v1/checkins/:id/comments/:itemId/replies`；原 `POST .../comments` 可选传 `parentId`。新增 `GET .../comments?page&pageSize` 分页（1–100）；原互动详情保留摘要及最近 100 条评论，更多内容走分页接口。
- 数据迁移 `20261119050000_m6_be_04_interaction_replies` 已在本地 PostgreSQL 应用，回滚脚本在 `prisma/rollbacks`。`test/checkin-interaction.integration.spec.ts` 4 例通过，含关闭互动、二级回复、顶级删除隐藏与点评例外。TypeScript 检查通过。真机和 FE 联调待 M6-QA。

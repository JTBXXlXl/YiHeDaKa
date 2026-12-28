# M6-BE-05 点赞与计数一致性（2026-11-19）


任务依据：`docx/EasyHe-任务卡.md` M6-BE-05；`docs/m6-pm-02-nudge-interaction-decisions-20261119.md` R5/R6。  
当时状态（2026-11-19）：**Integrated（本机有条件）**（2026-11-19 联调）。编码与本机专项/专卡 HTTP 已齐；**非 Accepted**——真机与 `M6-QA-01`（不通过）未签收。联调证据见 `m6-be-05-integration-20261119.md`。

## 设计与实现

- 沿用 M13 `checkin_likes` 作为唯一赞源。`(submission_id, user_id)` 唯一约束保护并发；`PUT /api/v1/checkins/:id/like` 使用 `INSERT ... ON CONFLICT DO NOTHING`，`DELETE` 使用按用户删除。重复点赞、重复取消均返回目标状态。
- 点赞与取消先经过现有打卡对象级鉴权；关闭互动禁止首次点赞，已点赞请求可幂等重试，取消仍可执行。状态真实变化才写审计。
- 详情、活动动态和操作返回值均直接从 `checkin_likes` 计算数量，没有冗余计数列。故校准基准就是该表实时 `count(*)`；无需回填或修复任务。排查时可按提交 ID 执行：

  ```sql
  SELECT submission_id, count(*)::int AS like_count
  FROM checkin_likes
  WHERE submission_id = :submission_id
  GROUP BY submission_id;
  ```

- 首期反应类型只有点赞。后续表情或评论反应须单独设计目标类型、唯一键与迁移，不改变现有点赞数据含义，也不创建覆盖同一打卡点赞的平行表。

## 验证

`test/checkin-interaction.integration.spec.ts` 含同一用户六路并发点赞、唯一行、详情与动态计数、取消重试和最终状态校验。  
**2026-11-19 联调复跑：** 全文件 **9/9 PASS**；专卡 `integrate:m6-be-05` **7/7 PASS**。数据库当前无存量计数需要迁移。真机与完整里程碑回归留给 `M6-QA-01`。

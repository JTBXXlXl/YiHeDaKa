# M14-BE-02 本机联调证据（2026-11-19）


当时状态（2026-11-19）：**Integrated（本机有条件）**。不替代 `M14-QA-01` / 真机；不宣称里程碑 Accepted。

依据：`m14-be-02-design-20261118.md`；契约见 `group-management-contract.md`「M14-BE-02 增量」。

## 复跑结果

| 层 | 命令 | 结果 |
| --- | --- | --- |
| DB 集成 | `npx jest test/group-member-category.integration.spec.ts test/group-management.integration.spec.ts --runInBand` | **8/8 PASS**（分组隔离/分配/删除清关系；委托 `MANAGE_MEMBERS`、退圈回收；含 M2 管理矩阵回归） |
| HTTP 消费面 | `cd wechat-miniprogram && npm run integrate:m14-fe-02` | **9/9 PASS**（成员 `q`/`role` 筛选、分组 CRUD/分配、能力授予撤销、委托禁用恢复、点评 OWNER 门槛、退圈回收能力） |

本轮 API：`health/ready`（postgres/redis up）正常。

## 覆盖场景（对照验收要点）

| 验收要点 | 证据 |
| --- | --- |
| 成员检索 | HTTP：`role`/`q` 筛选；圈外 404 |
| 分组关系 | jest + HTTP：创建/分配/筛选；删除清有效关系 |
| 细粒度授权 | HTTP：`MANAGE_MEMBERS`/`MANAGE_CATEGORIES` 授收；委托禁用；退圈后 404 |
| 移除后历史保留 | jest：退圈/解散不删历史成员与管理日志（M2 同套件） |
| 权限边界 | HTTP：点评仅 OWNER/ADMIN；成员侧失败 |

## 范围边界

- 本卡：成员检索、分组、两项能力授权与即时校验。
- 非本卡：`REVIEW_CHECKINS` / `VIEW_GROUP_STATS` 授权未开放；统计分组口径属 M14-BE-04；真机归 `M14-QA-01`。

## 复现

```bash
# backend
npx jest test/group-member-category.integration.spec.ts test/group-management.integration.spec.ts --runInBand

# wechat-miniprogram（API :3000 就绪）
npm run integrate:m14-fe-02
```

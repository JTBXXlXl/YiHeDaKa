# M14 迁移顺序修正（空库可部署）


日期：2026-11-20

## 问题

`20261118110000_m14_completion_facts` 时间戳早于创建 `plan_rule_versions` / `activity_rule_versions` 的 `20261118140000_m12_be_04_rule_versions`。空库按名排序部署会在 P3018 / 42P01 失败。既有已逐卡演进的库因表已存在可碰巧通过，不能代表空库可发布。

## 修正（仅改目录名，不改 SQL 正文）

| 原目录名 | 新目录名 |
| --- | --- |
| `20261118110000_m14_completion_facts` | `20261118143000_m14_completion_facts` |
| `20261118111000_m14_completion_cleanup` | `20261118143100_m14_completion_cleanup` |

保证顺序：`… → m12 rule_versions（18140000–18142000）→ m14 completion（18143000–18143100）→ …`

## 已有库（曾以旧名记入 `_prisma_migrations`）

在部署含新目录名的代码前执行（每库一次）：

```sql
UPDATE "_prisma_migrations"
SET "migration_name" = '20261118143000_m14_completion_facts'
WHERE "migration_name" = '20261118110000_m14_completion_facts';

UPDATE "_prisma_migrations"
SET "migration_name" = '20261118143100_m14_completion_cleanup'
WHERE "migration_name" = '20261118111000_m14_completion_cleanup';
```

## 首次空库 / 失败中的生产库

无业务数据时可清空 Postgres 卷后重新 `migrate deploy`。若仅失败在该条且无数据：

```bash
docker compose --profile deploy run --rm migrate \
  npx prisma migrate resolve --rolled-back 20261118110000_m14_completion_facts
# 同步新目录名到服务器后：
docker compose down
docker volume rm easyhe_postgres_data   # 名称以 docker volume ls 为准；确认无数据
docker compose up -d postgres redis
docker compose --profile deploy run --rm migrate
```

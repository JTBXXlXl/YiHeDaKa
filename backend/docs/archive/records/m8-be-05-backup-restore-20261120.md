# M8-BE-05 备份 / 恢复 / RPO·RTO（2026-11-20，有条件）


依据：`docx/EasyHe-任务卡.md` M8-BE-05；前置 M8-BE-04 Self Test（有条件）。  
当时状态（2026-11-20）：**Self Test（有条件）**。不宣称生产 COS 跨区域 Accepted。

命令：`npm run integrate:m8-be-05`（=`verify:m8-be-05:restore`）  
证据：`docs/m8-be-05-drill-report-latest.json`（dump 二进制在 `backups/`，已 gitignore）

---

## 一、备份策略

| 组件 | 真相源？ | 备份方式 | 建议节奏 |
| --- | --- | --- | --- |
| PostgreSQL | **是** | `pg_dump -Fc` 逻辑备份；生产优先卷快照 / PITR | 每日全量；变更窗口前额外一份 |
| 本地 `storage/`（`COS_MODE=local`） | 附件字节 | 与 DB **同一恢复点**打包（rsync/卷快照） | 与 Postgres 同窗 |
| 腾讯云 COS（`COS_MODE=cos`） | 附件字节 | 桶版本控制 + 跨区域复制 / 清单对账 | 开启版本；生命周期另配 |
| Redis / BullMQ | **否** | AOF（compose 已 `appendonly yes`）+ 可选 RDB | 丢队列可从 `outbox_events` 重放 |

原则（对齐 AGENTS / `database-migrations.md`）：

1. 生产优先**快照恢复或前向修复**；`prisma/rollbacks/*.down.sql` 仅隔离空数据演练。  
2. 空库 `migrate deploy` 在本仓存在历史依赖断点（演练已观测 `plan_rule_versions`）；**恢复不要依赖从零重放全部 migration**。  
3. API 与 Worker 必须挂载同一文件卷；DB 与对象卷构成同一恢复点。

---

## 二、RPO / RTO（本卡冻结建议值）

| 场景 | RPO | RTO | 说明 |
| --- | --- | --- | --- |
| Postgres 逻辑 dump | ≤ **60 min** | ≤ **30 min** | 本机演练 dump→restore 约数秒级；生产按库体积放大 |
| 本地/COS 对象 | ≤ **60 min** | ≤ **30 min** | 与 DB 同点；COS 另计跨区域复制滞后 |
| Redis 队列 | 可接受丢失 | ≤ **15 min** | 非真相源；Worker 重放 Outbox |
| 错误迁移回滚 | 0（先备份） | 维护窗 | 有业务数据时禁止 down.sql |

---

## 三、隔离恢复演练（已跑通）

流程：

```text
TEMPLATE 克隆主库 → migrate status 干净
  → 写入夹具 file + 本地对象
  → pg_dump -Fc + 复制夹具对象
  → DROP 演练库 → 空库 pg_restore
  → migrate status 干净
  → 夹具 file/objectKey 对账；统计存量 orphanVsLive
  → Redis INFO persistence 确认 aof_enabled=1
```

最新结果摘要（见 JSON）：

| 项 | 值 |
| --- | --- |
| ok | true |
| method | TEMPLATE → dump → restore |
| migrateStatus before/after | true / true |
| fixtureOk | true |
| activeFileCount | 118 |
| orphanVsLiveStorage | 0 |
| redis.aofEnabled | true |

---

## 四、迁移回滚口径

| 动作 | 何时 |
| --- | --- |
| `npm run db:migrate:deploy` | 唯一生产前向路径 |
| `prisma/rollbacks/*.down.sql` | 隔离空库 / 确认无后续依赖 |
| 快照 / `pg_restore` | 生产事故与错误迁移恢复 |
| 卡内 `verify:*:migrations` | 单卡空 schema 约束演练（不替代本卡全库 dump） |

---

## 五、附件 ↔ DB 对账

- 演练强制：夹具 `files.id` / `objectKey` 在 restore 后存在，且备份树与 live `LOCAL_STORAGE_ROOT` 均有对象。  
- 库存：`orphanVsLiveStorage` = 恢复库中非 DELETED 文件在 live storage 缺失的数量（本轮 **0**）。  
- COS 模式：用桶清单与 `files.objectKey` 对账；本卡未跑真实云凭证。

---

## 六、运维操作速查

```bash
# 本机演练
npm run integrate:m8-be-05

# 手工 dump（容器内）
docker exec -e PGPASSWORD=*** easyhe-postgres-1 \
  pg_dump -U easyhe -d easyhe -Fc -f /tmp/easyhe.dump

# Redis 持久化检查
docker exec easyhe-redis-1 redis-cli INFO persistence
```

清理演练库（可选）：`DROP DATABASE easyhe_m8be05_drill WITH (FORCE);`

---

## 七、条件 / 未做

- 真实 COS 版本/跨区域复制与云侧恢复：**未做**（需云账号）  
- Postgres PITR / 连续归档：未配；生产上线前由 M8-BE-06 运维手册承接  
- 空库全量 `migrate deploy` 历史断点：记债，恢复路径用快照而非空库重放  
- Accepted 须运维/QA 签收

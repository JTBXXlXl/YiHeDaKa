# M2-FE-01 剩余手工项清单


先执行：`node scripts/m2-fe-01-remaining-setup.cjs`，记下输出的各圈 `id` / `openPaths`。

## R1 弱网幂等（开发者工具）

1. OWNER 登录 → 活动 → 创建圈子。
2. 填写名称「弱网幂等验收」，**不要改其他字段**。
3. 调试器 → Network → 勾选 Throttling（如 Slow 3G）或断网。
4. 点提交；若超时/失败，页面应显示错误且**仍停在创建页**。
5. 恢复网络，**不要改输入**，再次提交。
6. 预期：只创建一个圈；Network 里两次 `POST /groups` 的 `Idempotency-Key` 相同。
7. 代码依据：`group-create` 仅在成功后清空 `pendingKey`，失败保留。

## R2 重启后最近圈子

1. OWNER 打开任一已加入圈详情（会写入 `easyhe_recent_group_id`）。
2. 开发者工具点 **编译** 或杀掉模拟器再进。
3. 活动页点 **最近圈子 ›**。
4. 预期：再次进入同一圈详情。

## R3 DIRECT / 边界名 / 关目录 / 分页

使用 setup 脚本输出的路径（编译模式自定义启动，或复制 `?id=`）：

| 场景 | 账号 | 路径字段 | 预期 |
| --- | --- | --- | --- |
| DIRECT 加入 | 申请人 | `openPaths.direct` | 点申请后直接成为成员，不是待审 |
| 关成员目录 | MEMBER（脚本已加入）或申请人先加入 | `openPaths.hiddenDirectory` | 有角色但**无**成员列表区块 |
| 成员分页 | OWNER | `openPaths.membersPaging` | 首屏约 20 人，有「加载更多」 |
| 申请分页 | OWNER | `openPaths.applicationsPaging` | 首屏约 20 条待审，有「加载更多」 |
| 边界名 | OWNER | 创建页手测 | 1 字拒绝；60 字可建；61 字拒绝（前端先拦） |
| 空申请列表 | OWNER | 任意无私有待审的圈 | 显示「暂无待审核申请」 |
| 加载失败重试 | OWNER | 详情页 | 断网后进详情见错误+重试；恢复后重试成功 |

## R4 真机（需手机）

- [ ] iOS / Android 各一次：登录、创建、申请、审核
- [ ] 小屏长名称不截断到不可读
- [ ] 弱网与前后台切换后会话仍可用或可重新登录

**暂缓（2026-11-14）**：真机与上表扩展手工项暂不阻塞当前里程碑推进；恢复时先跑 `npm run setup:m2-fe-01-remaining` 再按本清单验收。

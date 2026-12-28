# M2-BE-02 本地验收记录（2026-11-14，待联调）


- 范围：群成员移除、管理员设置/取消、禁用/恢复、退出、群主转让、解散及管理日志。
- 契约：[群组管理契约](../snapshots/group-management-contract.md)；产品规则：[决策记录](product-decisions-m1-m2-groups.md)。
- 迁移：`20261114070000_m2_be_02_group_management`，含管理日志、禁用期限、有效 OWNER 唯一索引和到期扫描索引。隔离空库完成 6 条迁移部署、单卡 down、重新部署与状态检查；隔离库随后已删除。
- 静态检查：`npm run lint`、`npm run format:check`、`npm run build`、`docker compose config --quiet`、`git diff --check` 均通过。
- 自动化：全量 15 个套件、56 个用例通过。`test/group-management.integration.spec.ts` 覆盖角色矩阵、管理员上限并发、状态幂等、禁用期限、自动恢复、转让及解散原子性、Outbox 失败回滚、事件注册；`test/group.api.e2e.spec.ts` 覆盖路径、参数错误、权限和二次确认。
- 运行时：Nest API 成功启动，`GET /api/v1/health/ready` 返回 200；测试进程已停止。

## 未完成的联调与依赖

- M2-BE-01 尚为待联调；M1-QA-01 真机/UAT 与完整签收未完成，因此本卡不得标记最终完成。
- M2-FE-02 尚未接入管理页、高风险操作二次确认和权限即时刷新。
- 活动模块当前为空，没有群组活动表；解散群组时结束运行中活动的事务联动须在 M2-BE-03 建表时接入并补回归。本卡解散已在同一事务中标记群状态、使待审申请过期、写管理日志/普通审计/Outbox，且不物理删除成员历史。
- 原路径 `D:/project/EasyHe/docx/微信学习打卡小程序首期软件开发设计方案.md` 在本次执行时已不存在；本卡依据此前已读取的第 23 节内容、仍在仓库内的任务卡及产品决策记录实施。若原方案有后续修订，须在联调前核对差异。

结论：M2-BE-02 本地实现与迁移验收通过，状态 **待联调**；无新增 P0/P1 自动化失败。

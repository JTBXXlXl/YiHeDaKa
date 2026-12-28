# M12-BE-03 本机联调记录（2026-11-19）


当时状态（2026-11-19）：**本机 Integrated（有条件）**。真机与 `M12-QA-01` 仍待，不得宣称 Accepted。

## 本轮修正

`test/plan.integration.spec.ts` 夹具未跟进 `GroupService` 新增的 `AvatarUrlPresenter` 依赖，套件无法编译。已按 `open-to-members.integration` 同款 stub 补齐后复跑通过。

## 命令与结果

| 层 | 命令 | 结果 |
| --- | --- | --- |
| 历史条件：DB 集成 | `npx jest test/plan.integration.spec.ts test/plan.api.e2e.spec.ts --runInBand` | **4/4 PASS**（独立任务兼容、草稿可见性、绑定/移出留痕、跨圈/签到拒绝、创建与生命周期幂等、解散结束已发布计划、HTTP 成员鉴权）；现行：圈内新活动必须关联计划；任务全部可选，requiredInPlan 固定 false，解绑与圈完成规则写入返回 404；历史查询/合法迁入保留。 |
| HTTP 消费面 | `cd wechat-miniprogram && npm run integrate:m12-fe-03` | **9/9 PASS** |

本轮 HTTP 跑时：`GET /api/v1/health/live` + `ready` 正常（postgres/redis up）。

## 覆盖场景

| 项 | 结果 |
| --- | --- |
| 一圈多计划；草稿对成员不可见，管理者可见 | PASS（jest + HTTP） |
| 历史条件：创建独立任务与计划内任务；`planId`/`requiredInPlan` | PASS（HTTP）；现行：圈内新活动必须关联计划；任务全部可选，requiredInPlan 固定 false，解绑与圈完成规则写入返回 404；历史查询/合法迁入保留。 |
| 发布计划不自动发布下属任务 | PASS（HTTP） |
| bind / required / unbind | PASS（jest + HTTP） |
| 圈外枚举计划 404 | PASS（HTTP） |
| 历史条件：独立任务列表过滤兼容 | PASS（HTTP）；现行：圈内新活动必须关联计划；任务全部可选，requiredInPlan 固定 false，解绑与圈完成规则写入返回 404；历史查询/合法迁入保留。 |
| 历史条件：跨圈绑定、SIGNIN 绑定、时间无交集拒绝 | PASS（jest）；现行：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |
| 创建与状态转换幂等；解散结束已发布计划 | PASS（jest） |

## 残留

- 真机计划列表/创建/绑定与角色空态待验（见 `M12-FE-03` 手工清单）
- 不替代 `M12-QA-01`；目标天数/规则版本正式签收仍属 `M12-BE-04`
- 历史业务数据回滚演练未做

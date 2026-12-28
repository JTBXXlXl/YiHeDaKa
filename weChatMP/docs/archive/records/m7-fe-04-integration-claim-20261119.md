# M7-FE-04 本机联调领取（2026-11-19）


| 项 | 内容 |
| --- | --- |
| 卡 | **M7-FE-04** |
| 动作 | **本机 HTTP 联调已领并完成** → Integrated（本机） |
| 历史条件：范围 | 平台角色菜单、staff 工单状态机、举报列表、导出列表、帮助维护；脚本 `npm run integrate:m7-fe-04`；现行：反馈工单 API 未挂载、工单页未注册；当前求助为本地帮助与小程序客服，平台举报/帮助管理保留。 |
| 不含 | 导出 retry（BE-03 无）；M7-QA Accepted。公开书列表：**真实实测已通过**（2026-11-19） |
| 前置 | M7-PM-02 R6–R11；M7-BE-03 Self Test；本机 API `http://127.0.0.1:3000` |

## 联调出口

- [x] `integrate:m7-fe-04` 硬项全绿（**8/9**，1 soft）
- [x] 勾选 `docs/M7-FE-04-integration.md` 本机 HTTP 清单
- [x] 任务卡状态 → **Integrated**（本机）；**≠ Accepted**

## 参考

- 编码领取：`docs/m7-fe-claim-20261119.md`
- 联调记录：`docs/M7-FE-04-integration.md`
- 后续：其余运营/客服真机记 M7-QA-01；公开书列表口述实测已关闭

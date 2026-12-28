# 漏洞与行为缺口修复记录（2026-12-17）


前提：产品确认**签到已关闭、补卡已关闭**；本轮对测试暴露的未修项做代码/契约收口。非 Accepted。

| ID | 处置 |
| --- | --- |
| B2-19 / V-06 OPEN 签到场 | **已修**：解散同事务 `checkin_sessions` OPEN→CLOSED |
| 历史条件：B2-20 / V-06 PENDING 补卡 | **已修**：解散同事务 PENDING/APPROVED makeup→EXPIRED；现行：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。 |
| B2-30 DIRECT×PENDING | **已修**：`apply`/`joinViaInvite` 在 DIRECT 下过期 PENDING 并直加 |
| B2-26 旧邀请再入 | **已修**：LEFT/REMOVED + 有效旧 claim → 再 ACTIVE |
| V-01 feedbackStaff | **已修**：从 `capabilities` 删除字段 |
| V-02 Feedback 死代码 | **保持**：`FeedbackModule` 未挂载；`feedback-api-retired` 回归保留 |
| V-03 Books staff | **此前已修**：staff 与 C 端同 404 |
| V-04 短链 60s | **接受残留**：契约明示短 TTL；不扩产品窗口 |
| V-05 签到 QR 代签 | **范围关闭**：签到产品关闭；解散关闭 OPEN 场 |
| V-07 会话上限 | **此前已修**：上限 3 |
| V-08 OpenAPI↔md | **过程债**：契约手改同步；未建 CI 对拍（另开） |
| V-09 非 live 上线 | **已有门禁**：生产 `WECHAT_CONTENT_SAFETY_MODE` 必须 live |
| V-10 NAT 压测 | **阈值已确认** 60000；独立压测签收仍待运维 |
| V-11 AdminAccount 表 | **文档**：运行时密码路径已删；表只读残留 |
| 历史条件：V-12 补卡额度交叉 | **范围关闭**：补卡关闭；解散过期未完成申请；现行：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。 |
| V-13 媒体回调重放 | **已幂等**：终态 replay 无副作用（既有实现） |
| V-14 导出敏感字段 | **已控**：保持确认+审计 |
| V-15 IDOR 新接口 | **过程**：新路由须补 idor 套件；矩阵持续维护 |

## 代码落点

- `group-management.service.ts` `dissolve`
- `group.service.ts` `apply` / `joinViaInvite`
- `invite.service.ts` `joinById`
- `platform.controller.ts` capabilities

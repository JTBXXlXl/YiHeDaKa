# 产品/环境口径确认（2026-12-17）


来源：全量测试设计阶段0四问用户答复。状态：**已确认**（技术落地见关联变更）；不替代里程碑 Accepted。

| # | 议题 | 结论 |
| --- | --- | --- |
| 历史条件：1 | Books staff API | **全面停用**：`/api/v1/staff/books*` 与小程序 books 一样 404；现行：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。 |
| 2 | 多端会话 | **上限 3**：超额登录撤销最旧会话 |
| 3 | 微信内容安全 / 订阅消息 | 联调环境已开 **`live`**；订阅消息已开 |
| 4 | 生产共享 NAT 限流 | **已认可**建议值 **`HTTP_IP_RATE_LIMIT_PER_MINUTE=60000`**（见 [推荐文档](rel-be-02-production-rate-limit-recommendation-20261217.md)）；生产部署清单覆盖该值并观察 429/桶占用 |

## 对测试/部署的影响

- 内容安全与通知自动化：**live** 与订阅消息路径为联调真源；本地 jest 仍可用 stub/`sandbox`，不得把 stub 绿当成 live 签收。
- 生产 `.env`：`WECHAT_CONTENT_SAFETY_MODE=live`、`WECHAT_NOTIFICATION_MODE=live`（及回调密钥/模板 ID）须与现网一致；本仓库 `.env.example` 仍用安全默认 `off`/`unavailable`，避免误提交密钥。
历史实现说明：- 书籍：staff e2e 改为断言 404；服务层/集成可保留数据路径但不经 HTTP 产品面。

现行对应行为：书籍上传/书架/阅读与新 bookId 提交已关闭；普通录音保留，历史书籍快照/模型可保留。

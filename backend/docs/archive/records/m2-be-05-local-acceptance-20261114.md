# M2-BE-05 本地验收记录（2026-11-14）


当时状态（2026-11-14）：待联调。M2-BE-04 邀请已本地实现，但 M2-FE-04/05 与里程碑 QA 尚未签收。本卡依据任务计划、首期设计方案和现有邀请契约实施。微信官方文档页面在本环境无法直接读取，真实云联调时须再次核对接口参数和小程序资质。

交付：微信分享卡片配置、URL Link、小程序码、海报 Canvas 配置、短期 PNG 鉴权下载。四种载体指向同一 invite；二维码使用 22 字符场景别名，数据库只存哈希，扫码解析与加入继续使用 M2-BE-04 权限/幂等规则。图片在 Redis 中最多保存 10 分钟，访问时复核创建者、邀请与目标状态；撤销后不可继续读取。URL Link 在 Redis 中缓存最多 24 小时。未新增业务异步队列或 Outbox 事件，微信 API 只在邀请验证后调用，不在业务事务提交前触发。

配置：新增 `INVITE_PAGE_PATH`、`WECHAT_SHARE_ENV_VERSION`；复用现有 `WECHAT_APP_ID`、`WECHAT_APP_SECRET`、Redis。当前本地 AppID/Secret 均未配置；卡片配置和本地替身可验证，真实 URL Link/小程序码及真机海报联调阻塞。前端须实现并发布 `pages/invite/index` 或在环境中配置实际路径。

测试证据：

- `npm run lint`、`npm run format:check`、`npm run build`：通过。
- `npm test`：最终复跑 22 套件、78 用例通过；含微信成功/超时/限流/凭证过期/不可重试错误契约测试、真实 PostgreSQL + Redis 载体/扫码/权限测试、API E2E、日志脱敏。
- 首次全量回归中，`invite-carrier.integration.spec.ts` 的 PostgreSQL 连接钩子因 `localhost:55434` 暂时不可达失败；Docker 后续显示 PostgreSQL 健康，单测重跑与全量复跑均通过。该环境波动未归因到本卡代码，需在里程碑故障演练中继续观察。
- 独立空库 `easyhe_m2_be_05_verify`：9 个迁移成功；本卡 down 脚本成功；重部署并确认状态最新；隔离库已删除。
- 完整 Nest API 启动成功，`GET /api/v1/health/ready` 返回 200；本地 `start:dev` 服务已恢复。`prisma validate`、主库迁移状态、`docker compose config --quiet`、`git diff --check` 通过。

前端联调：M2-FE-04 使用 `resolve-scene`/`join-scene`；M2-FE-05 使用鉴权下载的 PNG 在 Canvas 合成海报并处理素材失效重试。真实微信接口、URL Link 访问规则、扫码路径和真机保存相册须有 AppID/Secret、已发布页面及真机环境才能验收。M2-BE-06 渠道统计尚未开始。

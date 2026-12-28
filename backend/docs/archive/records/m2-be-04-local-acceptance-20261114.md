# M2-BE-04 本地验收记录（2026-11-14）


当时状态（2026-11-14）：待联调。M2-BE-01/03 已在本地实现但前端与里程碑门禁未签收。按任务计划、首期设计方案、群组及活动契约实施。邀请码改用请求体传输以避免路径日志泄露，见 `invite-contract.md`。

交付：统一 GROUP/ACTIVITY 邀请；32 字节随机 code 的 SHA-256 哈希、有效期、次数与指定用户限制；私有群直接/审核加入；活动直接/审核加入；撤销；原子用量计数和同邀请同用户幂等 claim。活动群邀请要求先具备有效群成员身份。邀请、目标领域更新、审计和 Outbox 同事务。无新增环境变量、队列或云凭证。

契约：新增 6 个 `/api/v1/invites` API 路由、6 类 `Invite.*.v1` 事件及既有 `Activity.MemberJoined.v1` 成员事件。群组加入沿用 `Group.MemberJoined/JoinRequested.v1`；Worker 当前注册对应版本空处理器。邀请码和哈希均不进入事件。前端创建响应只接收一次明文 code；后续载体任务复用同一邀请码。

测试证据：

- `npm test`：20 套件、71 用例通过，含真实 PostgreSQL 下的目标用户、私有群、群/活动审核、撤销、过期、次数耗尽、4 路并发重复加入、Outbox 失败回滚和 API E2E。
- `npm run lint`、`npm run format:check`、`npm run build`：通过。
- 独立空库 `easyhe_m2_be_04_verify`：8 个迁移部署成功、本卡 down 执行成功、重新部署并确认状态最新；验证后已删除隔离库。
- 完整 Nest API 生产构建启动成功，`GET /api/v1/health/ready` 返回 200；验证后已恢复本地 `start:dev` 服务。

待验收：M2-FE-04 联调、M2-BE-05 的微信载体、M2-BE-06 的渠道统计，以及 M1/M2 里程碑 QA。该卡没有微信/COS 调用，真实云联调不适用；生产负载/恢复演练仍纳入后续门禁。邀请次数上限按首次新 claim（直接加入或待审核）消耗，拒绝不退还。

# P1-01 到期读写口径一致性与显式重开


状态：Review（有条件），非 Accepted。仅本机隔离验证，未提交、部署、重启业务进程或连接业务数据库。

## 来源与核查

原始清单位于本地会话 `rollout-2026-12-21T10-19-46-01a29665-d5bd-7d93-8e15-2081242c9eb7.jsonl` 第 1182 行：P1-01「到期读写使用不同状态口径；V04」，要求编辑、发布、归档、邀请、上传一致，延期规则先依 C01 确认。关联 X03、B05 原始/有效状态间隙、B06-BE03。不是新增 P0 编号。

核查分支 main，HEAD `a890c6618cea5b81eceb9340bbcc355045f54ebf`；任务开始工作区已有大量未提交修改，保留此前修复。部署版本未核查，未调用远端环境。

实际代码：活动详情/列表已使用 `effectiveActivity`，PUBLISHED 在 endAt 瞬间即返回 ENDED；编辑、重复发布、归档、上传活动校验、邀请创建/解析/载体仍存在仅看持久状态的路径。邀请真实加入已含截止时间判断。到期 Worker 每批锁行补齐结束审计与 Outbox；不能以 Worker 执行及时作为接口正确性的前提。

## C01 本轮用户明确决策

1. 到期有效 ENDED 可立即归档，不等待 Worker。
2. 到期结束或手动结束均可显式重开，归档不可重开。
3. 天数从重开时刻重新计算：重置开始时间和本轮目标，仅统计重开后的目标进度；历史打卡记录保留。

以上已同步到 PM 决策与活动契约。普通编辑不隐式重开。

## 改动

- `activity.service.ts`：编辑预检与事务内状态复核、发布统一有效状态；期限经过审核等待后仍重新判断。目标进度按当前窗口、提交时刻和目标业务日过滤，排除同日旧轮记录，兼容历史非午夜截止的最后一天。
- 新增 `activity-expiry-transition.ts`：供 Worker、手动结束、立即归档及重开共用。调用方持活动行锁，事务内写到期状态、真实 endAt、系统审计和 EXPIRED 结束事件；错误整体回滚。已结束/已归档重复操作不重复结束。
- `POST /api/v1/activities/:id/reopen`：新 DTO 要求本轮 `targetCheckinDays`（1–366）及 `expectedRuleVersion`；仅创建者且现有成员/圈权限有效。行锁复核 ENDED 和版本；更新新窗口、清 endedAt、推进规则快照及本轮当日生效日，审计 ACTIVITY_REOPEN，沿用 Activity.Published 消费者并标 reason=REOPENED。版本条件防止重复和跨轮迟到请求再次延长；409 后应重读，不能自动替换版本盲重试。
- `upload.service.ts`：活动准入持行锁，并在预检、创建事务及首次 complete 复核有效状态；不改对象审核/访问/已完成结果重放策略。
- `invite.service.ts`：创建、code/scene 解析及载体验证按有效到期状态判断，补齐查询 endAt；原有对象权限、邀请自身有效期及圈邀请行为保留。
- 同步活动、邀请、上传、公共 API 契约。无 schema/迁移或生产依赖变更。

## 验证

命令 `node scripts/p1-01-isolated-regression.cjs`：**8 套、95 项全部通过**，其中新增 `activity-expiry-consistency.integration.spec.ts` **33 项**。运行器仅使用本机已缓存 postgres:16-alpine 镜像，新建随机名称、带标签的临时容器和随机 loopback 端口；迁移仅作用于该容器。显式覆盖 DATABASE_URL、隔离 .env，生成客户端禁用环境发现；结束后验证归属并删除本进程创建的容器及匿名卷。未运行 seed、回填或业务清理脚本。

覆盖：截止前 1 ms/截止瞬间；有效状态与存储未落库间隙；编辑审核期间到期；新上传及 complete 回滚；邀请创建/解析/scene/载体/实际加入；立即归档/重复归档；结束时间取 endAt；归档和重开 Outbox 故障整事务回滚；手动结束重开；窗口重置/目标进度清零/保留同日历史记录和旧规则快照；旧版本/重复请求；非法状态、非法 DTO、非所有者；并发重开、重开对归档、Worker 对归档/重开；新 POST 真实本地 HTTP 路由与校验。

同时回归既有 activity、invite、submission-window、activity-rule、target-progress-calendar、P0-02 live 附件绑定、上传文件名安全套件。上传文件名 mock 补齐新增行锁查询，不放宽原 404 断言。

- PASS `npm run lint`（全仓）。
- PASS `npx tsc -p tsconfig.build.json --noEmit`。
- PASS 本轮触达 TypeScript 文件 `npx prettier --check` 与 `git diff --check`。
- BLOCKED `npm run build`：Prisma generate 对 query_engine-windows.dll.node 临时文件重命名报 EPERM；测试结束后重试仍失败。未停止既有进程、未删除 DLL 或替换生成模式绕过。不能宣称完整构建通过。
- 首轮测试夹具的 ConfigService 类型、行锁 mock 和两处 spy 包装顺序错误已修正；上述 95 项为修正后的实际结果，没有将测试自身错误归为产品存量失败。

## 剩余风险与交付边界

- 新增重开接口已可调用，但本轮未修改小程序 UI/API 封装；用户入口需显式提示新一轮、携带版本并刷新状态，需真机联调。
- 仅当前任务目标进度切换至新轮；全历史统计、排行榜历史、每日次数限制不清零。同日重开仍可能受原有当日额度限制，不借重开绕过限制。
- 历史非每日/自定义规则保持原状，本轮不发明规则迁移；重开不会把历史频率自动转换成每日。
- 上传已签发 COS/OSS grant 的物理传输及封存对象清理沿用原策略；到期首次 complete 被拒绝可能留下待回收对象。已完成 complete 重放仍可读既有结果，不新增文件。
- 邀请未因到期永久撤销；重开后原邀请码若仍满足其自身有效期/次数和权限，可重新可用。历史 claim 重放不新增授权或次数。
- 无真实微信、COS/OSS、部署版本、真机、全量后端集成验收；不把局部通过等同于发布通过。完整 build 门禁仍待环境解除 DLL 问题后重跑。

回滚为恢复本轮代码改动及接口契约；没有迁移或本轮业务数据回填。未来部署后如已产生新轮数据，不应直接把 startAt/目标批量改回；需按审计、规则快照另行制定恢复方案。

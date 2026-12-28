# M16-FE-01 联调记录


当时状态（对应开发阶段）：**本机 HTTP Integrated（2026-11-19 `integrate:m16-fe-01` → 10/10）**；真机 / M16-QA ≠ Accepted。承接 `M16-PM-01` R1–R6 / `M16-BE-01`：群组任务创建与编辑「全员可参与打卡」开关、`openToMembers` 提交与回显、`ACTIVITY_MEMBERSHIP_REQUIRED` 错误映射。详情空态与「去邀请」属 `M16-FE-02`。

## 交付

- `services/activities.ts`：`Activity` / `CreateActivityInput` / `PublishedActivityUpdateInput` 增加 `openToMembers`
- `pages/activity-create`：仅 `groupId` 展示开关；新建默认开；草稿在参与规则区（互看上方）；已发布独立「参与门槛」卡可立即改
历史验收原文：- `services/checkins.ts` / `signin.ts` / `makeup.ts`：`ACTIVITY_MEMBERSHIP_REQUIRED` →「请先通过邀请加入本任务」

现行对应行为：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。

- 联调：`npm run integrate:m16-fe-01`

## 本机验收清单

- [ ] 当前验证：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。（原测试项已被现行范围替代，不沿用原勾选为本轮结果。） 原勾选仅属历史证据。
- [x] `npm run integrate:m16-fe-01` → **10/10**（API `health/ready` postgres/redis up）
- [x] 个人活动创建响应 `openToMembers=false`（忽略请求放宽）
- [x] 圈子任务新建默认开；显式关持久化 `false`
- [x] 关模式圈成员未入活动打卡 → `403 ACTIVITY_MEMBERSHIP_REQUIRED`
- [x] 已发布可立即改开关（`published-toggle-close`）
- [ ] 全量 `npm run check`（尚有无关 typecheck 债）
- [ ] 真机：创建页开关可见/文案；开发者工具补验

## 联调环境备注（2026-11-19）

- `backend/.env`：`DATABASE_URL` 与 `REDIS_HOST` 均用 `127.0.0.1`（Windows 上 `localhost` 易导致 ready 503 / Prisma P1001）
- 脚本修复：打卡体用 `text`（非 `contentText`）；活动创建带 `joinPolicy: 'DIRECT'`，避免邀请 join 停在 `PENDING`

## 参考

- 领取：`docs/m16-fe-claim-20261119.md` / `docs/m16-fe-01-integration-claim-20261119.md`
- 开工：`docs/m16-fe-01-kickoff-20261119.md`
- PM：`backend/docs/m16-pm-01-open-to-members-decisions-20261119.md`
- BE：`backend/docs/m16-be-01-open-to-members-implementation-20261119.md`

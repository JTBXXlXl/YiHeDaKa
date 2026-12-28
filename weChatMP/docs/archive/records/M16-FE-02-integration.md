# M16-FE-02 联调记录


当时状态（对应开发阶段）：**本机 HTTP Integrated（与 FE-01 同脚本，2026-11-19 `integrate:m16-fe-02` ≡ `integrate:m16-fe-01` → 10/10）**；开发者工具 UI 空态/文案与真机待验；≠ Accepted。承接 `M16-PM-01` R6/R9 / `M16-BE-02`：任务详情参与模式、关模式不可提交空态、「去邀请伙伴」与邀请创建前置提示。计划默认值展示不做（PM R7）。

## 交付

- `services/activities.ts`：`openToMembersCopy` / `isInviteOnlyParticipation` / `participationModeLabel`
- `pages/activity-detail`：资料区「参与模式」；关 + 不可提交空态；管理区邀请加重；开模式无多余门槛条
- `pages/invite-create`：`inviteOnly=1` 时展示「已关闭全员参与…」前置提示
- 联调脚本：`npm run integrate:m16-fe-02`（与 FE-01 共用 `scripts/m16-fe-01-integration.cjs`）

## 本机验收清单

- [x] 文案助手单测：`tests/m16-open-to-members.spec.cjs`
- [x] `npm run integrate:m16-fe-02` → **10/10**（含 `detail-closed-gate` / `invite-then-checkin`）
- [x] HTTP：开模式成员 `canSubmit=true`；关模式未入成员 `canSubmit=false`；邀请 ACTIVE 后可打卡
- [ ] 个人活动无「参与模式」行（开发者工具）
- [ ] 群组开：详情「本圈成员均可参与」；可打卡时无邀请门槛空态（开发者工具）
- [ ] 群组关 + 圈成员未入任务：空态文案；非管理者无「去邀请」（开发者工具）
- [ ] 群组关 + 管理者：空态 CTA / 管理区「去邀请伙伴」可达邀请创建，且创建页有关模式提示（开发者工具）
- [ ] 真机主路径

## 参考

- 领取：`docs/m16-fe-claim-20261119.md`
- 开工：`docs/m16-fe-02-kickoff-20261119.md`
- FE-01：`docs/M16-FE-01-integration.md`
- PM：`backend/docs/m16-pm-01-open-to-members-decisions-20261119.md`

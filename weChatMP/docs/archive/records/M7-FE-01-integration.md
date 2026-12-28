# M7-FE-01 联调记录（帮助中心 + 新手引导）


日期：2026-11-19  
当时状态（对应开发阶段）：**本机 HTTP Integrated（`integrate:m7-fe-01` → 7/7）**；真机 / M7-QA ≠ Accepted

## 交付

| 项 | 说明 |
| --- | --- |
| `services/help.ts` | categories / articles / article / onboarding-guide |
| `pages/help` | 六类入口、按分类列表、关键词搜索（空串空结果） |
| `pages/help-article` | 正文详情 |
| `pages/onboarding-guide` | 5 步；跳过=DISMISSED；完成=COMPLETED 并进帮助 |
| 入口 | 「我的」→ 帮助；登录后圈子页按 `shouldShow` 自动引导（每会话一次） |
| 单测 | `tests/help-m7.spec.cjs` |
| 联调 | `npm run integrate:m7-fe-01` |

## 本机验收清单

- [x] 六分类可见（固定 code 顺序）
- [ ] 当前验证：补卡申请/审批/提交及其业务重试入口已卸载；历史数据/统计/事件兼容保留。（原测试项已被现行范围替代，不沿用原勾选为本轮结果。） 原勾选仅属历史证据。
- [x] 文章详情有正文；伪造 ID → 404；无「无限推送」
- [x] 新用户 `shouldShow=true`；DISMISSED / COMPLETED 后为 false 且可持久
- [x] 普通用户 `help/manage/*` → 403
- [ ] 开发者工具：登录首次自动引导、跳过后不弹
- [ ] 真机记入 M7-QA-01

## 参考

- 领取：`docs/m7-fe-01-integration-claim-20261119.md`
- Kickoff：`docs/m7-fe-01-kickoff-20261119.md`
- BE：`backend/docs/m7-be-01-help-center-20261119.md`

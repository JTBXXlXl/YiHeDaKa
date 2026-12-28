# M7-QA-01 里程碑汇合与 M1–M7 累加回归（2026-11-19）


当时状态（2026-11-19）：**不通过（不可全量签收）**。用户指定领取后已按项目实际执行本机自动化；**不得宣称 M7 里程碑 Accepted**，也不得宣称微信客服真机可达或平台运营真机闭环。

授权说明：用户指令「领取 M7-QA-01」。本文件为 QA 回归证据与签收建议，非正式“已签收”。

口径依据：`m7-pm-01-help-guide-decisions-20261119.md`、`m7-pm-02-feedback-platform-roles-decisions-20261119.md`；前置 `M6-QA-01` 仍为不通过。

---

## 0. 领取复验摘要

| 项 | 结果 |
| --- | --- |
| 迁移 | `prisma migrate status` → **75/75** up to date |
| API | `127.0.0.1:3000` ready（postgres/redis up） |
| BE Jest（`--testTimeout=30000`） | help + feedback + staff-platform：**3 suites / 9 tests PASS** |
| `integrate:m7-fe-01` | **7/7 PASS** |
| `integrate:m7-fe-02` | **9/9 PASS** |
| `integrate:m7-fe-04` | **9/9 PASS**（公开书列表自动化暂时停用为 skipped；真机列表已过） |
| FE-03 | 单测 2/2；**真机微信客服通过**（用户口述） |
| admin 密码后台 | **正式停用并删除运行时代码**（见 `m7-admin-password-retired-20261119.md`） |
| 历史条件：真机补录（同日） | 换绑/解绑手机号、帮助中心、新手引导、意见反馈、帮助维护、公开书列表、微信客服 **均通过**；现行：圈内新活动必须关联计划；任务全部可选，requiredInPlan 固定 false，解绑与圈完成规则写入返回 404；历史查询/合法迁入保留。 |
| 仍不通过原因 | `M6-QA-01` 未清（live/累加）；M1–M6 累加门禁未全清；平台运营其余真机（工单/举报/导出等）若未口述仍开放；**不得因本机绿与部分真机改写为 Accepted** |

---

## 1. 环境

| 项 | 值 |
| --- | --- |
| 日期 | 2026-11-19 |
| DB | PostgreSQL `easyhe` @ 127.0.0.1:55434 |
| 迁移 | **75/75** |
| API | Nest watch @ 127.0.0.1:3000 |

---

## 2. M7 任务卡盘点（领取时点）

| 卡 | 代码交付 | 本机自动化 / 文档 | 真机 / 正式签收 |
| --- | --- | --- | --- |
| M7-PM-01/02 | 决策 md 已落盘 | 有条件冻结 | 不替代本 QA |
| M7-BE-01 | 帮助分类/文章/引导 | Integrated（有条件） | 待真机 |
| M7-FE-01 | 帮助中心 + 引导 | HTTP **7/7** | 待真机 |
| 历史条件：M7-BE-02 | 反馈工单/附件隔离 | Integrated（有条件） | 待真机；现行：反馈工单 API 未挂载、工单页未注册；当前求助为本地帮助与小程序客服，平台举报/帮助管理保留。 |
| M7-FE-02 | 意见反馈页 | HTTP **9/9** | 待真机 |
| M7-FE-03 | 客服上下文白名单 | 单测 2/2；**真机客服通过** | 该项已过 |
| M7-BE-03 | 平台角色 + staff API；admin 密码路径已删 | Integrated（有条件） | 公开书列表口述实测已过 |
| M7-FE-04 | 小程序平台运营壳 | HTTP **9/9**；帮助维护/公开书列表真机 **通过** | 工单/举报/导出等其余运营真机待确认 |

前置累加：`M6-QA-01` **不通过**；更早里程碑 QA 历史仍为不通过或有条件。本卡要求「M1–M7 全量回归」在前置未清零时**不能**改为通过。

无独立 Vue/Web 后台依赖：运营能力走小程序 + `/api/v1/staff/*` + `/me/platform-roles`（符合废止口径）。

---

## 3. 本轮实际执行证据

### 3.1 后端

```bash
npx jest --runInBand --forceExit --testTimeout=30000 --testPathPatterns="help\.integration|feedback\.integration|staff"
```

| 套件 | 结论 |
| --- | --- |
| `help.integration.spec.ts` | PASS |
| `feedback.integration.spec.ts` | PASS |
| `staff-platform.integration.spec.ts` | PASS |
| **合计** | **9/9** |

### 3.2 前端 HTTP / 单测

```bash
cd wechat-miniprogram
npm run integrate:m7-fe-01   # 7/7
npm run integrate:m7-fe-02   # 9/9
npm run integrate:m7-fe-04   # 9/9（books list skipped）
node --test tests/customer-service-m7.spec.cjs  # 2/2
```

HTTP 合计：**FE-01/02/04 = 25/25**（含 skipped 记 PASS）；真机帮助/客服/反馈/帮助维护等见 `device-uat-m12-m14-partial-20261119.md`。

---

## 4. 验收要点对照

| 要点 | 本机结论 |
| --- | --- |
| 帮助/引导 | PASS（BE+FE-01） |
| 历史条件：工单全生命周期 | PASS（FE-02 + FE-04 staff）；现行：反馈工单 API 未挂载、工单页未注册；当前求助为本地帮助与小程序客服，平台举报/帮助管理保留。 |
| 平台角色 RBAC 交叉 | PASS（plain/support/mod/super 矩阵） |
| 导出/举报/帮助维护 | PASS（FE-04） |
| 无独立 Web 后台依赖 | **PASS**（admin 密码代码已删；仅小程序 + staff） |
| 客服入口真机 | **通过** |
| 帮助/引导/反馈/帮助维护真机 | **通过** |
| 公开书列表 | **真实实测通过**；自动化列表项暂时停用 |
| P0/P1=0 全量签收 | **否**（`M6-QA` 与累加门禁；运营其余路径待全量） |

---

## 5. 签收建议

- **结论：不通过。** 本机 M7 切片自动化可维持；不可打开 M8 正式门禁，也不可宣称里程碑 Accepted。
- 清零建议：`M6-QA-01` live/真机与累加；补齐平台运营其余真机口述（工单/举报/导出）；再跑本文件命令集复验。客服/帮助/反馈/帮助维护/公开书列表与 admin 迁出已关闭。

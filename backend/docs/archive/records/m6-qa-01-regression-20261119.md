# M6-QA-01 里程碑汇合与 M1–M6 累加回归（2026-11-19）


当时状态（2026-11-19）：**不通过（不可全量签收）**。再领复验已按项目实际执行本机自动化；**不得宣称 M6 里程碑 Accepted**，也不得宣称微信订阅消息/催办已真机送达。

授权说明：用户指令「领取 M6-QA-01」。本文件为 QA 回归证据与签收建议，非正式“已签收”。

口径依据：`m6-pm-01-personal-reminder-decisions-20261119.md`、`m6-pm-02-nudge-interaction-decisions-20261119.md`；前置 `M5-QA-01` 仍为不通过。

---

## 0. 再领复验（同日，用户指定领取）

| 项 | 结果 |
| --- | --- |
| 迁移 | `prisma migrate status` → **75/75** up to date |
| API | 本轮以 `WECHAT_NOTIFICATION_MODE=sandbox` 重启后联调 |
| BE Jest（`--testTimeout=30000`） | **5 suites / 26 tests 全部通过**（notification + nudge + checkin-interaction） |
| BE Jest（默认 5s） | Worker 套件 **失败**：`limits closed group…` 实测约 **5.9s** 触发超时，连锁导致后续用例脏状态 |
| `npm run integrate:m6` | **26/26 通过**（FE-01 9 + FE-02 10 + FE-03 7） |
| 沙箱 NDJSON | 有 `NUDGE` + `PERSONAL_REMINDER` `SENT`；本轮 FE-02 追加 `NUDGE` @ `2026-11-19T07:41:59Z` |
| 仍不通过原因 | 沙箱 ≠ 微信 `live` 实发；M1–M5 累加门禁未清；无真机 `requestSubscribeMessage` / 催办触达证据 |

---

## 1. 环境与构建

| 项 | 值 |
| --- | --- |
| 日期 | 2026-11-19 |
| DB | PostgreSQL `easyhe` @ 127.0.0.1:55434 |
| 迁移 | **75/75** up to date |
| API/Worker | 本轮 Jest + 沙箱 API；未宣称独立真机 Worker 常驻证据包 |
| 微信网关 | `sandbox` 可伪 SENT；`live` 真机适配仍未闭环 |

---

## 2. M6 任务卡盘点（再领时点）

| 卡 | 代码交付 | 本机自动化 / 文档 | 真机 / 正式签收 |
| --- | --- | --- | --- |
| M6-PM-01/02 | 决策 md 已落盘 | 有条件冻结 | 不替代本 QA |
| M6-BE-01 | 规则 API + 授权账本 | Integrated（有条件） | 待真机 |
| M6-BE-02 | 个人提醒扫描/去重/发送 | Integrated（有条件）；沙箱 PERSONAL_REMINDER | 无 `live` |
| M6-BE-03 | 催办 candidates/batches | Integrated（有条件）；沙箱 NUDGE | 无真机催办 |
| M6-BE-04/05 | 开关、二级回复、点赞 | interaction 集成覆盖；BE-05 Integrated（本机有条件） | 真机未签 |
| M6-BE-06 | 举报/审核/HIDE | Integrated（有条件） | 真机未签 |
| M6-BE-07 | 站内信 + 赞聚合 | Integrated（有条件）；互动订阅未接 | 真机未签 |
| M6-FE-01/02/03 | 页面与 helpers | **HTTP 26/26** | 无真机 |

前置累加：`M1/M4/M5/M9/M11` 等 QA 历史结论仍为不通过或有条件；本卡要求「M1–M6 全量回归」在前置未清零时**不能**改为通过。

---

## 3. 本轮实际执行证据

### 3.1 后端（本机）

```bash
npx jest --runInBand --testTimeout=30000 --testPathPatterns="notification\.(integration|worker\.integration|policy)|nudge\.integration|checkin-interaction\.integration" --forceExit
```

| 条件 | 结果 |
| --- | --- |
| 默认 timeout 5s | Worker：**失败**（closed-group 用例超时 ≈5.9s） |
| `--testTimeout=30000` | **5/5 suites、26/26 tests 通过**（~34s） |

分项（放宽超时后）：

| 套件 | 结论 |
| --- | --- |
| `nudge.integration.spec.ts` | PASS |
| `checkin-interaction.integration.spec.ts` | PASS |
| `notification.integration.spec.ts` | PASS |
| `notification.policy.spec.ts` | PASS |
| `notification.worker.integration.spec.ts` | PASS（7/7，含个人提醒优先 / 超窗 / 静默） |

### 3.2 前端（本机 HTTP）

```bash
# wechat-miniprogram（API 须先以 sandbox 模式监听 :3000）
npm run integrate:m6
```

| 项 | 结果 |
| --- | --- |
| M6-FE-01 | **9/9** |
| M6-FE-02 | **10/10**（含 sandbox-evidence-appended） |
| M6-FE-03 | **7/7**（含 report-hide / inbox-list-read） |
| 合计 | **26/26** |

### 3.3 沙箱发送证据

路径：`backend/storage/notification-sandbox/deliveries.ndjson`  
说明：`m6-notification-sandbox-20261119.md`  

本轮可见 purpose：`NUDGE`、`PERSONAL_REMINDER`，`result=SENT`，`mode=sandbox`。  
**明确：不等于微信公众平台/真机订阅消息实发。**

### 3.4 未执行 / 证据不足（阻断全量签收）

1. 微信 `WECHAT_NOTIFICATION_MODE=live` + 审核通过模板 + `subscribeMessage.send` 回执。  
2. 真机：`requestSubscribeMessage`、拒绝引导、催办触达、互动开关。  
3. M1–M5 累加对账/真机缺口未在本轮清零。  
4. 默认 Jest 5s 下 Worker 套件仍不稳定（需提超时或拆慢用例）——逻辑在 30s 下通过，记 P2。

---

## 4. 验收矩阵对照（任务卡 M6-QA-01）

| 类型 | 本轮结论 |
| --- | --- |
| 提醒时区 / 去重 / 失败 | 本机 Worker+policy **有自动化证据**（30s）；默认 5s 偶发/超时 → P2；真机无 |
| 催办权限 / 限频 | BE 集成 PASS；FE HTTP 10/10；真机无 |
| 互动开关 / 闭环 | BE PASS；FE HTTP 7/7；真机无 |
| 回归打卡统计导出 | **未**本轮重跑 M5 导出全量；沿用 M5-QA 不通过 |
| 沙箱发送证据 | **本机有**（NUDGE + PERSONAL_REMINDER）；≠ `live` |
| P0/P1=0 | 无新增代码逻辑 P0；环境/门禁类 P1 仍阻断 Accepted |

---

## 5. 缺陷与定级

| 级别 | 项 | 状态 |
| --- | --- | --- |
| P1（产品/环境缺口，阻断 Accepted） | 无微信 `live` 模板实发证据；不能宣称真机送达 | **未关闭** |
| P1（门禁） | M1–M5 累加 QA 未清零，无法「全量」签收 | **未关闭** |
| P2 | `notification.worker.integration` 默认 5s 超时不足（closed-group ≈5.9s）；建议提超时或拆分 | **待加固** |
| — | 本轮放宽超时后稳定绿范围内**无新增确认 P0** | — |

说明：环境类「无 live 模板」不计为业务逻辑 P0，但按门禁**足以否定里程碑全量通过**。

---

## 6. 签收建议

**结论：不通过。**

| 项 | 说明 |
| --- | --- |
| 允许继续 | 下游可继续 `live` 适配、真机 UAT、Worker 测试超时加固；**M7 有条件编码不改变本结论** |
| 禁止 | 宣称 M6 Accepted；用本机 sandbox 绿代替微信实发 |
| 解除条件 | ① Worker 默认 timeout 下稳定绿或正式提高超时 ② 沙箱证据保留（已有）+ **`live` 至少留存提醒与催办发送回执** ③ 真机订阅/催办/互动主路径 ④ M1–M5 累加门禁另案清零后方可谈「全量」 |

---

## 7. 对任务卡状态建议

| ID | 建议状态文案 |
| --- | --- |
| M6-QA-01 | **不通过**（再领复验）；证据见本文件 |
| M6-FE-01/02/03 | 保持 Integrated（本机 HTTP）；真机待验 |
| M6-BE-01/02/03/06/07 | Integrated（本机有条件）；`live` 未过 |
| M6-BE-05 | Integrated（本机有条件）可维持 |

下一优先：微信模板审核 + `live` 网关 → 真机订阅/催办 → 加固 Worker 默认超时 → 再申请复验本卡。

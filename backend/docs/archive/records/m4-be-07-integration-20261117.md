# M4-BE-07 签到进度 HTTP/WS 联调记录（2026-11-17）


历史验收原文：状态：**本机联调通过（有 soft）**。对照 [signin-progress-contract.md](../retired/signin-progress-contract.md) 与 [本地验收](m4-be-07-local-acceptance-20261116.md)：进度 HTTP 轮询、成员分页、网关协议与跨实例 Redis 信号已在本机复跑；FE 同路径脚本覆盖 progress/members。

现行对应行为：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。

真机 WSS、反向代理与生产多实例压测**未**执行，不得宣称 M4 里程碑 Accepted。

授权说明：用户指令「联调 M4-BE-07」及「继续」。

## 环境

| 项 | 值 |
| --- | --- |
| API | `127.0.0.1:3000`，`health/ready` → postgres/redis **up** |
| Worker | 本机有 `start:worker:dev`（Outbox → Redis 进度信号） |
| 历史条件：契约 | `GET .../progress`、`GET .../members`、`WS /api/v1/ws/signin`；现行：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |

## 证据

### 后端专项

历史代码/请求示例（以下原文保留；不得按旧步骤执行当前业务）：

```text
npx jest test/signin-progress.api.e2e.spec.ts \
  test/signin-progress.gateway.e2e.spec.ts \
  test/signin-progress.bus.integration.spec.ts --runInBand
→ 3 suites / 6 tests passed
```

当前处理：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。


覆盖：发起人鉴权进度 HTTP、成员分页与过滤、原生 WebSocket 认证/订阅/推送边界、跨实例 Redis 进度信号。

### 前端同路径联调

```text
cd wechat-miniprogram && node scripts/m4-fe-04-integration.cjs
→ 9/10 passed (1 soft)
```

| 项 | 结果 |
| --- | --- |
| 历史条件：场次创建 / 一键签到 / 动态码 / 扫码 | PASS；现行：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |
| `progress-members` signed=2/3 rate=66.67 | PASS |
| 关闭场次后行为 | PASS |
| `websocket-progress` | **SOFT**：脚本不断言长连接；HTTP progress 已覆盖 |

### 累加冒烟（M4-QA 脚本中的进度段）

```text
npm run integrate:m4-qa-01
→ 23/26（3 soft）
```

历史验收原文：其中 `signin-progress-poll` **PASS**；`signin-websocket` / 真机 WSS 为 **SOFT**。

现行对应行为：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。


## Soft / 残留

| 项 | 说明 |
| --- | --- |
| 历史条件：本机脚本不建 WSS 长连接断言 | 契约允许 5–10s HTTP 轮询恢复；网关协议已由 `signin-progress.gateway.e2e` 覆盖；现行：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |
| 真机 WSS / 合法域名 / 反向代理 | 未做 |
| 生产多实例压测 | 未做 |

## 结论

M4-BE-07 **本机联调通过**：HTTP 进度与成员分页可联调；WebSocket 协议本机 Jest 通过，脚本层长连接记 soft。卡片可从「待联调」记为「本机已联调」；最终 Accepted 仍待真机 WSS 与 M4-QA。

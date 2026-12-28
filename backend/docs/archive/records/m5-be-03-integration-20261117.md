# M5-BE-03 统计校准联调记录（2026-11-17）


当时状态（2026-11-17）：**本机联调通过（有 soft）**。对照 [statistics-calibration-contract.md](../snapshots/statistics-calibration-contract.md) 与 [本地验收](m5-be-03-local-acceptance-20261116.md)：本卡**无新增对外 API**，联调以校准集成用例、手工局部重算命令幂等、以及 BullMQ 每日调度器注册为准。
**不得**宣称 M5 里程碑 Accepted；生产告警平台接入与压测仍待运维条件。

授权说明：用户指令「联调 M5-BE-03」。

## 环境

| 项 | 值 |
| --- | --- |
| API | `127.0.0.1:3000`，`health/ready` → postgres/redis **up** |
| Worker | `start:worker:dev`（含 `statistics-calibration` 队列） |
| 口径 | `metric_version=1` |

## 证据

### 校准集成（含于 aggregate 套件）

```text
npx jest test/aggregate-statistics.integration.spec.ts --runInBand
→ 1 suite / 7 tests passed
```

与本卡直接相关：人为漂移修复、日校准路径、失败运行安全重试、空白应完成日不误报、未来日不物化；同键二次校准差异归零。

### 手工局部重算幂等

```text
npm run statistics:calibrate -- --from 2026-11-16 --to 2026-11-17
→ Calibration manual:…: checked=78 repaired=0 differences=0
npm run statistics:calibrate -- --from 2026-11-16 --to 2026-11-17
→ Calibration manual:…: checked=78 repaired=0 differences=0
```

连续两次 exit 0；检查成员对 78，差异与修复均为 0。

### 调度器注册

```text
npx jest test/outbox.integration.spec.ts --runInBand -t "registers one daily statistics scheduler"
→ PASS
```

## Soft / 环境

| 项 | 说明 |
| --- | --- |
| 历史条件：Outbox 签到进度推送用例超时 | `publishes a signin progress signal…` 在本机复跑仍 5s 超时；**非校准路径**。与运行中 Worker 争用 Redis/Outbox 消费高度相关。校准调度器用例已单独通过，不降级本卡校准结论为失败。；现行：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |

## 范围外 / 残留

- 无对外 HTTP；查询仍属 M5-BE-04。
- 生产日志告警平台、容量压测、备份恢复未做。
- M5-QA-01 仍为不通过。

## 结论

M5-BE-03 **本机联调通过**（校准修复/幂等命令/调度器注册）。卡片可从「待联调」记为「本机已联调」；Outbox 签到推送超时记为环境 soft，建议在停掉旁路 Worker 后单独回归该用例。

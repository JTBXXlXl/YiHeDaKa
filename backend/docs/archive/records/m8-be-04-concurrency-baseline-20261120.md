# M8-BE-04 并发/压力基线（2026-11-20，有条件）


依据：`docx/EasyHe-任务卡.md` M8-BE-04；前置 M8-BE-01/02 Self Test（有条件）。  
当时状态（2026-11-20）：**Self Test（有条件）**。不宣称生产压测 Accepted / 容量签收。

命令：`npm run integrate:m8-be-04` → `scripts/m8-be-04-pressure-baseline.cjs`  
原始计时：`docs/m8-be-04-baseline-run.json`

---

## 一、本轮交付

| 项 | 结果 |
| --- | --- |
| 八域正确性并发套件墙钟基线 | **8/8 PASS**（2026-11-20T01:58+00） |
| 瓶颈与容量建议 | 见 §三、§四 |
| 修复前后对比 | 5xx 日志脱敏：修前 `observability` 1 fail（message/stack 含 token）；修后 **2/2 PASS** |
| 生产 QPS / 多实例 / 大群导出吞吐 | **未做**（条件） |

---

## 二、本机基线（墙钟）

| 域 | 套件 | 用例 | 墙钟 |
| --- | --- | --- | ---: |
| 打卡日上限 | `checkin.integration` | 5 | 11.1 s |
| 历史条件：扫码 | `signin-scan-rate` + `signin` | 6 | 7.6 s；现行：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |
| 历史条件：WebSocket | `signin-progress.gateway.e2e` | 3 | 7.6 s（Windows soft-exit 噪声，摘要全绿）；现行：签到 HTTP/WS 与 SIGNIN 新建已关闭；普通 CHECKIN 及邀请扫码保留。 |
| 队列 | outbox + file-cleanup 并发聚焦 | 2 | 13.9 s |
| 提醒/催办 | `nudge.integration` | 3 | 7.2 s |
| 视频/上传 | `video-metadata` + `upload.api.e2e` | 10 | 8.5 s |
| 导出 | `export.integration` | 14 | 10.1 s |
| 慢查询/观测 | `observability.integration` | 2 | 4.9 s |

合计约 **73 s** 本机串行；指标是**正确性并发**耗时，不是吞吐。

---

## 三、瓶颈（已有文档 + 本轮确认）

| 路径 | 现状 | 风险 |
| --- | --- | --- |
| Export Worker | `concurrency: 2`；MEMBER 显式排序 / DATE / ACTIVITY 走汇总**整范围聚合** | 大群内存/时延未验证（`export-contract.md`） |
| Notification Worker | `concurrency: 1` | 积压线性；与测试争抢时易 flaky |
| 扫码 / WebSocket | 本机功能与 Redis 限流正确性已证 | **多实例**压测仍缺 |
| 视频封面任务 | 间隔扫描 + 单飞 | 积压 SLA 未量 |
| 慢查询 | `SLOW_QUERY_THRESHOLD_MS` 默认 500；只记 duration/target | 生产需 `pg_stat_statements` + EXPLAIN |
| 5xx 日志 | Nest `Logger` 绕过 pino | 本卡已在 `ApiExceptionFilter` 本地 `redactSensitiveData` 且**不落 stack** |

---

## 四、容量建议（有条件，非签收）

1. 导出大群：先限制日期跨度与字段；整范围聚合路径上生产前必须单独压测；优先保持 `RECORD` 游标分批。  
2. 提醒：维持 concurrency=1 直至有队列深度告警与死信看板；扩并发前先证幂等键。  
3. 扫码/进度：单实例本机可支撑验收级并发正确性；多 API 副本须先验证 Redis 限流与进度总线。  
4. 观测：生产把慢查询阈值按 P95 调参；告警看 `slow_database_query` 计数而非 SQL 正文。  
5. 本机基线复跑：`npm run integrate:m8-be-04`；回归对比以 JSON 墙钟 ±30% 为噪声带。

---

## 五、修复前后（本卡唯一代码修复）

| 项 | 修前 | 修后 |
| --- | --- | --- |
| `ApiExceptionFilter` 5xx 日志 | 原样 `message` + `stack` → 用例失败（含 `secret-token`/`stack`） | `redactSensitiveData`；省略 `stack` → `observability` **2/2** |

未对导出整范围聚合做结构性改写（超出本卡「先基线」切片；留待有生产样本后再改）。

---

## 六、明确未做 / 条件

- 无 k6/artillery；无生产或 staging 吞吐数字  
- `notification.worker.integration` 全量未纳入基线脚本（需停 live worker）  
- 多实例 WebSocket/扫码、100MiB 视频、大群导出内存峰值：仍 BLOCKED 于运维窗口  
- Accepted 须 QA/运维签收

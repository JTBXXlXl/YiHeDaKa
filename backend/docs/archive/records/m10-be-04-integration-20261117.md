# M10-BE-04 本机 HTTP 联调记录（2026-11-17）


当时状态（2026-11-17）：**本机 HTTP + Worker 联调通过**（`npm run integrate:m10-be-04` → 16/16）。正式里程碑签收、`M10-FE-02` 真机与 `M10-QA-02` 两作用域对账仍待完成。

## 命令

```bash
# 前置：API + Worker 已启动，Postgres/Redis 健康，local: 登录可用
cd backend
npm run integrate:m10-be-04
```

## 覆盖场景

| 项 | 结果 |
| --- | --- |
| health / local 登录 | PASS |
| 个人 CHECKIN + 圈子 CHECKIN 同日种子 | PASS |
| Worker 投影个人周完成日 | PASS（未超时，未走 rebuild 回退） |
| 跨活动自然日去重 completedDays=1 | PASS |
| 月统计 completedDays=1 | PASS |
| 匿名 / 附加 userId / 非法周期拒绝 | PASS |
| 全站参与默认关闭且不出现在榜 | PASS |
| 主动 opt-in 后上榜；重复设置可幂等 | PASS |
| 月完成日榜可见 | PASS |
| opt-out 后立即从榜消失 | PASS |
| 其他参与者独立上榜 | PASS |
| 作废个人打卡后同日圈子日仍保留 | PASS |
| 匿名榜 / 周 metric+月周期 / 非布尔 enabled 拒绝 | PASS |

## 联调阻塞与处理

1. 多实例 `start:dev` 占用 `query_engine-windows.dll.node` 时，`prisma generate` 会 EPERM 半残，客户端落入 Data Proxy 路径并报 P6001。清理 EasyHe 后端 node 进程后重新 `npx prisma generate`，并以非 watch 的 `start:api` / `start:worker` 跑联调。
2. 圈子活动打卡前须邀请成员加入活动（仅入群不够）；脚本已补 `invites` + `invites/join`。
3. 本地新用户 `nickname`/`avatarUrl` 可为 `null`，断言与 DTO 对齐。

## 残留

- `M10-FE-02` 页面与真机联调未执行
- `M10-QA-02` 全站／圈榜／个人统计跨作用域对账未执行
- 不宣称 M10 Ready / Accepted

# 全面联调套件报告（2026-12-17）


开始：2026-12-17T01:40:01.214Z
结束：2026-12-17T01:54:21.501Z

## 全量注册页（模拟器）

注册页数：70

| 状态 | 数量 |
| --- | --- |
| PASS | 55 |
| BLOCKED | 9 |
| FAIL | 6 |
| NOT_REGISTERED | 4 |

### FAIL / REDIRECTED

- **pages/platform-ops/index**：期望 pages/platform-ops/index 实际 pages/profile/index
- **pages/platform-reports/index**：期望 pages/platform-reports/index 实际 pages/profile/index
- **pages/platform-books/index**：期望 pages/platform-books/index 实际 pages/profile/index
- **pages/platform-help/index**：期望 pages/platform-help/index 实际 pages/profile/index
- **pages/platform-exports/index**：期望 pages/platform-exports/index 实际 pages/profile/index
- **pages/group-tasks/index**：期望 pages/group-tasks/index 实际 pages/plan-list/index

## 弱网 HTTP 探针

```json
{
  "counts": {
    "PASS": 5
  },
  "results": [
    {
      "name": "health",
      "status": "PASS",
      "detail": "ready"
    },
    {
      "name": "auth-token",
      "status": "PASS",
      "detail": "from-simulator"
    },
    {
      "name": "abort-1ms",
      "status": "PASS",
      "detail": "aborted in 2ms"
    },
    {
      "name": "live-within-5s",
      "status": "PASS",
      "detail": "status=200"
    },
    {
      "name": "idempotent-retry",
      "status": "PASS",
      "detail": "f45901ed-0ff9-4263-a42c-fd53b39bc97d vs f45901ed-0ff9-4263-a42c-fd53b39bc97d"
    }
  ]
}
```

## 云媒体

首轮套件因上传字段写错（`purpose/byteSize`）报 `VALIDATION_FAILED`。纠参后重跑 `scripts/media-reprobe.cjs`（证据：`media-reprobe.json`）：

| 项 | 结果 |
| --- | --- |
| upload-session | PASS（`mode=local`） |
| local-put | PASS（http=200） |
| local-complete | PASS（拿到 fileId） |

说明：当前本机授权为 **local**，不是真实 COS/OSS 云上传；微信媒体审核回调、短链续签、对象级越权仍需体验版/生产同配置，不能记为云媒体 Accepted。

## 灰度 / 回滚

```json
{
  "status": "BLOCKED",
  "reason": "灰度比例、体验版/正式版切换、回滚与备份恢复属于微信后台 + 运维发布剧本，本仓库无 automate 可签收脚本；前端仅有 runtime-errors 计数供灰度抽检。",
  "requiredEvidence": [
    "微信公众平台体验版/灰度发布记录",
    "回滚到上一版本的操作记录与核心烟测",
    "备份恢复演练（DB/对象存储）",
    "上线后核心链路烟测 requestId"
  ]
}
```

## 诚实边界

- 模拟器冒烟以路由落地 + 非登录重定向为主，不等于完整业务操作验收。
- 真机弱网/断网/切网、iOS/Android 授权弹窗未执行。
- 灰度/回滚/备份恢复无本地脚本，记 BLOCKED。
- 补卡等页若源码存在但未注册 app.json，记 NOT_REGISTERED。

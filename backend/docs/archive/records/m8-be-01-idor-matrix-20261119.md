# M8-BE-01 对象级鉴权 / IDOR 矩阵（2026-11-19）


依据：`docx/EasyHe-任务卡.md` M8-BE-01。前置 `M7-QA-01` **未通过**；本卡按用户授权 **有条件领卡编码**。状态：**Self Test（有条件）**。不宣称 M7/M8 Accepted。

## 范围

历史实现说明：对群组、活动、打卡记录、评论/点赞、反馈工单、文件资源做 ID 篡改与越权探测：

现行对应行为：反馈工单 API 未挂载、工单页未注册；当前求助为本地帮助与小程序客服，平台举报/帮助管理保留。


| 角色 | 期望 |
| --- | --- |
| 未登录 | HTTP **403**（守卫） |
| 局外人读/写私有资源；伪造 UUID | **404** `RESOURCE_NOT_FOUND`（与真资源同形，防枚举） |
| 可读不可写（圈 MEMBER 改群/改活动；无平台角色读 staff 工单） | **403** `FORBIDDEN` |

本轮未发现需修的越权漏洞；矩阵用于回归锁死既有策略。

## 交付物

- `test/idor-matrix.integration.spec.ts`：服务层矩阵（群/活动/打卡/互动/工单/文件）
- `test/idor-matrix.api.e2e.spec.ts`：HTTP 信封烟雾（未登录 403；局外人/伪造群 ID 404）
- `npm run integrate:m8-be-01` → 上述两套件

## 验证

```text
npx jest test/idor-matrix.integration.spec.ts test/idor-matrix.api.e2e.spec.ts --runInBand --forceExit
```

**5/5 PASS**（2026-11-19）。

## 未做 / 门禁

- 未覆盖全部路由表面（导出、邀请、排行、staff 全量写路径等）→ 可在 M8-BE-02 / M8-QA 扩矩阵
- `M7-QA-01` / 真机累加仍阻塞正式 Accepted
- 账号注销归 M8-BE-03（需 M8-PM-01）

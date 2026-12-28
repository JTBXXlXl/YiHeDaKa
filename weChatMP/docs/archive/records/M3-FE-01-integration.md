# M3-FE-01 附件上传组件联调与手工验收


当时状态（对应开发阶段）：**本机 HTTP 联调通过**（`npm run integrate:m3-fe-01` → 9/9，2026-11-17）。已交付可复用 `attachment-uploader` 组件：图片/文件选择、预览、删除、并发上传、阶段进度、重试、取消、草稿就绪态。任一附件未完成时 `ready=false`，父页面应禁止提交。联调页：`pages/upload-lab/index`；已发布 CHECKIN 活动详情可进入。真机选择器/预览与真实 COS 仍待手工。

## 依赖与风险

- 依赖 M3-BE-01 上传会话；`grant.mode=local` 可本地联调，`grant.mode=cos` 需真实腾讯云凭证与私有桶 CORS。
- 仅允许已发布 CHECKIN 活动的 ACTIVE 成员创建会话；非成员/草稿活动会失败。
- 绑定到打卡记录属于 M3-BE-02 / M4-FE-01；本卡只保证会话变为 `UPLOADED` 并暴露 `uploadedSessionIds`。
- 临时 COS 凭证与 objectKey 仅存组件内存，不写持久化存储或普通日志。
- M3-PM-01 前置 M2-QA-01 尚未签收；产品上限默认 图片 9×10MB、文件 5×50MB、合计 100MB。

## 当时实现与现行差异

- `services/uploads.ts`：会话 API、类型/大小/数量即时校验、就绪判断。
- `utils/cos-put.ts` + `utils/sha1.ts`：local PUT 与 COS PutObject（STS）。
- `components/attachment-uploader`：选择、队列并发（默认 3）、取消 abort、失败重试（过期换新幂等键）。
- 入口：活动详情 → 附件上传联调；或直接打开 `/pages/upload-lab/index?activityId=`。

## 本机联调证据

```bash
# 前置：backend npm run start:dev，Postgres/Redis 健康，COS_MODE=local，local: 登录可用
cd wechat-miniprogram
npm run check
npm run integrate:m3-fe-01
```

| 项 | 结果 |
| --- | --- |
| 已发布 CHECKIN + local 登录 | PASS |
| IMAGE 会话幂等 / 同键异参 409 | PASS |
| local PUT + complete → UPLOADED（含 fileId） | PASS |
| DOCUMENT(txt) PUT + complete | PASS |
| cancel 幂等 | PASS |
| 超大小 / 非法文件名拒绝 | PASS |
| 非成员创建会话 404 | PASS |
| 未 PUT 即 complete → CONFLICT | PASS |

## 手工测试（未执行）

- [ ] 已发布 CHECKIN 活动成员：添加多张图片与多个文件，观察并发与进度，全部完成后 ready。
- [ ] 超数量/超单文件大小/超合计大小时前端即时拒绝。
- [ ] 上传中取消：请求中止，会话尽量 cancel，项标记已取消，ready 重新计算。
- [ ] 失败后重试；凭证过期后重试可新建会话。
- [ ] 删除已完成项会尝试 cancel；预览图片可用。
- [ ] 弱网/断网失败有明确文案；重复点击不会重复创建同文件会话（同幂等键）。
- [ ] `COS_MODE=local` 本地 PUT 成功后 complete；真实 COS 直传需云环境另验。

自动化：`npm run check` 覆盖类型检查、校验/就绪态、会话契约与 SHA1 辅助；`npm run integrate:m3-fe-01` 覆盖本机 HTTP 主路径。
